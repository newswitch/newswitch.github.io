---
title: "Pod 有 IP，为什么 Service 还会报地址耗尽"
sidebar_label: "10. ClusterIP 分配与 ServiceCIDR"
sidebar_position: 10
description: "区分 Pod IP、Service VIP 和外部地址，结合分段分配、双栈、IPAddress 归属和数据面判断扩段条件。"
tags: [Kubernetes, ClusterIP, ServiceCIDR, IPAM]
---

# Pod 有 IP，为什么 Service 还会报地址耗尽

一个新应用的两个 Pod 已经 Running，但创建 Service 时 API 返回 `range is full`。另一个应用 Service 已存在，外部地址一直 Pending。两次都有人建议“扩大 Pod 网段”，先看地址是谁分的。

## 1. 三本独立的地址账

| 地址 | 分配与归属 | 观测位置 |
|---|---|---|
| Pod IP | 由集群网络实现负责，常见为 CNI 配合 IPAM | Pod 的 `status.podIPs`、沙箱事件 |
| ClusterIP | 创建普通 Service 时由 API Server 的分配器处理，或校验显式请求 | Service 的 `spec.clusterIPs`、支持新分配器时的 IPAddress |
| 入口地址 | 云控制器、MetalLB 等实现分配或发布，也可能返回域名 | `status.loadBalancer.ingress`、控制器事件及通告 |

常见路径是客户端先访问外部入口，再通过节点或直接抵达 Pod。**三种地址不保证逐个出现在同一个包上**。ClusterIP 是服务虚拟地址，在某些数据面里根本没有一张网卡配置这个地址。扩容已有 Service 后面的 Pod 通常只增加后端地址，不会为每个副本再分一个 ClusterIP。

## 2. 一个 /24 里能创建多少个服务

假设只有一个 IPv4 段 `10.96.0.0/24`，使用文档所述的分段分配。去掉网络地址和广播地址，有 254 个候选地址。低段大小按 `min(max(16, 256 / 16), 256) = 16` 计算，对应 .1 至 .16。动态分配优先从 .17 至 .254 选择，高段用完后仍可回到低段。低段降低冲突概率，不是给某个团队的独占预留。

若已有 250 个不同地址被占用，还能申请至多 4 个。系统服务也要计入；无头 Service 的 `clusterIP: None` 不占普通 VIP。双栈要按地址族分别核算：`RequireDualStack` 需要两族地址，一族耗尽时不能用另一族的余量补足。

## 3. 从一次失败追到所有者

```bash
kubectl api-resources --api-group=networking.k8s.io
kubectl get servicecidrs.networking.k8s.io
kubectl get ipaddresses.networking.k8s.io 10.96.0.23 -o yaml
kubectl get svc -A -o custom-columns='NS:.metadata.namespace,NAME:.metadata.name,FAMILIES:.spec.ipFamilies,IPS:.spec.clusterIPs'
```

使用支持多段分配的集群时，可从 IPAddress 看到类似记录：

```yaml
spec:
  parentRef:
    resource: services
    namespace: demo
    name: atlas-chat
```

它回答的是“谁占了这个地址”，不是“端点是否健康”。API 不存在、权限不足和列表为空是三个不同结果。若创建请求已被拒绝，可能根本没有新 Service 可供 describe，优先保留客户端错误及创建方事件。

### 3.1 一族还有 900 个地址，为什么只能再建 3 个双栈服务

假设清点过实际分配和保留地址后，IPv4 池还有 3 个可分配 VIP，IPv6 池还有 900 个。每个新建的 `RequireDualStack` 普通 Service 需要各占一个，容量上界是 `min(3, 900) = 3`。若发布期间还会同时创建两个仅 IPv4 的临时 Service，留给双栈的就只有 1 个。加一个 IPv6 网段对这个瓶颈没有作用。

在支持多段分配的集群里，以下只读查询用于核对两个资源层级。`IPAddress` 是单个地址及其归属，`ServiceCIDR` 是分配范围。API 列表里能看到前者不代表能直接从对象数量得到某一段余量，还要按族和所属前缀归类，避免重复计算重叠区间。

```bash
kubectl get servicecidrs.networking.k8s.io -o custom-columns='NAME:.metadata.name,CIDRS:.spec.cidrs,DELETING:.metadata.deletionTimestamp'
kubectl get ipaddresses.networking.k8s.io fd00:10:96::20 -o jsonpath='{.spec.parentRef.namespace}{"/"}{.spec.parentRef.name}{"\n"}'
```

示意输出：

```text
NAME         CIDRS                           DELETING
kubernetes   10.96.0.0/16,fd00:10:96::/112  <none>
extra-v4     10.97.0.0/20                    <none>
shop/orders
```

### 3.2 扩大地址池、增加地址族、替换主网段是三件事

| 需求 | 影响边界 | 为什么不能只改一个对象 |
|---|---|---|
| 已有 IPv4 地址池不够 | 为现有地址族增加分配范围 | 代理、策略、网格和外部网络规则也要认识新范围 |
| 从 IPv4 单栈增加 IPv6 | 保留主族，增加另一族的控制面和数据面能力 | 节点、Pod、网络插件和 Service 都要支持；原有单栈对象不会因此全部变成双栈 |
| 替换默认主网段或更换主族 | 涉及控制面参数、系统 Service 与存量引用 | `kubernetes.default`、集群 DNS、依赖固定 VIP 的客户端及包含服务 IP 的证书都需复核 |

[扩展 Service 地址范围](https://kubernetes.io/docs/tasks/network/extend-service-ip-ranges/)所述的多段分配能力从 v1.33 起稳定。删除额外地址段时，若仍有 IPAddress 只能由该段覆盖，控制面会用 finalizer 阻止留下孤立地址。此时先按归属定位残留服务，不要强行移除保护。地址段资源进入删除流程，也不表示现有连接已经迁走。

[默认 ServiceCIDR 重配置](https://kubernetes.io/docs/tasks/network/reconfigure-default-service-ip-ranges/)描述的是集群级变更。API 能表达一个额外范围，与具体安装工具支持原地改造是两回事。比如 `kubeadm upgrade` 并不支持顺便改 Pod 和 Service 网段，另见[集群网段和节点切块](../cni/05-Pod地址分配与IPAM容量.md)。应用侧能否沿用现有 Service，取决于是否能保留它的主地址族。

## 4. 有地址了为什么还不通

扩段前确认分配器版本、地址族、与 Pod 网段及实际路由是否冲突，同时核对代理、CNI 和网络策略对新增范围的支持。新增 ServiceCIDR 不会给旧 Service 自动换 IP。删除地址范围还会受保护机制约束，不能把仍被引用的 IPAddress 当垃圾直接清掉。

**问题：** 新段的 Service 能解析，直连后端成功，但 VIP 超时。是否继续扩段？

**答案：** 该 Service 已经取得地址。先从同一个客户端比对新旧段，核对 EndpointSlice、端口、节点上的服务转发规则和相关过滤条件；若只外部地址缺失，另查负载均衡控制器。

[分段算法](https://kubernetes.io/docs/concepts/services-networking/cluster-ip-allocation/) · [扩展地址范围](https://kubernetes.io/docs/tasks/network/extend-service-ip-ranges/) · [Pod 地址](../cni/05-Pod地址分配与IPAM容量.md) · [外部入口](./08-LoadBalancer与MetalLB地址通告.md)
