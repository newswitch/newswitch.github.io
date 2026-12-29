---
title: "扁平网络 Flannel"
sidebar_label: "02. 扁平网络 Flannel"
sidebar_position: 2
description: "从节点子网、flanneld 与 CNI 分工，到 VXLAN、host-gw、VPC 路由和跨节点故障定位。"
tags: [Kubernetes, Flannel, CNI, VXLAN]
---

# 扁平网络 Flannel

两台服务器不在同一个机架，Pod A 却可以用 Pod B 的地址直接访问它。这里的“扁平”是指应用看到的寻址方式，并不要求所有 Pod 接在同一个二层广播域。真正值得追问的是：节点 A 怎么知道这个地址在 B，底层交换和路由设备又认识哪个地址？

## 1. 集群网络概览 {/* #集群网络概览 */}

以两台 Linux 节点为例，以下输出经过简化。先固定一对 Pod IP，不经 Service 选后端。这样一次对照只改变一条路径。

```bash
kubectl get nodes -o custom-columns='NAME:.metadata.name,POD_CIDR:.spec.podCIDR'
kubectl get nodes -o wide
kubectl -n demo get pods -o wide
```

| 位置 | 节点底层地址 | 节点的 Pod 网段 | 示例工作负载 |
|---|---|---|---|
| node-a | 192.0.2.11 | 10.244.1.0/24 | api：10.244.1.7 |
| node-b | 192.0.2.12 | 10.244.2.0/24 | db：10.244.2.8 |

Pod 之间通信时，内层目的地址是 `10.244.2.8`。使用隧道时，底层网络只需要能转发到外层目的地址 `192.0.2.12`。若业务访问的是 ClusterIP，还要先知道 [Service 数据面](../service-routing/02-Service.md)选择了哪个后端；不要把 Service 网段作为某台机器的 Pod 子网排查。

## 2. Flannel 网络架构 {/* #flannel-网络架构 */}

### 2.1 工作原理 {/* #工作原理 */}

先分清三件名字相似的东西：

| 组件 | 何时工作 | 留下什么 |
|---|---|---|
| 节点子网管理 | 节点加入、子网或拓扑变化时 | 常见 Kubernetes 模式由节点 IPAM 分配 PodCIDR，flanneld 获取本机及其他节点的信息 |
| flanneld | 节点上持续运行 | 按后端维护路由、必要的隧道状态，并写出本机子网参数 |
| Flannel CNI 插件 | 容器运行时创建、清理 Pod 沙箱时 | 读取参数，委托其他插件完成网桥接入与单个地址分配等任务 |

在典型 Linux VXLAN 或 host-gw 配置中，转发表准备好以后，业务包由内核处理。flanneld 并不在用户态逐包转发。于是即使代理异常，部分旧连接仍可能畅通，故障先暴露在新节点、新子网或新 Pod 上。

### 2.2 网络拓扑 {/* #网络拓扑 */}

```mermaid
flowchart TD
    A["Pod A：10.244.1.7"] --> VA["veth 与节点 A 的 cni0"]
    VA --> R["节点 A：查 10.244.2.0/24 的路由"]
    R -->|"VXLAN"| X["内核封装：外层目的 192.0.2.12"]
    R -->|"host-gw"| H["下一跳 192.0.2.12，不套隧道"]
    X --> Y["节点 B：解封装"]
    H --> RB["节点 B：本地子网路由"]
    Y --> RB
    RB --> VB["节点 B 的 cni0 与 veth"]
    VB --> B["Pod B：10.244.2.8"]
```

图中是两种可选路径，不是同一个包先走 VXLAN 再走 host-gw。若目标在本节点，并且两个容器接在同一网桥，流量可在本机完成转发；这样的测试覆盖不到远端子网路由。

### 2.3 子网信息在 Kubernetes 还是 etcd {/* #etcd-中的网络配置 */}

