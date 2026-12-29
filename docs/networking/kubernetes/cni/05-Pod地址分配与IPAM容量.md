---
title: "机器有余量，为什么 Pod 分不到 IP"
sidebar_label: "05. Pod 地址分配与 IPAM 容量"
sidebar_position: 5
description: "沿 CNI 分配、节点地址池和跨节点路由，对照 Terway、Flannel 与自建网络，区分地址耗尽和路径故障。"
tags: [CNI, IPAM, Terway, Flannel]
---

# 机器有余量，为什么 Pod 分不到 IP

新加了一台节点，CPU、内存和卡都有余量，模型却停在 `ContainerCreating`。事件里有 `FailedCreatePodSandBox`。先看后半句：只有出现地址分配失败等具体原因，才把焦点放在 IPAM（IP 地址管理）。插件找不到、运行时异常也能产生同类事件。

## 1. 先分配地址，还是先找到路由

普通 Pod 绑定到节点后，kubelet 通过 CRI 请求创建沙箱，运行时调用 CNI 实现。插件或其代理从可用池取得地址，准备接口、路由及相应数据面；删除时还要清理并释放资源。地址可以提前批量申请，因此“Pod 第一次使用”不一定等于“上游第一次分配”。

| 示例 | Pod 地址从哪来 | 跨节点先找什么 |
|---|---|---|
| Terway 的 VPC 地址方案 | 交换机子网，经 ENI 等能力分配 | 目标 IP、弹性网卡容量、子网和安全策略 |
| ACK 文档中的 Flannel 模式 | 独立容器网段按节点划分 | VPC 中到目标节点 Pod 网段的路由 |
| 自建 Flannel VXLAN | 典型部署按节点划分 Pod 子网 | 目标子网路由、隧道设备、两端节点 IP 与 MTU |

CNI 规定运行时和插件如何对接，不规定一定用隧道。即使同为 Flannel，也不能照搬“先查 VXLAN 端口”的结论。Calico 与 Cilium 同样要核对具体地址管理和路由模式。

### 1.1 Terway 共享和独占的，究竟是什么

ENI 是接入 VPC 的弹性网卡，vSwitch 是提供地址的虚拟交换机。共享网卡不等于共享 Pod IP。先按一个普通 IPv4、单网络接口 Pod 的模型推演，实际限制还要查节点规格和网络组件。

| 维度 | 共享 ENI 的多 IP 模式 | 独占 ENI 模式 |
|---|---|---|
| Pod 获得什么 | 一块 ENI 可以承载多个地址，Pod 使用分配给自己的地址 | 一个 Pod 使用专属 ENI |
| 新建时会卡在哪里 | 已有网卡可用地址位、能否扩展网卡、子网可用地址、预热池 | 可供 Pod 独占的网卡名额、挂载与地址分配 |
| 节点规格相同，为什么密度不同 | 单卡能承载多少地址影响上界 | 先撞上网卡数量上限也可能仍有很多地址 |
| 换模式的取舍 | 有利于提高密度，但要管理共享资源和数据面 | 网卡边界更直观，容量粒度更粗，策略与加速支持需另查 |

[Terway 的网络模式](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/work-with-terway)要结合[节点池配置](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-a-node-pool-level-container-network)判断。支持按节点池选择的版本中，同一个集群也可能同时有两种模式，不能因为看到一个 DaemonSet 名字就推断所有节点。迁到其他 CNI 时，先找它从哪里取得地址、谁维护到 Pod 的路由以及本机有什么附加限制。

### 1.2 一个区还有 500 个地址，能救另一个区吗

[ACK 的网络规划](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/kubernetes-cluster-network-planning)中，交换机属于具体可用区。假设 A 区交换机剩 2 个未分配地址，B 区剩 500 个。新增 6 个 Pod 受已有卷的拓扑限制只能调度到 A，节点没有预热地址且还有足够网卡容量。此时最多满足 2 个，差 4 个。把 B 区再扩出一个子网并不能改变这次申请。

再改一个条件：节点池使用独占 ENI，A 区交换机现在有 50 个地址，候选节点共剩 1 个可交给 Pod 的网卡名额。此时上界变成 1。要先把亲和性、存储拓扑、网络配置和可用区求交集，再在候选节点上算容量。

### 1.3 kubeadm 的两对网段分别交给谁

