---
title: "Deployment 创建了，为什么连 Pending 的 Pod 都没有"
sidebar_label: "10. 默认请求与配额准入"
sidebar_position: 10
description: "从 LimitRange 注入默认值到 ResourceQuota 拒绝，推导多容器、副本数和滚动升级的配额峰值。"
tags: [LimitRange, ResourceQuota, 准入, Kubernetes]
---

# Deployment 创建了，为什么连 Pending 的 Pod 都没有

提交 Deployment 后，副本目标已经是 3，但 `kubectl get pods` 只有两个 Running，等不到第三个 Pending。先分清两次请求：用户创建 Deployment，ReplicaSet 控制器稍后才向 API Server 创建 Pod。前者被接受，不代表后者一定被接受。

## 1. 三道问题，三种观察位置

| 问题 | 由谁决定 | 拒绝时先看哪里 |
|---|---|---|
| 单个容器的请求和上限是否合法 | LimitRange 等准入策略 | 创建错误、控制器事件 |
| 命名空间还能否承诺这份请求 | ResourceQuota | `FailedCreate`、配额的 Used 和 Hard |
| 是否有某台机器放得下 | 调度器 | 已存在 Pod 的 `FailedScheduling` |

下面是一个命名空间中两项策略的节选，不是完整安装清单。假设没有其他修改资源的准入组件。

```yaml
# LimitRange 的 spec.limits 中一项
type: Container
defaultRequest:
  cpu: 250m
default:
  cpu: "1"
```

```yaml
# ResourceQuota 的 spec.hard
requests.cpu: "4"
pods: "8"
```

`defaultRequest` 给缺请求的容器提供默认请求，`default` 给缺限制的容器提供默认上限。这里只讨论下例中辅助容器两者都没填的情形。显式填了 limit 却缺 request 时还要考虑资源默认化规则，不能机械套用 250m。已有 Pod 也不会因后来修改 LimitRange 自动重写。

## 2. 一次只差 250m 的发布

已有其他工作负载占用了 500m。新副本有一个请求 1000m 的主容器，还有一个未填 CPU 的日志容器。假定没有 init、额外开销或其他配额瓶颈。

```text
只看主容器：500 + 3 × 1000 = 3500m，看似够用
准入后每份：1000 + 250 = 1250m
前两份创建后：500 + 2 × 1250 = 3000m
第三份创建时：3000 + 1250 = 4250m，超过 4000m
```

Pod 创建会被拒绝，不能边等机器边排队。即使增加十台机器，命名空间的 Hard 也不会随之增加。反过来，若配额改为 4500m，可以放下三份，但滚动时同时存在四份就需要 5500m。旧副本终止并停止计入配额也需要时间。

## 3. 从父对象往下查

```bash
kubectl -n demo get deploy,rs,pods -l app=atlas-chat
kubectl -n demo describe rs atlas-chat-abc
kubectl -n demo describe resourcequota
kubectl -n demo get limitrange -o yaml
kubectl -n demo get pod infer-a -o json |
  jq '.spec.containers[] | {name,resources}'
```

典型事件摘要：`FailedCreate: exceeded quota ... requested: requests.cpu=1250m, used: requests.cpu=3, limited: requests.cpu=4`。把错误里的资源键和单位逐项换算。403 还可能来自 RBAC 等其他原因，关键是错误正文。被拒绝的 Pod 无法再读取，已创建的同模板副本只能作为对照；策略若已改变，回到当时的事件和审计。

**问题：** 在服务器端预演了 Deployment，为什么上线仍失败？

**答案：** 预演验证了该 Deployment 请求，没有运行后续控制循环去逐个创建真实 Pod，也不会为未来发布保留配额。要把每份准入后的资源、同时存在的副本峰值和同命名空间的其他发布一起算。

[LimitRange](https://kubernetes.io/docs/concepts/policy/limit-range/) · [ResourceQuota](https://kubernetes.io/docs/concepts/policy/resource-quotas/) · [命名空间](./03-Namespace.md) · [多容器有效请求](../../../projects/ai-cluster-internals/05-副本选址与调度打分.md)
