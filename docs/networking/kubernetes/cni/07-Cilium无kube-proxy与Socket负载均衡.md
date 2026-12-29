---
title: "没有 kube-proxy，ClusterIP 怎么还能访问：从 connect 到 Cilium 的后端选择"
sidebar_label: "07. 无 kube-proxy 与 Socket 负载均衡"
sidebar_position: 7
description: "沿 TCP 建连、UDP 发送和外部 NodePort 三条路径，读懂 Cilium 的 Socket LB、BPF 服务表、TCX 和抓包差异。"
tags: [Kubernetes, Cilium, eBPF, Service, Socket LB]
---

# 没有 kube-proxy，ClusterIP 怎么还能访问：从 connect 到 Cilium 的后端选择

假设应用日志说它连接了 `10.96.0.80:80`，但在该 Pod 所在网络接口上，第一条 SYN 的目的却是 `10.244.2.9:8080`。节点上也没有对应的 `KUBE-SVC-…` 规则。到底是谁选了后端？

先确认日志记录的不是服务的逻辑名称，而是交给系统调用的目标。再看地址转换发生在**创建网络包之前还是之后**。这两个观测点比数规则更有用。下文是 Linux 上的机制推演，不是某个集群的实测报告。

## 1. 谁把服务名变成一台机器

先固定对象：普通 ClusterIP Service、一个 TCP 端口、两个就绪后端，无头服务不在这组假设内。

```text
客户端 DNS 查询 → Service VIP 10.96.0.80
Service: tcp/80 ─┐
                 ├→ 节点控制程序同步 → 前端与后端映射
EndpointSlice ───┘                     ├→ A  10.244.1.7:8080
                                      └→ B  10.244.2.9:8080
```

DNS 只解决第一步。普通 Service 的 VIP 不必被某个用户态进程 `listen`。节点程序根据 API 对象维护映射，内核使用它做连接选择。**换掉 kube-proxy 是换掉实现这份映射的组件，不是删掉 Service、EndpointSlice、DNS 或 kubelet。**

### 1.1 原来的 iptables 模式

在普通 Pod 访问 VIP、没有透明代理的例子中，应用先向 VIP 建连。包从 Pod 进入宿主机，命中 Netfilter 相关规则；iptables 模式下常能沿 `KUBE-SERVICES → KUBE-SVC-* → KUBE-SEP-*` 找到后端 DNAT。主机本地起源的流量入口 Hook 有所不同。首包作出的 NAT 决策由连接跟踪维持，不是每个 TCP 包都重新选一次。

节点规则的随机选择也不是严格轮询。两个等概率可选后端，四次独立建连都去同一个后端的概率是 `2 × (1/2)⁴ = 12.5%`。而一条复用的 HTTP/2 连接发了四次请求，可能从头到尾只选择过一次。

### 1.2 Cilium 的 Socket LB：在 SYN 出现之前改目的

以启用了 Socket LB、该 Pod 未被排除、普通 IPv4 TCP 为例：

```text
进程提供的目标       connect(fd, 10.96.0.80:80)
                          ↓
cgroup/connect4       用 VIP、端口、协议等找到 Service
                          ↓
BPF 服务与后端映射     根据策略、可选集合与亲和信息选中 B
                          ↓
内核套接字连接路径     按 10.244.2.9:8080 建立连接
                          ↓
第一个发出的 SYN      目的已是 B；后续仍要经过路由、策略及必要的封装
```

这里的 cgroup 是 **BPF 程序的挂载范围**，不等于 CPU 配额，也不要求业务容器的资源控制器一定采用统一层级。地址钩子操作的是内核处理的套接字地址，不是去修改应用源代码。应用读取对端地址时，还可能有反向地址呈现逻辑，所以单看应用日志或 `getpeername()` 不能还原线上的包。

Service 前端和后端之间常有多层 BPF Map。概念上，先定位前端及其可选槽位，再由后端标识找到实际地址。不要把某版 Map 的字节布局当 API，也不要手改 Map 来“修复”控制面状态。端点变化时，后续新连接可使用更新后的集合；老连接通常不会因此无损迁移到另一台应用进程。

### 1.3 三类流量，不能拿一种解释全部

