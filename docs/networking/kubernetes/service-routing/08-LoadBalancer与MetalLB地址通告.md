---
title: "LoadBalancer 拿到 IP 后，流量怎么进集群"
sidebar_label: "08. LoadBalancer 与地址通告"
sidebar_position: 8
description: "区分控制器分配、二层或 BGP 通告、服务转发和后端就绪，对照云负载均衡与裸金属的不同证据。"
tags: [Service, MetalLB, BGP, CCM]
---

# LoadBalancer 拿到 IP 后，流量怎么进集群

同一份 `type: LoadBalancer` 清单，在云上获得一个入口，在机房里却一直 `<pending>`。Service 表达的是期望。哪个组件负责兑现，地址从哪里来，客户端如何找到它，都要看集群实现。

## 1. 四段路径

| 环节 | 云负载均衡示例 | 自建 MetalLB 示例 |
|---|---|---|
| 协调 | 对应 Service 的云控制器协调云 API、监听、后端等 | 控制器从匹配的地址池选 VIP |
| 可达 | 云网络使客户端能到入口 | Speaker 通过二层邻居发现或 BGP 宣告 |
| 转发 | 可能经节点端口，也可能直达 Pod，依实现核实 | 到达节点后由 Service 数据面选择后端 |
| 业务 | 校验健康检查与真实请求的端口、协议、路径 | 校验 EndpointSlice、端口及网络策略 |

二层模式下，一个 VIP 通常由一个节点响应 IPv4 ARP 或 IPv6 NDP，入口带宽会受该节点限制。切换还涉及客户端或网关的邻居缓存。BGP 模式则向路由器发布可达性，多个下一跳能否同时转发取决于上游选路及 ECMP。MetalLB 不负责解析 HTTP 路径，七层规则仍要找网关。

## 2. 外部流量策略为何改变可用节点

假设 A、B、C 三个节点，只有 B 上有两个就绪后端。典型的节点入口方案下，`externalTrafficPolicy: Cluster` 允许从 A 转到 B，可能多走一跳并改变客户端源地址。设为 `Local` 后，节点只使用本地合格端点，通常有利于保留源地址；若前面另有代理，应用看到的仍可能是代理地址。

MetalLB 遵守 Local 策略时还要考虑通告节点是否有本地端点。若通告规则仅允许 A、C，而业务全在 B，两个集合交集为空。只看“有两个 Ready 后端”和“有地址池”都会遗漏这个条件。

### 2.1 三种“健康”各自在测什么

先在监听器的后端组里确认目标是节点还是 Pod IP。下面以 **节点作为后端、使用 kube-proxy、云控制器按上游建议配置** 为例。

| 检查者 | 请求送到哪里 | 成功能说明什么 |
|---|---|---|
| kubelet 的 readinessProbe | 容器配置的检查目标 | 这个容器通过就绪检查；其他容器和就绪门还需满足 |
| Cluster 策略下的外部检查 | 典型为节点的 `10256/healthz` | 代理能推进规则更新且节点未处于删除状态，不要求本机有业务副本 |
| Local 策略下的外部检查 | 此 LoadBalancer Service 的 `healthCheckNodePort` | 代理健康且该节点有符合要求的本地端点 |
| 业务客户端 | 对外监听地址、真实域名与路径 | 本次请求实际通过这条入口链路 |

```bash
kubectl -n demo get svc atlas-chat -o json |
  jq '.spec | {type,loadBalancerClass,externalTrafficPolicy,healthCheckNodePort,ports}'
kubectl -n demo get endpointslice -l kubernetes.io/service-name=atlas-chat -o json |
  jq '.items[].endpoints[] | {nodeName,addresses,conditions}'
```