以下片段用于读懂[新建双栈集群的配置](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/dual-stack-support/)，不是给已有集群执行升级的补丁。示例假设 IPv4 为主、节点已有两族可路由地址，由 Kubernetes 分配节点 Pod 网段，CNI 按此分配。网段仅供推演，使用前要与物理网、其他集群、VPN 和现有路由核对。

```yaml
apiVersion: kubeadm.k8s.io/v1beta4
kind: ClusterConfiguration
networking:
  podSubnet: 10.244.0.0/16,fd00:10:244::/56
  serviceSubnet: 10.96.0.0/16,fd00:10:96::/112
```

- `podSubnet` 指定 Pod 地址空间。采用节点切块时，控制器分出每台节点的范围，节点网络插件负责把具体地址交给沙箱并建立网络路径。
- `serviceSubnet` 指定服务虚拟地址空间，API Server 从中为普通 Service 分配 VIP。加大它不会给容器多发一个 IP。
- 节点自身地址又是第三组。主机多网卡、自动探测选错地址时，需检查 kubelet 的 `--node-ip` 与 Node 登记结果。填写两个地址不能代替 IPv6 路由、转发、CNI 或服务代理支持。

`kubeadm upgrade` 不支持修改这两组网段。也不要把此处的节点切块模式套到所有插件：有的 CNI 自行维护地址池，有的直接取云子网地址。先识别实际分配者，再判断该看 Node 的 `podCIDRs` 还是插件与网卡库存。

### 1.4 地址还有很多，为什么第 257 台节点拿不到网段