| 请求 | 最先可能作出服务选择的位置 | 观察重点 |
|---|---|---|
| Pod 新建 TCP 连接访问 ClusterIP | 符合条件的 socket connect 钩子 | 程序传入的地址与第一条 SYN 的目的 |
| UDP 发往服务地址 | 已连接 UDP 可走 connect；未连接 UDP 可在 sendmsg 路径处理 | 是否复用套接字、目标是否变化、回包源地址如何呈现 |
| 外部客户端到 NodePort | 入站节点的设备数据路径，可涉及 TC/TCX 或已启用的 XDP 加速 | 入口设备、流量策略、本地后端资格、转发与回程模式 |

外部主机的 `connect()` 不经过目标集群的 cgroup 钩子。即使三种请求都成功，也不能推出三者都在 connect 阶段完成了转换。对于使用代理拦截的 Pod，配置 `socketLB.hostNamespaceOnly=true` 还可把 Socket LB 限制在主机命名空间，让 Pod 侧保留原始目标，交由后续路径处理。

## 2. 五步把“没看到规则”变成可以验证的结论

假设要调查 `demo/api`。下面以 Cilium 新版命令为例。除普通查询外，容器内查询需要授权的 exec 权限，节点的 BPF 和抓包信息只在受控环境查看。所有输出均为教学节选。

### 2.1 先找发起连接的节点与真实端点

```bash
kubectl -n demo get pod client -o wide
kubectl -n demo get svc api -o json | jq '.spec |
  {clusterIP,ports,internalTrafficPolicy,externalTrafficPolicy,sessionAffinity}'
kubectl -n demo get endpointslice -l kubernetes.io/service-name=api -o json |
  jq '.items[] | .ports as $p | .endpoints[]? |
      {addresses,nodeName,conditions,ports:$p}'
kubectl -n kube-system get ds -o wide
kubectl -n kube-system get pods -o wide
```

在新连接从哪个节点发起、NodePort 流量从哪台机器进入之间做区分。查全部切片，按协议和服务端口匹配。若 `internalTrafficPolicy: Local`，其他节点有后端也不保证当前节点可以用。外部入口另查 `externalTrafficPolicy`。

### 2.2 对准该节点的 agent

```bash
# 将 cilium-example 换成上一步目标节点上的实际 Pod 名
kubectl -n kube-system exec cilium-example -c cilium-agent -- cilium-dbg status --verbose
kubectl -n kube-system exec cilium-example -c cilium-agent -- cilium-dbg service list
kubectl -n kube-system exec cilium-example -c cilium-agent -- cilium-dbg bpf lb list
```

```text
KubeProxyReplacement: True
Socket LB:            Enabled
XDP Acceleration:     Disabled

前端                    类型          后端（归一化展示）
10.96.0.80:80/TCP       ClusterIP     10.244.1.7:8080、10.244.2.9:8080
```

第一条看运行能力，第二条看 agent 管理的服务视图，第三条核对内核负载均衡映射。XDP 没开不等于 Socket LB 没开。若对象已更新而某个节点映射仍旧，先查该 agent 的同步、容量、错误与端点资格；不要先改 DNS。

### 2.3 检查程序挂在哪里

```bash
# 目标节点；挂载根目录因发行版和 Cilium 部署方式而异
findmnt -t cgroup2
bpftool cgroup tree
bpftool net show
bpftool link show
```

```text
cgroup 树     connect4 / connect6 / sendmsg4 ...  套接字地址相关
网络设备      eth0  tcx/ingress  ...             设备收包路径
BPF link      tcx   prog ... ifindex ...         程序与挂载目标的关联
```

- `bpftool prog show` 里有程序，只证明加载过且还存在，不证明它挂在目标上。
- `tc filter show dev eth0 ingress` 查看传统 TC 过滤器。使用 TCX 挂载时，需结合支持 TCX 的 bpftool 查看 link 和设备。TCX 是挂载机制，**不是“建连直跳”的另一个名字**。
- 找到 connect 程序还需确认目标进程所在层级及继承范围。工具版本过旧、权限不足、命名空间错误，都可能造成空结果。

