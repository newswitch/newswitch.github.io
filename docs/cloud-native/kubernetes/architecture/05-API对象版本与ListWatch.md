---
title: "写入成功不等于生效：从对象版本到 List-Watch"
sidebar_label: "05. API 对象版本与 List-Watch"
sidebar_position: 5
description: "用一次 Deployment 变更辨认对象身份、期望代次、读取进度、并发冲突与控制器重连。"
tags: [Kubernetes API, Watch, Informer, SSA]
---

# 写入成功不等于生效：从对象版本到 List-Watch

发布系统显示 `configured`，页面仍是旧镜像。对 API Server 来说，写请求已被接受；对 Deployment 控制器来说，可能还没处理到这一版；对用户而言，还要等新后端真正接到流量。三个判断用的不是同一个版本号。

## 1. 一次发布留下四个标记

```bash
kubectl -n demo get deploy atlas-chat -o json | jq '{
  uid:.metadata.uid,rv:.metadata.resourceVersion,
  desired:.metadata.generation,observed:.status.observedGeneration,
  replicas:.spec.replicas,updated:.status.updatedReplicas,
  available:.status.availableReplicas}'
```

```text
时刻   UID   rv     desired  observed  replicas  updated  available
T0     A     812    7        7         3         3        3
T1     A     820    8        7         3         3        3
T2     A     831    8        8         3         1        3
T3     B     901    1        1         3         1        1
```

T1 的状态可能还在描述旧模板。T2 控制器已观察到第 8 代，只有一个副本使用新模板，三个可用副本可以包含旧版。T3 同名但 UID 已变，要重新建立时间线。

- `generation` 表示期望的代次，哪些变化触发递增由资源类型定义。`observedGeneration` 是支持它的控制器报告的进度；相等也不保证执行成功。
- `resourceVersion` 是 API 并发与读取进度标记，状态回写也能改变它。不要把示例数值相减估算这次部署写了多少次，更不能比较两套集群的数值来判断哪个业务更新。

## 2. 为什么先列举，再跟踪

```text
LIST /apis/apps/v1/namespaces/demo/deployments
  → 集合 metadata.resourceVersion="840"，其中 atlas-chat 自身仍为 "831"
WATCH 同一范围和选择器，从集合版本 "840" 继续
  → MODIFIED / DELETED / ADDED … → 更新本地缓存 → 对象键入队
```

传统 List-Watch 用集合快照作为起点，随后接上变化流。不要取最后一行对象的版本当集合进度。网络断开后，历史仍可用时可从已处理进度续接；若返回 `410 Gone` 表示所需历史已不可用，应重建对应范围的缓存、重新列举再继续。收到 `BOOKMARK` 可以推进观察进度，它既不是业务事件，也没有固定到达周期。

缓存和工作队列降低控制器反复全量查询的代价，换来短暂滞后。一个键可能在排队期间多次变化，控制器应该按最新状态重算差异，而不能假定每个事件都只到达一次。涉及外部资源时还需核对 UID，防止同名新对象继承旧动作。

## 3. 同样是冲突，处理方式不同

- 普通更新携带旧版本，被并发写入抢先：重新读取最新对象，重算本次差异。盲目重放旧对象可能覆盖别人的变更。
- Server-Side Apply 想改另一个管理者拥有的字段：重新读取并不能解决归属。查看 `kubectl -n demo get deploy atlas-chat -o yaml --show-managed-fields`，定位 `manager`、`operation`、`subresource` 和具体路径。若自动伸缩器和发布模板都管理副本数，应协调谁持续负责该字段，不应习惯性强制接管。

**问题：** 期望和观察代次相等，为什么还返回旧版本？

**答案：** 检查更新副本数、新旧 ReplicaSet、可用端点和真实命中。前两列只能说明控制器看到了期望，不能证明网关已停止向旧实例发流量。

[API 读取与版本](https://kubernetes.io/docs/reference/using-api/api-concepts/) · [字段管理](https://kubernetes.io/docs/reference/using-api/server-side-apply/) · [Informer 源码](../extensions/development/05-client-go-informer源码分析.md)