按 [kube-controller-manager 参数](https://kubernetes.io/docs/reference/command-line-tools-reference/kube-controller-manager/)，双栈切块的 `--node-cidr-mask-size-ipv4` 和 `--node-cidr-mask-size-ipv6` 默认分别是 24 和 64。沿用上例，假设每台节点都需要一对完整前缀，没有额外保留和碎片：

```text
IPv4：/16 → /24，可切 2^(24 - 16) = 256 块
IPv6：/56 → /64，可切 2^(64 - 56) = 256 块
双栈节点理论上限：min(256, 256) = 256
```

即便每台只跑 3 个 Pod，若 256 对前缀均已分出，第 257 台也没有整块可领。把 IPv6 父前缀从 `/56` 扩到 `/48` 只增加 IPv6 侧的切块数，IPv4 仍卡在 256。反过来，若把 IPv6 父网段设成 `/64` 且仍按 `/64` 切，就只够一台节点。**单块内地址数、可切块数、每台节点允许的 Pod 数是三个上限。**

```bash
kubectl get nodes -o custom-columns='NODE:.metadata.name,POD-CIDRS:.spec.podCIDRs,POD-LIMIT:.status.allocatable.pods'
kubectl get node worker-a -o jsonpath='{range .status.addresses[*]}{.type}{"="}{.address}{"\n"}{end}'
kubectl -n shop get pod orders-0 -o jsonpath='{.spec.nodeName}{" "}{.status.podIPs[*].ip}{"\n"}'
```

若新节点没有预期前缀，先查分配模式、控制器事件和父网段；若节点有两族前缀但沙箱创建失败，查 CNI/IPAM 记录；若 Pod 两个 IP 都已分配，下一步查实际路由和监听，见[双栈请求分层排障](../service-routing/12-IPv4与IPv6双栈请求路径与分层排障.md)。不要因为 `allocatable.pods` 还有名额就排除地址问题。

## 2. 算一笔不会重复扣减的地址账

假设同一子网还有 20 个**未分配**地址，节点 A、B 各有 3 个已经从子网取回但还未交给 Pod 的地址。A、B 的网卡还可分别新申请 4、8 个地址。每个新增 Pod 需要一个 IPv4 地址，忽略保留水位和其他限制。

```text
两台可新增 Pod 上界 = 3 + 3 + min(20, 4 + 8) = 18
如果亲和性只允许落在 A：3 + min(20, 4) = 7
```

子网剩余 20 个地址，也不保证第 8 个副本能在 A 启动。如果控制台的“剩余”已包含节点预热池，必须先去重。换成按节点固定子网的方案，B 的闲置地址通常也不能直接给 A；要检查 A 自己的分配范围。

### 2.1 有了地址，为什么只能访问同节点的副本

假设源 Pod 在 A 节点，两个目标副本分别位于 A 和 B。保持源、协议、端口和业务路径不变，用目标 Pod IP 做对照，以免 Service 在两次测试中选到不同副本。

```bash
kubectl -n demo get pods -l app=api -o wide --show-labels
kubectl -n demo get networkpolicy
kubectl -n demo describe networkpolicy
```

示意：客户端访问 `10.32.1.8:8080` 成功，访问 `10.32.2.8:8080` 超时。先核对两个目标是不是同一版本、都在监听目标端口；再检查两端策略，最后找网络路径的差异：

| 观察位置 | 应该能回答 | 不能据此推断 |
|---|---|---|
| IPAM 与沙箱 | 目标 IP 是否属于当前 Pod UID，接口是否创建 | 地址正确就表示回程路由正确 |
| 源端与目标端策略 | 源出口和目标入口若分别被隔离，是否各有允许该流量的规则 | 给目标加一条允许就一定能解决源出口限制 |
| 节点数据面 | 本地通过何种设备转发，远端通过隧道、原生路由还是云网卡 | 找不到 VXLAN 接口就表示所有跨节点通信失效 |
| 对端与回程 | 请求是否抵达，响应是否按可达路径返回 | 一次客户端超时就能定位到某一台交换机 |

[NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/) 的允许规则按方向合并，生效依赖实现支持。跨命名空间时分别查两边，并留意服务网格或其他策略层。仅凭“同机快、跨机慢”还不能认定是隧道问题；若同一远端小响应成功、大响应重传，再去查封装开销和 MTU。

### 2.2 删掉六个 Pod，为什么子网只多了三个地址

以使用普通动态地址池的 Terway 节点为例。假设节点原本有 8 个 Pod 持有地址、另有 2 个空闲缓存，空闲上限是 5。每个 Pod 占一个地址，没有固定地址、整块分配或同时发生的新申请。

| 时刻 | 正在使用 | 节点空闲 | 相对最初归还子网 |
|---|---:|---:|---:|
| 删除前 | 8 | 2 | 0 |
| 六个分配完成本地释放，尚未清理缓存 | 2 | 8 | 0 |
| 按上限回收完成 | 2 | 5 | 3 |

第二行是为了算账拆出的中间状态，监控未必采得到。最终仍有 7 个地址留在节点，另外 3 个才回到上游。若此时另外一个可用区缺地址，本节点的缓存不能直接借过去。

[配置参数](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/terway-configuration-parameters)中，`max_pool_size` 限制保留多少空闲地址，调大它不会主动填满池子；`min_pool_size` 才要求维持下限，且不能高于上限。若 50 台原本空池的节点都将下限设为 4，资源足够时会多占约 200 个地址。换来的是突发创建时少等一部分云 API 调用。参数只适用于支持该池化方式的网络模式。

### 2.3 新节点上线很慢，和老节点反复扩缩慢是一回事吗

新节点第一次创建 20 个副本，池子原本为空，仅提高缓存上限没有地址可复用。支持 `ip_warm_up_size` 的版本和模式可以在新节点加入时一次性预热；老节点先删再建的周期性突发，更应关注保留上限、下限、申请耗时和上游限流。一次性预热不是持续维持的水位。对比[Terway 分配速度与预热策略](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/optimizing-pod-network-allocation-speed-under-terway-network-plug-in)时，固定副本数，分别记录节点加入、沙箱创建、地址分配、容器启动的时间，别把镜像下载也算进分配耗时。

## 3. 根据失败位置选择下一条命令

```bash
kubectl -n demo describe pod infer-new
kubectl get node worker-a -o json | jq '{ranges:.spec.podCIDRs,pods:.status.allocatable.pods}'
kubectl get pods -A --field-selector spec.nodeName=worker-a -o wide
# 在对应节点查示意目标
ip route get 198.51.100.17
ip -d link show type vxlan
```

`podCIDRs` 为空不代表网络一定坏，某些实现自行分配；`allocatable.pods` 是节点 Pod 数量上限而非空闲 IP。统计时还要分出 hostNetwork、双栈和多网卡。若已经拿到 IP、同机可达而跨机失败，转查对端及回程路由、策略和 MTU，分配成功不证明转发成功。

### 3.1 同名 StatefulSet 副本重建，为什么还要回原可用区

在支持固定 IP 的 Terway 环境中，以下是 `PodNetworking` 的**局部字段**，不是可直接提交的完整清单：

```yaml
spec:
  allocationType:
    type: Fixed
    releaseStrategy: TTL
    releaseAfter: "1h"
```

假设 `db-0` 在 10:00 删除，10:10 重建。旧地址可能按策略保留给这个稳定名称；地址属于原虚拟交换机，重建时还要满足原可用区约束。其他区有机器和空闲地址，也不能据此认定 `db-0` 可以跨区调度。若一直未重建，到达释放期限后再查控制器是否完成回收，不要把期限当成云 API 已经执行成功的时间。

```bash
kubectl api-resources | grep -Ei 'podnetworking|podeni'
kubectl get pod db-0 -n db -o wide
kubectl describe pod db-0 -n db
```

先确认扩展资源存在，再按实际作用域核对命中策略、Pod 所有者、保留记录、虚拟交换机和事件。`Fixed` 的延迟回收不等于上节的可复用缓存；前者不能分给任意新副本。迁到普通 CNI 时，StatefulSet 的稳定名字也不会自动带来固定 Pod IP。参见[固定地址的生效条件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-a-static-ip-address-a-separate-vswitch-and-a-separate-security-group-for-each-pod)。

### 3.2 加了新交换机仍报分配失败，怎样缩小范围

先固定一个失败的 Pod，按发生顺序查，不从一行笼统的 Sandbox 错误直接推断。

```bash
kubectl -n demo get pod infer-new -o custom-columns='UID:.metadata.uid,NODE:.spec.nodeName,IP:.status.podIP'
kubectl -n demo describe pod infer-new
kubectl get nodes -L topology.kubernetes.io/zone
kubectl -n kube-system get pods -o wide --field-selector spec.nodeName=worker-a
```

1. **还没有目标节点**：看 FailedScheduling，检查节点池、可分配资源和卷约束。此时未必走到运行时的地址请求。
2. **已有节点，事件明确指向 IPAM**：查节点实际网络模式和地址来源。host-local 报分配范围耗尽时先看本机子网。Terway 模式则核对新交换机与目标节点是否同区、是否已进入有效选择范围、是否能为该实例分配或附加网卡。
3. **范围和余量都有**：按事件时间与请求标识，对齐插件日志和上游调用的权限、限流、超时结果。超时不等于云端一定没分配，还要核对当前资源归属。
4. **Pod IP 已有，跨节点失败**：回到第 2.1 节。补地址无法修复路由或策略问题。

[ACK 网络常见问题](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/faq-about-container-networks)中分别列出了容器网段耗尽和扩充交换机后仍不能分配的场景。它们的共同点是调用方拿不到地址，但真正能补充资源的层级不同。

### 3.3 加了 Pod 交换机，为什么同一节点出现两种出口表现

假设同一区原有交换机 A，又加入 B。**新建 Pod 不等于新建弹性网卡（ENI）**。按 [Terway 交换机选择与生效条件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/increase-pod-vswitches-in-a-terway-cluster)，新配置在创建 ENI 时应用，不会把已存在的 ENI 改接到 B。

| 观察 | 解释 | 要核实的下一项 |
| --- | --- | --- |
| 新 Pod 仍拿到 A 的 IP | 原有网卡还有可复用地址 | 按 Pod IP 反查 ENI、交换机和可用区，不按 Pod 创建时间猜 |
| B 有余量，节点仍分不到 | 原网卡仍在使用、是 Trunk 或实例已达到挂卡上限 | 看实例网卡槽位、每卡地址数和实际分配事件 |
| 新网卡拿到 B 的地址，集群内正常，对外超时 | 地址分配已经完成，B 的出口条件可能不同 | 比较 A、B 关联的路由表、安全规则、SNAT 覆盖及回程路径 |

例如同一节点的旧网卡可复用两个地址，随后又有一张新网卡获配 B。若只有 B 的副本失败，把所有失败请求按“节点名”聚合就会误判为随机丢包。把分组键换成“实际源 IP 对应的网卡和交换机”，再沿[两级地址转换](./06-Pod出站网络与固定出口排障.md)找差异。

**问题：** 大量 Pod 删除后地址没有马上回到云子网，是泄漏吗？

**答案：** 先比节点已使用、预留空闲、等待释放和上游未分配四种状态。若地址从使用转回了可复用池，子网余量不变也合理。只有对齐释放延时、实际存活的沙箱和未解除的分配记录后，才能判断是否有残留。

[ACK 两种网络对比](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/comparison-between-terway-and-flannel) · [Terway 源码](https://github.com/AliyunContainerService/terway) · [CNI 接口](../interfaces/03-容器网络接口-CNI.md) · [Flannel](./02-Flannel.md)
