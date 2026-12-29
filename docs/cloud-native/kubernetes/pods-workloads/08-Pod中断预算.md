---
title: "Pod 中断与 PDB（Pod 中断预算）"
sidebar_label: "08. Pod 中断与 PDB（Pod 中断预算）"
sidebar_position: 8
description: "了解 Kubernetes 中 Pod 的自愿和非自愿中断类型，以及如何使用 Pod 中断预算（PDB）来保护关键应用程序的可用性，确保在集群维护和扩缩容等操作中维持服务稳定性。"
tags: [Kubernetes, Pod, 学习路线]
---

# Pod 中断与 PDB（Pod 中断预算）

三份副本里有一份已经不健康，维护时还能再驱逐一份吗？答案取决于预算、当前健康状态和使用的中断接口，不能只看副本总数。

## 1. Pod 中断预算机制与高可用实践 {/* #pod-中断预算机制与高可用实践 */}

Pod 中断预算（Pod Disruption Budget，简称 PDB）是 Kubernetes 中用于保护应用程序可用性的重要机制。
本文将帮助应用程序开发者构建高可用应用，同时为集群管理员提供安全执行自动化运维操作的指导。

## 2. 中断类型：自愿与非自愿 {/* #中断类型自愿与非自愿 */}

Pod 的生命周期可能因各种原因而终止，主要分为两大类：非自愿中断和自愿中断。

### 2.1 非自愿中断 {/* #非自愿中断 */}

非自愿中断是指由于不可预见的硬件或系统故障导致的 Pod 终止，主要包括：

- 硬件故障：节点物理机器故障
- 操作失误：管理员意外删除虚拟机实例
- 基础设施问题：云提供商故障、虚拟化层异常
- 系统故障：内核崩溃（kernel panic）
- 网络分区：节点因网络问题与集群失联
- 资源耗尽：节点资源不足导致 Pod 被驱逐

> 注意：除资源不足外，这些情况并非 Kubernetes 特有，而是分布式系统的常见挑战。

### 2.2 自愿中断 {/* #自愿中断 */}

自愿中断是指由人为操作或自动化流程主动触发的 Pod 终止，分为以下几类：

- 应用程序维护操作：删除或更新 Deployment 等工作负载控制器、修改 Pod 模板导致重新部署、直接删除 Pod（通常为误操作）
- 集群运维操作：[节点排空（drain）](https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/)进行维护或升级、集群缩容时移除节点、资源调度优化时迁移 Pod

这些操作可能由管理员手动执行，也可能通过自动化工具完成。建议向集群管理员或云服务提供商确认是否启用了相关自动化功能。

## 3. 应对中断的策略 {/* #应对中断的策略 */}

针对不同类型的中断，需采取相应的防护和管理措施。

### 3.1 减轻非自愿中断的影响 {/* #减轻非自愿中断的影响 */}

