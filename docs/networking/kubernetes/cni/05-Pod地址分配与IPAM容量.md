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

## 2. 算一笔不会重复扣减的地址账

假设同一子网还有 20 个**未分配**地址，节点 A、B 各有 3 个已经从子网取回但还未交给 Pod 的地址。A、B 的网卡还可分别新申请 4、8 个地址。每个新增 Pod 需要一个 IPv4 地址，忽略保留水位和其他限制。

```text
两台可新增 Pod 上界 = 3 + 3 + min(20, 4 + 8) = 18
如果亲和性只允许落在 A：3 + min(20, 4) = 7
```

子网剩余 20 个地址，也不保证第 8 个副本能在 A 启动。如果控制台的“剩余”已包含节点预热池，必须先去重。换成按节点固定子网的方案，B 的闲置地址通常也不能直接给 A；要检查 A 自己的分配范围。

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

**问题：** 大量 Pod 删除后地址没有马上回到云子网，是泄漏吗？

**答案：** 先比节点已使用、预留空闲、等待释放和上游未分配四种状态。若地址从使用转回了可复用池，子网余量不变也合理。只有对齐释放延时、实际存活的沙箱和未解除的分配记录后，才能判断是否有残留。

[ACK 两种网络对比](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/comparison-between-terway-and-flannel) · [Terway 源码](https://github.com/AliyunContainerService/terway) · [CNI 接口](../interfaces/03-容器网络接口-CNI.md) · [Flannel](./02-Flannel.md)
