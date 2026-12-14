---
title: "Chaos Mesh 架构、实验范围、中止与恢复"
sidebar_label: "02. Chaos Mesh 控制与恢复"
sidebar_position: 2
description: "拆解 Chaos Mesh CRD、控制器、Daemon 与选择器，解释 PodChaos、暂停、清理和恢复验收。"
tags: [Chaos Mesh, Kubernetes, 故障注入, 恢复]
---

# Chaos Mesh 架构、实验范围、中止与恢复

Chaos Mesh 把故障描述成 Kubernetes 资源，再由控制器协调注入与恢复。声明式管理使实验可以追踪，但不会自动使实验安全；对象权限、选择器和恢复路径仍由使用者负责。

## 1. 控制链路

```mermaid
flowchart TB
    A[实验 CRD 与参数] --> B[Controller Manager]
    B --> C[解析选择器与目标]
    C --> D[Chaos Daemon 或相应执行路径]
    D --> E[隔离环境目标工作负载]
    E --> F[业务指标与恢复证据]
    B --> G[实验状态与清理]
```

Chaos Daemon 可能需要高权限来操作网络命名空间、运行时等底层能力。安装位置、运行时 Socket、权限与命名空间范围必须按版本审阅，不能把它当成普通无权限监控组件。Dashboard 只是管理入口，不应绕过认证暴露。

本篇不提供生产安装或运行指令。理解配置时先核对目标正式 Chart 与 CRD，再看 [安装文档](https://chaos-mesh.org/docs/production-installation-using-helm/)，不要直接套用旧 Docker Socket 路径。

## 2. 一个限制范围的 PodChaos 样例

下面仅用于阅读和隔离环境审查，不会由本文自动提交到集群。假定已经批准的 `chaos-lab` 命名空间存在，目标工作负载带有两个指定标签，并且具有足够冗余：

```yaml
apiVersion: chaos-mesh.org/v1alpha1
kind: PodChaos
metadata:
  name: demo-unavailable
  namespace: chaos-lab
spec:
  action: pod-failure
  mode: one
  duration: "30s"
  selector:
    namespaces: [chaos-lab]
    labelSelectors:
      app: demo
      chaos-opt-in: "true"
```

`action` 表示故障类型；`mode: one` 只选择符合条件的一个目标，不是整个集群任意一个；`duration` 限制这类持续性注入的时间；`selector` 定义候选集合。配置解释参见 [PodChaos](https://chaos-mesh.org/docs/simulate-pod-chaos-on-kubernetes/)和[选择范围](https://chaos-mesh.org/docs/define-chaos-experiment-scope/)。

多个选择条件需要共同满足。创建前应独立枚举候选对象，核对真实命名空间和标签，不使用空选择器或笼统系统标签来“先看看效果”。还要避免选中控制器、监控和负责恢复的基础组件。

## 3. Pod Failure 与 Pod Kill 不同

`pod-failure` 表达一段时间不可用；`pod-kill` 是一次性终止行为，后续是否重建取决于工作负载控制器。单独创建的裸 Pod 被终止后，不会因为安装了 Chaos Mesh 就自动出现一个新副本。

一次性终止动作不能靠暂停或 `duration` 撤销已经发生的终止。原有内存状态、连接和未提交业务也不会自动回来。PDB 主要约束特定自愿驱逐路径，不能假定任意故障注入或强制终止都会受它保护。

## 4. 暂停不是冻结一切

对于支持暂停的持续性实验，设置 `experiment.chaos-mesh.org/pause=true` 会让控制器开始恢复注入状态。应同时观察控制器是否正常、目标是否可达以及实验 Status，而不是看到注解写入成功就宣布恢复。

暂停期间的时间如何计入 Duration、恢复时是否会继续注入，要按目标版本语义核对。一次性 `pod-kill` 等动作不因暂停而回到终止前。[运行与暂停文档](https://chaos-mesh.org/docs/run-a-chaos-experiment/)明确区分了这些行为。

不能把“删除 CR 就必然无条件清除一切”当作安全兜底。控制器或节点失联时，清理可能无法完成；Finalizer 卡住往往意味着恢复尚未完成。贸然强删 Finalizer 可能仅删除控制对象，却留下底层故障状态。

## 5. 结束后验证三层恢复

第一层是注入状态已经撤销，目标节点和网络没有残留的实验设置；第二层是 Kubernetes 对象重新就绪并符合期望；第三层是业务连接、队列、数据与有效吞吐恢复。

例如 Ready 全绿而请求仍慢，可能是连接池、重试积压、缓存冷启动或数据修复尚未完成。应保留注入、错误增长、恢复动作和业务回归的同一时间线，并观察足够长窗口，而不是用一次成功请求作为收尾。

## 6. 自检与解答

**问题：Duration 到期是否就能保证业务恢复？**

不能。它控制特定故障注入生命周期，业务还可能有重试积压、状态损坏或冷启动。恢复必须另行验收。

**问题：实验资源一直 Terminating，直接删除 Finalizer 是否合理？**

不应作为默认操作。先查控制器、节点和实际注入状态，按对应故障类型执行受控清理。清除元数据并不等于清除了底层影响。