- 资源配置：为 Pod [正确配置资源请求和限制](https://kubernetes.io/docs/tasks/configure-pod-container/assign-cpu-resource/)
- 应用程序复制：部署多副本应用程序（[无状态应用](https://kubernetes.io/docs/tasks/run-application/run-stateless-application-deployment/)和[有状态应用](https://kubernetes.io/docs/tasks/run-application/run-replicated-stateful-application/)）
- 分布式部署：使用反亲和性策略将副本分散到不同机架或可用区

### 3.2 管理自愿中断 {/* #管理自愿中断 */}

不同集群的自愿中断频率差异很大。基础的 Kubernetes 集群可能很少发生自愿中断，但生产环境通常需要定期进行：

- 节点系统更新
- 集群版本升级
- 自动扩缩容操作

Kubernetes 通过 Pod 中断预算机制来平衡运维需求与服务可用性。

## 4. Pod 中断预算的工作机制 {/* #pod-中断预算的工作机制 */}

PDB 约束经过 Eviction API 的自愿驱逐，不拦截所有删除。选择 `minAvailable` 与 `maxUnavailable` 其中之一，配合选择器使用。

- 最小可用副本数：据此判断驱逐后是否仍有足够的健康副本，并不保证实际存活数量
- 最大不可用副本数：基于期望规模计算允许的不可用量，非自愿故障也可能消耗预算
- 标签选择器：精确指定受保护的 Pod 范围

### 4.1 工作流程 {/* #工作流程 */}

Pod 中断预算的典型工作流程如下：

1. 创建 PDB：应用程序所有者为关键服务定义中断预算
2. 中断请求：管理员或自动化工具通过 [Eviction API](https://kubernetes.io/docs/concepts/scheduling-eviction/api-eviction/) 请求驱逐 Pod
3. 预算检查：Kubernetes 验证驱逐操作是否违反 PDB 约束
4. 执行或拒绝：满足预算要求时执行驱逐，否则拒绝请求

### 4.2 重要特性 {/* #重要特性 */}

- 直接删除 Pod 不经此预算；[节点压力驱逐、调度抢占与 OOM](./11-节点压力驱逐与OOM辨别.md)也应分别判断。
- 优雅终止：通过 Eviction API 驱逐的 Pod 会按照 `terminationGracePeriodSeconds` 优雅关闭
- 滚动更新兼容：控制器（如 Deployment）在滚动更新时不受 PDB 限制

## 5. 实践示例：节点维护场景 {/* #实践示例节点维护场景 */}

以下示例展示了 PDB 在节点维护场景下的实际应用。

### 5.1 初始状态 {/* #初始状态 */}

下表展示了 3 节点集群的初始 Pod 分布：

|       node-1       |      node-2       |      node-3       |
| :----------------: | :---------------: | :---------------: |
| pod-a  *available* | pod-b *available* | pod-c *available* |
| pod-x  *available* |                   |                   |

其中 pod-a、pod-b、pod-c 属于同一个 Deployment，配置了要求至少 2 个副本可用的 PDB。

### 5.2 第一步：排空 node-1 {/* #第一步排空-node-1 */}

管理员执行 `kubectl drain node-1`，Pod 状态如下：

|  node-1 *draining*   |      node-2       |      node-3       |
| :------------------: | :---------------: | :---------------: |
| pod-a  *terminating* | pod-b *available* | pod-c *available* |
| pod-x  *terminating* |                   |                   |

控制器检测到 pod 终止，创建替代 Pod：

|  node-1 *draining*   |      node-2       |      node-3       |
| :------------------: | :---------------: | :---------------: |
| pod-a  *terminating* | pod-b *available* | pod-c *available* |
| pod-x  *terminating* | pod-d *starting*  |       pod-y       |

### 5.3 第二步：等待新 Pod 就绪 {/* #第二步等待新-pod-就绪 */}

| node-1 *drained* |      node-2       |      node-3       |
| :--------------: | :---------------: | :---------------: |
|                  | pod-b *available* | pod-c *available* |
|                  | pod-d *available* |       pod-y       |

### 5.4 第三步：尝试排空 node-2 {/* #第三步尝试排空-node-2 */}

假设三个副本当前都健康，`minAvailable: 2`，没有其他正在处理的驱逐。此刻通常只允许再中断一个健康副本。`kubectl get pdb -o wide` 可查看 `ALLOWED DISRUPTIONS`，它是动态值，不是预先锁定的配额。以 pod-b 的请求先通过且替补未就绪为例：

1. 成功驱逐 pod-b（仍有 2 个副本可用）
2. 拒绝驱逐 pod-d（会导致可用副本少于 2 个）

最终状态可能如下：

| node-1 *drained* | node-2 *draining* |      node-3       |    *no node*    |
| :--------------: | :---------------: | :---------------: | :-------------: |
|                  |                   | pod-c *available* | pod-e *pending* |
|                  | pod-d *available* |       pod-y       |                 |

此时需要增加集群容量或等待资源释放才能继续维护操作。

## 6. 角色分离与最佳实践 {/* #角色分离与最佳实践 */}

Pod 中断预算支持以下角色分离，便于团队协作和职责明确。

- 应用程序所有者：定义业务可用性要求，创建 PDB
- 集群管理员：执行基础设施维护，遵循 PDB 约束
- 平台团队：提供自动化工具，集成 Eviction API

### 6.1 集群维护策略 {/* #集群维护策略 */}

根据不同需求选择合适的维护策略，见下表：

| 策略 | 停机时间 | 资源成本 | 自动化程度 | 适用场景 |
|------|----------|----------|------------|----------|
| 接受停机 | 有 | 低 | 高 | 测试环境 |
| 蓝绿部署 | 取决于切流与会话处理 | 高 | 中 | 可并行运行两套环境 |
| PDB + 滚动维护 | 取决于剩余吞吐和摘流速度 | 需保留接替容量 | 高 | 可分批替换的服务 |

## 7. 配置建议 {/* #配置建议 */}

合理配置 PDB 和应用架构，有助于提升系统可用性和维护效率。

### 7.1 PDB 最佳实践 {/* #pdb-最佳实践 */}

- 合理设置预算：平衡可用性和维护效率
- 测试验证：在非生产环境验证 PDB 行为
- 监控告警：跟踪中断事件和预算使用情况
- 文档记录：明确记录中断容忍度要求

### 7.2 应用程序设计 {/* #应用程序设计 */}

- 实现优雅关闭处理
- 支持快速启动和健康检查
- 设计无状态或状态可恢复的架构

### 7.3 训练需要保存进度时，谁能推迟中断

假设三副本应用配置 `minAvailable: 2`。目前三份健康，忽略并发变更，第一份通过 Eviction API 离开后，在替代副本 Ready 前通常没有预算再驱逐第二份。预算是基于观察状态的许可，不能保证第一份的最后一个请求已经完成，更不会替训练进程保存进度。

| 路径 | 谁做决定 | 与预算的关系 |
|---|---|---|
| 维护工具调用 Pod 的 eviction 子资源 | API Server 检查中断预算 | 预算不足时请求可能收到 429，结合响应原因区分限流 |
| 直接删除、控制器更新、节点压力驱逐 | 删除调用方、工作负载控制器或 kubelet | 不是上述 Eviction API 的许可路径；已经不可用的副本仍可能消耗预算 |
| 协调式 EvictionRequest | 请求者声明意图，响应者可以先替换、迁移或保存进度 | 默认兜底响应者走常规 Eviction API；不能把对象创建成功当作完成驱逐 |

[EvictionRequest](https://kubernetes.io/docs/concepts/workloads/pods/disruptions/#evictionrequest-api) 在 v1.38 是默认关闭的 Alpha，依赖 EvictionRequestAPI 门控和参与协调的组件。旧集群的普通 drain 不会因为新增了这个 API 就自动理解训练任务。

**问题：** 单副本训练任务设置 `minAvailable: 1`，足以保证节点断电后不丢进度吗？

**答案：** 不足。它能限制一部分主动驱逐，不会阻止掉电。应核对此前最后一次完整检查点、数据读取位置、可替代设备和实际恢复能力。还要识别真正保存检查点的控制器或进程，以及超时后的处理方式。

### 7.4 同样想保住七成副本，为什么一个也动不了

期望 3 份、当前 3 份都 Ready，选择器只匹配这一个 Deployment。下表是三种互斥方案，不是给它同时套三条预算。

| 配置 | 计算 | 允许中断的健康副本 |
|---|---|---:|
| `minAvailable: "70%"` | 至少健康数向上取整，2.1 变成 3 | 0 |
| `maxUnavailable: "30%"` | 最多不可用数也向上取整，0.9 变成 1 | 1 |
| `minAvailable: 2` | 固定保住 2 份 | 1 |

第三行在扩到 10 份后仍只保 2 份。第二行如果只剩一个期望副本，允许不可用数仍会进位成 1，可能完全停服。先根据能承受的最小容量选语义，再把 HPA 的上下限分别代入。

```bash
kubectl -n demo get pdb atlas-chat -o json | jq '{
  wanted:.metadata.generation, seen:.status.observedGeneration,
  selected:.spec.selector, expected:.status.expectedPods,
  healthy:.status.currentHealthy, keep:.status.desiredHealthy,
  allowed:.status.disruptionsAllowed, pending:.status.disruptedPods,
  conditions:.status.conditions}'
```

先看代次是否追平，再看选中的副本是否符合预期。`disruptedPods` 可记录已接受驱逐、但预算控制器尚未观察到删除的 Pod，因此用一次查询做减法不能替代实际许可。

### 7.5 为什么坏副本反而挡住了排空

三份里只有一份 Ready，预算要求保住两份。现在要驱逐的是一个 **Running 但不 Ready** 的副本，例如卡在启动检查的进程。

- 默认 `IfHealthyBudget`：当前健康数 1 小于要求的 2，可能挡住这次驱逐，让进程有机会自行就绪。若它永远不会好，排空也可能一直等。若另一个副本先恢复，健康数达到 2，即使健康副本的预算仍为 0，也可以放行这个不健康副本。
- `AlwaysAllow`：允许驱逐上述不健康副本，不等它恢复。好处是坏进程不再长期阻塞维护；代价是慢启动应用可能丢掉已有的初始化进度。它不豁免健康副本，也不保证替代副本有地方运行。

排空程序调用的是 Pod 的 `eviction` 子资源。读响应时区分三种情况：`200` 表示请求获准，后续仍有优雅终止和补副本过程；`429` 需结合响应内容区分预算暂时不足和 API 限流；`500` 要查响应与控制面日志，例如多个 PDB 同时选中一个 Pod 的错误配置。一直重试不能消除选择器重叠。

[预算字段](https://kubernetes.io/docs/reference/kubernetes-api/policy-resources/pod-disruption-budget-v1/) · [驱逐 API 的返回值](https://kubernetes.io/docs/concepts/scheduling-eviction/api-eviction/) · [节点排空预检](../commands/05-kubectl工作负载发布与节点维护.md)

## 8. 总结 {/* #总结 */}

Pod 中断预算（PDB）是 Kubernetes 集群高可用和安全运维的关键保障。
通过合理配置 PDB、优化应用架构和团队协作，可有效降低中断风险，提升服务稳定性和自动化运维能力。

## 9. 参考资料 {/* #参考文献 */}

- [Pod 中断预算配置指南 - kubernetes.io](https://kubernetes.io/docs/tasks/run-application/configure-pdb/)
- [节点安全排空操作 - kubernetes.io](https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/)
- [Kubernetes 官方中断文档 - kubernetes.io](https://kubernetes.io/docs/concepts/workloads/pods/disruptions/)
