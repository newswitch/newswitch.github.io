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

### 1.1 只写一半时，准入拿什么算

沿用上面的 CPU 策略，只看一个普通容器，命名空间还没有其他用量。按[默认 CPU 的不同输入](https://kubernetes.io/docs/tasks/administer-cluster/manage-resources/cpu-default-namespace/)逐行推演：

| 提交的 request | 提交的 limit | 最终 request | 最终 limit | 为什么 |
| --- | --- | --- | --- | --- |
| 未写 | 未写 | 250m | 1 | 两项由策略补足 |
| 未写 | 600m | 600m | 600m | 已显式给上限，请求按该上限默认化 |
| 400m | 未写 | 400m | 1 | 请求保留，补上限 |
| 1500m | 未写 | 无可用结果 | 无可用结果 | 补进 1 核后低于请求，最终规格不合法 |

最后一行不是配额耗尽。先看错误中的容器名和字段路径，不能假定默认值会自动放大到足够高。各资源独立处理：填写 CPU 不会补齐内存。[LimitRange 规则](https://kubernetes.io/docs/concepts/policy/limit-range/)还指出，多份策略同时提供默认值时，不能依赖确定的选择顺序。

### 1.2 符合最小、最大值，为什么仍被拒绝

换成另一组独立的 `spec.limits` 示例：

```yaml
limits:
  - type: Container
    min: {cpu: 100m}
    max: {cpu: "2"}
    maxLimitRequestRatio: {cpu: "4"}
```

一个容器显式申请 200m、限制 1 核。两端都在范围内，但 `1000 ÷ 200 = 5`，超过允许的 4。若实际需要的基线是 250m，配 250m 和 1 核才刚好满足比例；若确实只需要 200m 基线，也可以评估 800m 上限是否会导致节流。前者增加调度和配额消耗，后者改变运行时行为。

[字段定义](https://kubernetes.io/docs/reference/kubernetes-api/core/limit-range-v1/)要求参与比值的两项均非零。`type: Container` 是逐容器检查；一个主容器符合规范，不能替另一个超比例的辅助容器抵扣。

## 2. 一次只差 250m 的发布

已有其他工作负载占用了 500m。新副本有一个请求 1000m 的主容器，还有一个未填 CPU 的日志容器。假定没有 init、额外开销或其他配额瓶颈。

```text
只看主容器：500 + 3 × 1000 = 3500m，看似够用
准入后每份：1000 + 250 = 1250m
前两份创建后：500 + 2 × 1250 = 3000m
第三份创建时：3000 + 1250 = 4250m，超过 4000m
```

Pod 创建会被拒绝，不能边等机器边排队。即使增加十台机器，命名空间的 Hard 也不会随之增加。反过来，若配额改为 4500m，可以放下三份，但滚动时同时存在四份就需要 5500m。旧副本终止并停止计入配额也需要时间。

### 2.1 配额放行后，线程为什么还会创建失败

沿用上例，假设三份终于全部创建成功。主容器请求与限制均为 1 CPU，日志容器请求 250m、上限 1 CPU。按普通的容器级资源配置，即使内存请求与限制一致，日志容器的 CPU 配置也会让整个 Pod 不满足 Guaranteed 的条件，实际可查 `status.qosClass`。QoS 不是第四道配额检查，也不保证线程数量。

```bash
kubectl get pod -n demo api-0 -o jsonpath='{.status.qosClass}{"\n"}'
kubectl describe quota -n demo
```

假设业务报 `Resource temporarily unavailable`，在对应的 cgroup v2 层看到 `pids.current=512`、`pids.max=512`，失败窗口内 `pids.events` 的 max 计数也增加了。此时应沿容器、Pod 和父级逐层检查任务数限制与线程来源；若没有对应增量，再排查用户进程上限和系统资源。量纲不同：将命名空间 CPU 配额从四核调到八核并不能解除 PID 限制。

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

### 3.1 总配额还剩 8 核，为什么请求 2 核失败

假设命名空间内存在 `all-workloads` 和 `online-only` 两份 ResourceQuota。下面是第二份的 `spec`；`online` 是已存在的 PriorityClass 名称：

```yaml
hard:
  requests.cpu: "8"
scopeSelector:
  matchExpressions:
    - scopeName: PriorityClass
      operator: In
      values: ["online"]
```

```bash
kubectl get resourcequota -n demo -o json |
  jq '.items[] | {name:.metadata.name, scopes:.spec.scopes,
    selector:.spec.scopeSelector, desired:.spec.hard,
    hard:.status.hard, used:.status.used}'
```

```text
# 摘取 requests.cpu
名称               匹配范围       Used    Hard
all-workloads      全部            12      20
online-only        online           7       8
```

同一份 `online` Pod 必须同时通过两项检查。总量将到 14，未超 20；子集将到 9，超过 8。余额不能相加，Used 也不能相加：在线工作负载的 7 核已经在 12 核中。[ResourceQuota API](https://kubernetes.io/docs/reference/kubernetes-api/core/resource-quota-v1/)区分期望上限、状态中的实际限制和已计用量。刚修改配额时，复核状态及控制器最近一次创建结果；一次查询不会为下一次发布锁住余额。

### 3.2 任务已经完成，配额为什么还不归零

假设命名空间只剩 2 个 Running、1 个 Pending、5 个 Succeeded 的 Pod，均未删除，没有其他作用域限制：

| 资源键 | 预期计数 | 解释 |
| --- | ---: | --- |
| `pods` | 3 | 非终态 Pod；还没绑定节点的那个也计算在内 |
| `count/pods` | 8 | API 中仍存在的 Pod 对象，包括已完成的对象 |

若拒绝信息写的是 `count/pods`，释放 CPU 不能解决问题，先核对完成任务的对象留存策略。若写的是 `requests.memory`，则按匹配范围核对非终态 Pod 的有效内存请求。另一个容易混的名字是配额作用域 `Terminating`，它按 Pod 的 `activeDeadlineSeconds` 判断，不等同于命令行显示正在删除。参见[配额类型与作用域](https://kubernetes.io/docs/concepts/policy/resource-quotas/)。

## 4. 自检与答案

**问题：** Pod 已经在 API 中，尚未绑定节点。它占用什么？

**答案：** 普通非终态 Pod 可以已经占用命名空间配额，但还没有作为已绑定 Pod 计入某台节点。检查[门控和调度事件](./12-调度门控与Pending分层.md)，再算[节点的可调度余量](./15-从节点预留到Pod可调度容量.md)。若连对象都没有，按[配额拒绝示例](https://kubernetes.io/docs/tasks/administer-cluster/manage-resources/quota-memory-cpu-namespace/)核对错误中每个资源键的 requested、used 和 limited。

**问题：** 在服务器端预演了 Deployment，为什么上线仍失败？

**答案：** 预演验证了该 Deployment 请求，没有运行后续控制循环去逐个创建真实 Pod，也不会为未来发布保留配额。要把每份准入后的资源、同时存在的副本峰值和同命名空间的其他发布一起算。

[LimitRange](https://kubernetes.io/docs/concepts/policy/limit-range/) · [ResourceQuota](https://kubernetes.io/docs/concepts/policy/resource-quotas/) · [命名空间](./03-Namespace.md) · [多容器有效请求](../../../projects/ai-cluster-internals/05-副本选址与调度打分.md)