先看 flanneld 的实参。[上游部署清单](https://github.com/flannel-io/flannel/blob/master/Documentation/kube-flannel.yml)中可以看到 `--kube-subnet-mgr`。这种模式通过 Kubernetes API 获取和维护节点网络信息，排查入口是 Node 对象、插件配置、访问权限和日志。

旧的独立部署可能通过专门的 etcd 前缀保存全局网络配置与各节点的子网租约。旧材料里的 `etcdctl ls` 是历史接口，不能拿它直接查现代集群。API Server 自己使用 etcd 存储对象，不代表 flanneld 也要拿控制面数据库的凭证。

## 3. Flannel 配置详解 {/* #flannel-配置详解 */}

### 3.1 服务配置 {/* #服务配置 */}

先找 DaemonSet 的实际名字和命名空间，再用真实值替换下面的示例：

```bash
kubectl get daemonsets -A
kubectl -n kube-flannel get ds kube-flannel-ds -o jsonpath='{.spec.template.spec.containers[*].args}'
kubectl -n kube-flannel get cm kube-flannel-cfg -o jsonpath='{.data.net-conf\.json}'
```

```json
{
  "Network": "10.244.0.0/16",
  "Backend": {"Type": "vxlan"}
}
```

这里的 `Network` 是总地址段，不是任意节点都可以分配的地址范围。检查 node-a、node-b 获得的子网是否属于它且互不重叠。双网卡机器还要核对 flanneld 选用的底层接口及对端可达性，管理网和业务网可能不通。

### 3.2 环境变量配置 {/* #环境变量配置 */}

在旧式 systemd 部署中，用 `systemctl cat flanneld` 看启动项引用的 EnvironmentFile、选择的接口和子网管理方式。若 DaemonSet 在管理进程，则应读实际 Pod 的参数和挂载，主机没有 flanneld.service 很正常。不要用一套 systemd 启动参数解释另一套容器化部署。

### 3.3 动态生成的配置 {/* #动态生成的配置 */}

node-a 上的 `/run/flannel/subnet.env` 可能如下。文件路径和字段以部署为准：

```text
FLANNEL_NETWORK=10.244.0.0/16
FLANNEL_SUBNET=10.244.1.1/24
FLANNEL_MTU=1450
FLANNEL_IPMASQ=true
```

`10.244.1.1/24` 和 Node 上的 `10.244.1.0/24` 描述的是同一子网，前者带有网桥侧常用的网关地址。`1450` 是此例的接口 MTU，不是所有 Flannel 网络的固定值。若事件明确提示找不到这个文件，应先查节点代理是否启动、文件路径和宿主机挂载是否一致，而不是先扩容地址池。

## 4. 容器运行时集成 {/* #容器运行时集成 */}

### 4.1 网络接口分析 {/* #网络接口分析 */}

典型链路是 `kubelet → CRI 运行时 → flannel CNI → bridge → host-local`。[Flannel CNI](https://github.com/flannel-io/cni-plugin)把子网和 MTU 等信息传递给被委托的插件；[host-local](https://www.cni.dev/plugins/current/ipam/host-local/)在本机所获范围内选择地址。它只解决本机分配，跨机不冲突依赖各节点使用互不重叠的子网。

```bash
# 在 node-a 上读取，名称按实际部署替换
ip -br address
ip -d link show type vxlan
bridge link show
ip route show
```

`cni0` 通常连接本机多个 Pod 的宿主机侧 veth；`flannel.1` 常是 VXLAN 隧道端点，二者不能互换。没有 `docker0` 不代表网络坏了；有 `docker0` 也不能证明这个 Pod 经过它。

### 4.2 容器网络检查 {/* #容器网络检查 */}

若节点上已有已配置的 CRI 工具，可以用 `crictl pods --name api` 识别沙箱，再与 Pod UID、节点和运行时日志核对。在原 Pod 网络命名空间里，若镜像已有 `ip` 工具，查 `ip route get 10.244.2.8`；在节点上查同一个地址，看到的往往是不同的下一跳。Pod 把包交给网关，节点才依据各子网决定出接口。

**为什么新 Pod 创建失败，原来的 Pod 还能连通？** 新建沙箱要读取配置、运行插件并申请地址。已在工作的接口和转发表不需要每发一个包都重新分配地址。先比较 [CNI ADD 与 DEL](../interfaces/03-容器网络接口-CNI.md) 和已有接口的状态，再决定是分配问题还是转发问题。

## 5. 路由机制 {/* #路由机制 */}

### 5.1 路由表分析 {/* #路由表分析 */}

对同一个目的地址，下面两行是不同后端的示例结果，**不是要求同时存在的两条路由**。

```text
host-gw: 10.244.2.0/24 via 192.0.2.12 dev eth0
vxlan:   10.244.2.0/24 via 10.244.2.0 dev flannel.1 onlink
```

host-gw 的下一跳是对端节点。源节点需要能直接在二层到达那个下一跳，报文的 IP 目的仍是 Pod B；底层也不能过滤这类转发。仅仅能通过路由器访问 B 的管理地址不够。

VXLAN 一行看起来奇怪：`10.244.2.0` 在这里是远端隧道端点的内层标识，不是把包发往一个名为 .0 的业务 Pod。继续在 node-a 读三张表：

```bash
ip route get 10.244.2.8
ip neigh show dev flannel.1
bridge fdb show dev flannel.1
```

```text
10.244.2.8 via 10.244.2.0 dev flannel.1 src 10.244.1.0
10.244.2.0 lladdr 02:00:00:00:02:01 PERMANENT
02:00:00:00:02:01 dst 192.0.2.12 self permanent
```

从第一行拿内层下一跳，第二行得到它的 MAC，第三行用 MAC 找到远端隧道端点的外层 IP。这就是 [Linux VXLAN 的转发表](https://docs.kernel.org/networking/vxlan.html)在这里的作用。第一行的 src 是节点本地发包时的源地址选择，不意味着经过节点的每个 Pod 包都会改写成它。

### 5.2 跨节点通信测试 {/* #跨节点通信测试 */}

从两端分别查去程和回程，先记下预期路径：

```bash
# node-a：内层目标和外层目标
ip route get 10.244.2.8
ip route get 192.0.2.12

# node-b：反方向
ip route get 10.244.1.7
ip route get 192.0.2.11
```

如果内层命中隧道但外层走到了错误网卡，补查 `ip rule show` 和匹配的路由表。若开启 [DirectRouting](https://github.com/flannel-io/flannel/blob/master/Documentation/backends.md)，同一底层子网的两台机器可能直接转发，跨底层子网才封装。不能因为没观察到某一对节点的隧道流量，就断言整套 VXLAN 失效。

### 5.3 ACK Flannel 为什么还要查 VPC 路由

在 [ACK 的 Flannel 模式](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/work-with-flannel)中，VPC 路由表承担通往节点容器网段的职责。仍用本例：查发起侧关联的路由表能否把 `10.244.2.0/24` 送往 B，回程表能否把 `10.244.1.0/24` 送往 A。路由表选错、网段冲突和条目配额都会让新增节点表现异常。

这个模式不要求在每台机器上找到 `flannel.1`。检查云控制器的路由协调结果时，优先按节点、目标前缀和实际关联关系比对；不要通过手工覆盖受管路由来试错。迁到自建环境，可改用隧道或底层可达路由，仍要回答同一个问题：谁把远端 Pod 前缀指向正确节点？

### 5.4 看到跨节点通信，怎样选抓包端口

先用 `ip -d link show type vxlan` 读接口、VNI 和 `dstport`，再检查到目标 Pod 的路由。Linux Flannel 常见 UDP 8472，其他实现常见 4789；两者都可被具体配置改变。没有 4789 的包不能证明没有 VXLAN。若路由已直指同网段节点，或者两个普通 Pod 同机，物理口也可能没有预期的隧道报文。

[Flannel 后端说明](https://github.com/flannel-io/flannel/blob/master/Documentation/backends.md) · [对照 Calico 的混合地址池](./03-Calico.md)。

## 6. 防火墙规则 {/* #防火墙规则 */}

同一条数据库连接可能需要两组不同的放行条件。以 VXLAN 为例，底层网络看到节点之间的隧道流量，内层业务是 api 到 db 的 TCP 5432。用 `ip -d link show type vxlan` 查实际设备和目的端口，不要把业务端口当成隧道端口。反过来，底层隧道可达也不代表内层策略放行。

Flannel 提供基础网络不表示已经有 [NetworkPolicy 执行器](../security/04-NetworkPolicy.md)。主机防火墙、策略组件、云安全组和 Service 数据面也承担不同职责。只有确定使用 iptables 对应的代理模式，再去解释相应的 KUBE-SERVICES 链；它不是所有跨节点 Pod IP 直连都必经的负载均衡步骤。

## 7. 最佳实践 {/* #最佳实践 */}

### 7.1 性能优化 {/* #性能优化 */}

假设底层 IPv4 路径 MTU 为 1500，使用常见 VXLAN 封装，不计额外选项。外层 IP 头 20、UDP 头 8、VXLAN 头 8，加内层以太网头 14，留给内层 IP 包的上限约为 `1500 − 50 = 1450` 字节。外层改用 IPv6 或再套一层隧道都要重新计算。这里扣的是封装开销，不是让应用强制把每次写入限制为 1450 字节。

host-gw 少一层封装，但对底层可达性有要求；VXLAN 放松了二层相邻条件，代价是额外头部和封装处理。评估性能要固定收发节点、消息大小、并发、网卡卸载和实际经过的路径，不能只看插件名字。

### 7.2 故障排查 {/* #故障排查 */}

| 现象 | 优先比较 | 不能直接推出 |
|---|---|---|
| 新 Pod 创建时报找不到 subnet.env | 同节点 flanneld、节点子网、宿主机路径 | 上游地址耗尽 |
| 两边都有 IP，只有跨机连接失败 | 两端路由、邻居及 FDB 或云路由，转发策略和回程 | 数据库账号有误 |
| 握手成功，传大响应卡住 | 路径 MTU、重传与应用耗时；区分封装和直达路径 | 所有超时都是 MTU |
| 访问具体端点正常，但 VIP 不通 | 同一发起点的目标端口、端点资格、本地流量策略 | 需要重启 flanneld |

## 8. 总结 {/* #总结 */}

**自检：** 节点 B 更换了底层网卡地址，A 上去往 B 的 Pod 路由仍然存在，为什么连接可能超时？

**答案：** 不同后端的失效位置不同。host-gw 可能仍指向旧下一跳；VXLAN 内层路由可能完全正确，FDB 却保留旧的外层目的 IP；云路由模式还要检查实际目标实例。对齐节点当前地址、控制器观察到的地址和内核或云上生效的路径，再判断哪一步没完成更新。

## 9. 参考资料 {/* #参考文献 */}

- [Kubernetes 集群网络模型](https://kubernetes.io/docs/concepts/cluster-administration/networking/)
- [Flannel 的后端及限制](https://github.com/flannel-io/flannel/blob/master/Documentation/backends.md)
- [Flannel VXLAN 对远端子网变化的处理](https://github.com/flannel-io/flannel/blob/master/pkg/backend/vxlan/vxlan_network.go)
- [CNI 规范](https://www.cni.dev/docs/spec/)
