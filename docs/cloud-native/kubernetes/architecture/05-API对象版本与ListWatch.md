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

### 2.1 为什么读到 v2，底层可能还是 v1

假设自定义资源 `Dataset` 的 v1、v2 可以互转，两版都对外提供。昨天只有 v1 是存储版本，今天把新写入的存储版本切到 v2。

| 时间 | 操作 | 客户端看到 | 底层可以仍是什么 |
|---|---|---|---|
| 昨天 | 创建 A | v1 | v1 |
| 今天 | 用 v2 读取 A | v2 | v1，读取时做了转换 |
| 今天 | 用 v1 创建 B | v1 | v2，写入时做了转换 |

`apiVersion` 描述访问时的表示；`resourceVersion` 是用于协调读写的版本标记；存储版本描述持久化编码。三者不是一串可相互比较的版本号。不要试图用一次 GET 或数值更大的 resourceVersion 证明存量都已转换。

```bash
kubectl get crd datasets.example.com -o json |
  jq '{versions:[.spec.versions[] | {name,served,storage}],stored:.status.storedVersions}'
kubectl api-resources --api-group=storagemigration.k8s.io
```

第一条示例若显示 `v2.storage=true`、`stored=["v1","v2"]`，说明配置已切换，历史存储版本仍在记录中。该列表不是逐条盘点，也不表示两个版本各有多少对象。第二条用于核实集群提供的迁移 API；版本、功能门控、控制器和权限还需分别确认。

实际演进应先验证新旧表示往返时字段是否保留，保留可用转换路径，再切新写入并迁移存量。若采用 StorageVersionMigration，核对目标资源、迁移条件和失败记录，再抽查对象业务语义、旧客户端调用与 CRD 历史版本记录。手动删掉 storedVersions 的旧名称不能迁移任何数据。迁移是批量写负载，还应观察 API 等待、etcd 写入和控制器重列举。

把上面的 Dataset 换成一份需要改字段名的数据库申请，继续读[CRD 版本转换与存储迁移](./08-CRD版本转换与存储迁移.md)。重点看旧程序回写、一次列表中混有两种版本、迁移成功但历史记录仍未更新三个例子。

[存储版本](https://kubernetes.io/docs/concepts/overview/working-with-objects/storage-version/) · [官方迁移任务](https://kubernetes.io/docs/tasks/manage-kubernetes-objects/storage-version-migration/)

### 2.2 一次 LIST 分三页，中间新建的对象在哪一页

如果要复原“某一时刻有几个 Deployment”，希望三页像同一张照片的三块，而不是连续拍三张。按 [ListMeta](https://kubernetes.io/docs/reference/kubernetes-api/definitions/list-meta-v1-meta/) 的语义，第一页返回集合版本和不透明的 `continue` 令牌。下面的字母只是示意，不是可复用的令牌。

```text
GET /apis/apps/v1/namespaces/demo/deployments?limit=2
  第 1 页  集合 RV=840   items=[a,b]   continue=T1
  此时有人创建 f，之后又删除 d
GET 同一端点，保留原查询条件并附加 continue=T1
  第 2 页  集合 RV=840   items=[c,d]   continue=T2
GET 同一端点，保留原查询条件并附加 continue=T2
  第 3 页  集合 RV=840   items=[e]     continue=""
```

在连续有效的快照里，第二页仍能读到 d，三页里都没有 f。接下来从集合版本 840 观察相同范围的变化，才会把 f 加进去、把 d 移除。不要自行计算、解析或拼接令牌内部字段；使用客户端对令牌进行 URL 编码。

- **何时读完？** 看 `metadata.continue` 是否为空。存在过滤时，某页可能比限制更短甚至没有匹配项。`remainingItemCount` 是可选估计，不能据此提前终止。
- **第二页返回 410 呢？** 如需一致快照，丢弃这轮暂存结果，按相同范围从头列举。即使服务端给了可从较新快照继续的令牌，拼出来的也未必是同一时刻的清单。
- **能靠调小每页上限消除压力吗？** 可减小单次响应，但会增加往返、令牌过期和请求排队的机会。先缩小命名空间和选择器，再度量完整同步的用时和字节数。

### 2.3 没有单独的 LIST，怎样知道初始对象收齐了

支持流式列表的服务端与客户端可以用一次 WATCH 交付现状和后续增量。下面是 [Deployment 观察接口](https://kubernetes.io/docs/reference/kubernetes-api/apps/deployment-v1/)的请求语义，手工阅读时留意问号后的四个开关：

```text
GET /apis/apps/v1/namespaces/demo/deployments?watch=true&sendInitialEvents=true&allowWatchBookmarks=true&resourceVersionMatch=NotOlderThan

ADDED      atlas-chat   对象 RV=831
ADDED      atlas-embed  对象 RV=829
BOOKMARK   集合进度 RV=840   annotations["k8s.io/initial-events-end"]="true"
MODIFIED   atlas-chat   对象 RV=845
```

`sendInitialEvents=true` 要配合 `resourceVersionMatch=NotOlderThan`。这里省略起始版本，要求以一致读取开始。前两个 ADDED 是为交付现状合成的，不是发布期间两个新建动作。带结束标记的 BOOKMARK 才划出这一轮初始化的边界；初始集合为空也不能靠“等了几秒没有事件”判断结束。

如果在结束标记前断流，暂存区里没出现的对象不能直接判为已删除。若已完成初始化，普通断流可从最后正确处理的位置请求续接；历史已过期才需要重新建立快照。具体客户端还可能根据版本、支持能力和错误回退到传统 LIST 加 WATCH，见[Reflector 的两条初始化路径](../extensions/development/05-client-go-informer源码分析.md)。

[API 语义说明](https://kubernetes.io/docs/reference/using-api/api-concepts/)区分了分块读取、观察与过期版本。观测时要同时检查首批事件量、完成初始化所需时间和重连次数，不能只看 LIST 的 QPS。

## 3. 同样是冲突，处理方式不同

- 普通更新携带旧版本，被并发写入抢先：重新读取最新对象，重算本次差异。盲目重放旧对象可能覆盖别人的变更。
- Server-Side Apply 想改另一个管理者拥有的字段：重新读取并不能解决归属。查看 `kubectl -n demo get deploy atlas-chat -o yaml --show-managed-fields`，定位 `manager`、`operation`、`subresource` 和具体路径。若自动伸缩器和发布模板都管理副本数，应协调谁持续负责该字段，不应习惯性强制接管。

**问题：** 期望和观察代次相等，为什么还返回旧版本？

**答案：** 检查更新副本数、新旧 ReplicaSet、可用端点和真实命中。前两列只能说明控制器看到了期望，不能证明网关已停止向旧实例发流量。

[API 读取与版本](https://kubernetes.io/docs/reference/using-api/api-concepts/) · [字段管理](https://kubernetes.io/docs/reference/using-api/server-side-apply/) · [Informer 源码](../extensions/development/05-client-go-informer源码分析.md)