### 2.4 把同一条连接的地址写在一行里

使用已有的请求记录或经批准的诊断窗口。以下过滤器只展示短时观察的思路，网卡名和网络命名空间必须先确认；不要把示例中的 eth0 直接当作每台主机的业务口。

```bash
# 在客户端 Pod 网络命名空间，观察发出的 IPv4 TCP 初始 SYN
timeout 15s tcpdump -nn -i eth0 -c 10 \
  'tcp and (tcp[13] & 0x12 = 0x02) and (dst host 10.96.0.80 or dst host 10.244.1.7 or dst host 10.244.2.9)'
```

| 实际交给 connect 的目标 | 客户端出口的首包 | 更支持哪条路径 |
|---|---|---|
| VIP:80 | VIP:80 | 在此点后再转换，继续查宿主机或代理 |
| VIP:80 | B:8080 | 在此点前已转换；结合 Socket LB 运行状态和适用范围确认 |
| B:8080 | B:8080 | 应用、网关或解析器已经选了实例，不能拿它证明 BPF 改写 |
| 无新 connect | 没有新 SYN | 可能复用了旧连接，先查连接池 |

地址转换前后的记录要对齐时间、协议、源端口以及可能的源 NAT。物理口若只看到封装外层，不能用“没出现后端 IP”推翻内层记录。观测本身也受抓包点、卸载、工具和加密影响。

### 2.5 回到“nat 表零规则”这句话

```bash
iptables --version
iptables-save -t nat | grep -E 'KUBE-(SERVICES|SVC-|SEP-|NODEPORTS)'
nft list tables
```

这几条只帮助辨认当前上下文中的规则后端。传统 iptables 与 nft 兼容工具、原生 nftables、IPv4 与 IPv6、主机与容器网络命名空间的视图并不相同。没有匹配到 KUBE 链，不能推出整张表为空，更不能推出没有地址转换。反过来，残留链也不能证明当前流量命中它们。

**读数练习：** 假设导出的 nat 文本共 29 行，含 `KUBE-` 的文本有 8 行，按定义统计的 `KUBE-SVC-*` 链却是 0。三项可以同时成立：文本行还包括表头、链声明、计数、注释和其他用途的链。此时可以描述“这份快照没有匹配的 Service 专用链”，不能描述“全机 nat 表没有任何规则”。要证明它靠 Socket LB 访问，还要补齐前面四步。

## 3. 什么时候值得使用替代模式

建立大量短连接、服务规模大或需要统一策略和可观测性时，值得对比连接建立成本、端点更新收敛、内核内存和故障定位能力。但一次成功连接、若干次均分或一张规则数量截图，都不是性能结论。至少固定内核、机器、并发、包长、后端数、跨节点比例与连接复用策略，分别比较新建连接耗时、长连接吞吐和端点变更后的错误窗口。

还有一个启动依赖：没有可用的 Service 代理时，agent 自己怎样连到 API Server？需要可达的控制面入口，不能把尚未建立的 Kubernetes Service VIP 当作唯一引导路径。已有集群还应先核实内核能力、现有 CNI、主机端口、DNS、外部负载均衡、网络策略及回退条件。直接删除 DaemonSet 不是迁移方案。

**自检：** 在一套 Flannel 集群看见 VXLAN，另一套 Cilium 集群也用 VXLAN，可以推断两套集群的 Service 实现相同吗？

**答案：** 不能。VXLAN 回答节点间如何运输包，Service 选择回答本次连接发往哪个端点。先查各节点的 Service 实现，再追踪一个具体连接。可继续看[组件替换与请求路径辨认](../../../projects/ai-cluster-internals/19-组件替换与请求路径辨认.md)。

参考：[Cilium 的替代模式与 Socket LB](https://docs.cilium.io/en/stable/network/kubernetes/kubeproxy-free/) · [Kubernetes Service 代理](https://kubernetes.io/docs/reference/networking/virtual-ips/) · [bpftool net](https://manpages.debian.org/testing/bpftool/bpftool-net.8.en.html) · [套接字地址程序类型](https://docs.ebpf.io/linux/program-type/BPF_PROG_TYPE_CGROUP_SOCK_ADDR/)。