`healthCheckNodePort` 是给 Local 类型的 LoadBalancer 健康检查使用的，不是业务 `nodePort` 或容器 `targetPort`。若直接注册 Pod IP，检查请求可能直接发到 Pod 端口；若是 MetalLB 通告，重点查宣告资格和上游路由，不应强求它有云端探测器。见[外部负载均衡器](https://kubernetes.io/docs/tasks/access-application-cluster/create-external-load-balancer/)。

### 2.2 本地最后一个副本正在退出，为什么还收到新请求

假设 B 上最后一个副本开始终止，切片条件为 `ready=false, serving=true, terminating=true`。代理已经更新，外部负载均衡器还没凑齐连续失败次数，仍可能向 B 发送流量。在启用终止端点转发的 kube-proxy Local 路径中，如果本地端点都在终止，仍可选择其中能服务的端点承接剩余流量。若还有正常就绪的本地端点，应优先走正常端点。

这解释了为什么“让负载均衡器摘掉 B”和“B 暂时还有能力处理请求”能同时成立。把接收请求的时间与连接建立时间、[端点条件](https://kubernetes.io/docs/concepts/services-networking/endpoint-slices/)变化、最后一次外部健康检查对齐，区分检查延迟和长连接复用。具体算法见[服务代理与终止端点](https://kubernetes.io/docs/reference/networking/virtual-ips/)。

### 2.3 Local 保住了来源，为什么一个副本的连接数是另一个的三倍

假设负载均衡后端是**两台等权节点**，不是四个 Pod。两个节点都有健康端点，上游将 600 条新 TCP 连接均分给它们；每台节点只在本机就绪副本间均匀分配。

| 节点 | 分到的新连接 | 本地副本数 | 单副本平均新连接 |
|---|---:|---:|---:|
| A | 300 | 1 | 300 |
| B | 300 | 3 | 100 |

全局平均是 150。按这个数估算容量，会低估 A 上唯一副本的压力。如果继续只给 B 扩副本，在上述假设不变时，A 仍接 300 条。先确认负载均衡器是不是按节点等权，再考虑分散副本、按容量调整受支持的后端权重，或改用能直接选择 Pod 的实现。仅仅把策略切到 Cluster 可能引入跨节点转发和地址变化。

这个算式对等权**新建连接**成立，不是对每秒请求数的承诺。HTTP/2 多路复用、流式推理长连接和会话保持都会改变负载。排查时对齐“每节点新连接、每副本活跃连接、每副本请求数”三组数据。若实际是 MetalLB 二层单点通告，或上游已按端点数量加权，应先重画第一步。见[上游的外部流量权衡](https://kubernetes.io/docs/tasks/access-application-cluster/create-external-load-balancer/)与[地址在各跳的变化](./13-客户端真实IP与多级代理信任边界.md)。

## 3. 用状态区分三类失败

```bash
kubectl -n demo describe service atlas-chat
kubectl -n demo get endpointslice -l kubernetes.io/service-name=atlas-chat -o json |
  jq '.items[] | .endpoints[] | {nodeName,addresses,conditions}'
# 仅在安装 MetalLB 且有权限时查询
kubectl get ipaddresspools,l2advertisements,bgpadvertisements -A
```

1. `EXTERNAL-IP=<pending>`：核对是否有控制器认领该类 Service、地址池选择条件及分配事件。云上还要查权限和供应失败。
2. 已有 VIP，但请求没到节点：二层查同网段的邻居解析，BGP 查上游实际选中的路由和下一跳，云端查监听、健康检查与后端组。
3. 已到节点但请求失败：核对 Service 的 `targetPort`、本地端点和数据面规则。测试真实协议与 Host，不能用 VIP 是否回答 ICMP 代替业务验证。

### 3.1 后端已注册，却一直不健康

以 [ACK NLB 的 TCP 检查](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-nlb-instances-by-using-annotations)为例。以下是读配置时要对照的字段，省略共同前缀 `service.beta.kubernetes.io/alibaba-cloud-loadbalancer-`，不是完整的注解清单。

| 后缀 | 示例 | 含义 |
|---|---|---|
| `health-check-type` | `tcp` | 能建立 TCP 连接，不保证 HTTP 请求返回正确内容 |
| `health-check-connect-port` | `0` | 使用后端服务器端口，不是向 TCP 0 端口发包 |
| `health-check-interval` | `5` | 两次检查的间隔，单位为秒 |
| `unhealthy-threshold` / `healthy-threshold` | `2` / `3` | 连续失败两次判为不健康，连续成功三次才恢复 |

假设检查瞬时完成，每 5 秒发一次。第 0 秒刚成功，故障在第 1 秒发生，第 5、10 秒检查失败，约第 10 秒才判定不健康。第 11 秒服务恢复，第 15、20、25 秒成功，才满足重新纳入条件。真实切换还受检查超时、状态传播和连接保持影响。若外部 TCP 一直健康而支付接口持续返回 503，应先确认检查协议是否覆盖这条业务路径。

### 3.2 后端压根没注册，改检查阈值有用吗

没有。先查谁根据 Service 创建监听器和后端组。假设 EndpointSlice 已经有两个合格地址，但云侧列表为空，事件提示后端数量达到限制。云控制器还没完成注册，探测器根本没机会检查这两个目标。若复用了同一台负载均衡器，要把其他 Service 的后端也计入。反过来，列表里已经有地址才继续查端口、协议和放行范围。

[ACK Service 异常说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/service-troubleshooting-2)中的 CLB 错误用于辨认失败阶段，不能把具体限制照搬到 NLB。迁移时应确认[云控制器](https://kubernetes.io/docs/concepts/architecture/cloud-controller/)或替代实现实际管理哪类入口。若两个集群的 `loadBalancerClass` 不同，先核对接管条件；已设置的类不能当成可随时修改的流量开关。

### 3.3 IPv6 入口不通，IPv4 健康检查却全绿

把外部访问拆成三项：入口向客户端提供哪一族、入口实际连哪一族后端、健康检查探测哪一族的哪个端口。三项未必相同。尤其是终止连接再回源的代理，可以从 IPv6 接收请求，再用 IPv4 访问应用。单纯的同族转发不会凭空完成这种转换。

| 已知证据 | 尚未覆盖的路径 | 下一步 |
|---|---|---|
| 域名有 A 和 AAAA | 客户端是否有去往该 IPv6 的路由 | 分地址族新建连接，保持相同域名和 SNI |
| 两个入口地址都已分配 | 外部是否能把包送到正确节点或监听器 | 二层模式分别查 ARP/NDP；BGP 模式分别查前缀与下一跳 |
| IPv4 后端检查 200 | IPv6 监听、IPv6 后端或另一个业务端口 | 看真实探针的源、目标、端口与协议 |
| 某节点 IPv6 NodePort 正常 | 其他节点是否有符合流量策略的同族本地端点 | 对照本地端点分布与负载均衡注册范围 |

例如双栈用户都能打开网站，但后端只出现 IPv4 连接。若入口是七层代理，先对照它的访问日志与后端协议配置，这可能是预期行为。若目标是减少对 IPv4 的依赖，就需要证明入口到后端也能独立使用 IPv6。参见[ALB 与 NLB 的前后端地址族](../../../cloud-native/public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md)和[集群内部四格对照](./12-IPv4与IPv6双栈请求路径与分层排障.md)。

**问题：** 两个副本都在 B，入口切到另一节点就能抵御 B 掉电吗？

**答案：** 不能。通告恢复只解决入口可达，副本仍共享一台主机。应分别验证入口故障转移、后端分布和首次成功响应。

[ACK CCM](https://help.aliyun.com/zh/ack/product-overview/cloud-controller-manager) · [MetalLB 二层模式](https://metallb.io/concepts/layer2/) · [通告排障](https://metallb.io/troubleshooting/) · [Service 原理](./02-Service.md)

## 4. Pod 全绿，公网为什么仍返回 503

假设域名解析到云上的应用负载均衡，HTTPS 监听按 Host 和路径选规则，后端指向 `cart:80`，服务目标端口是 8080。[Ingress](./04-Ingress.md) 描述意图，控制器再调用云 API 创建规则、注册后端。健康探测是负载均衡器另发的请求，与 kubelet 探针的来源、协议、路径和 Host 都可能不同。

```bash
kubectl describe ingress cart -n shop
kubectl get svc cart -n shop -o yaml
kubectl get endpointslice -n shop -l kubernetes.io/service-name=cart -o wide
```

假设查得三个就绪端点，云侧目标组也是三个地址，但健康数为零，探测日志均为 `GET / → 404`，而 Pod 探的是 `/ready → 200`。这时先核对后端协议、路径、Host 和成功码，再看请求究竟是网关生成的 503 还是上游返回。若根本没有探测日志，查探测源到实际后端的安全组与路由；若注册数为零，查控制器事件、授权和目标组配额。

节点型后端要另验 NodePort 与本地端点；直达 Pod 的后端则关心 Pod IP 可路由性。地址池耗尽时，新节点已交付也未必补得出后端。自建环境的 MetalLB 通告成功同样只解决地址可达，HTTP 路由仍靠入口代理。

**回包是否走固定 NAT？** 先区分已建立入站连接的响应与应用新建的 [外部请求](../cni/06-Pod出站网络与固定出口排障.md)。后者才单独查出站路由、SNAT 地址和端口容量。若只在访问第三方时超时，比较网关后端耗时和第三方实际看到的源地址，别把公网监听当成出口证明。
