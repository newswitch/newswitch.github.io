---
title: "CRD 版本转换与存储迁移：能读到 v2，为什么还不能下线 v1"
sidebar_label: "08. CRD 版本转换与存储迁移"
sidebar_position: 8
description: "用 Database 字段改名追踪读、写、List 和 Watch，说明转换服务、历史对象重写、旧客户端回写以及升级回退的边界。"
tags: [Kubernetes, CRD, API, Webhook, 存储迁移]
---

# CRD 版本转换与存储迁移：能读到 v2，为什么还不能下线 v1

早上给数据库平台加了 v2，下午用 v2 能查到昨天创建的所有实例。团队准备撤掉旧控制器和转换服务。此时先问两个问题：**明天某个旧客户端会不会再写一次 v1？如果转换服务现在停了，那些 v2 查询还能成功吗？**

继续使用[自定义资源定义](../extensions/01-api-operators/04-CRD.md)里的 `data/user-db`。这里讨论的是 Kubernetes 如何表示和保存一份数据库申请，不涉及数据库引擎升级，也不会搬运数据库里的用户数据。所有地址、名称、结果和时间线都是教学示例。

## 1. 四个版本分别由谁决定

| 问题 | 看哪里 | 本例 |
|---|---|---|
| 客户端这次要哪种表示 | 请求 URL 和对象的 `apiVersion` | `/apis/example.com/v1/...` |
| 集群允许访问哪些版本 | CRD 的 `spec.versions[].served` | v1 和 v2 可以同时为真 |
| 新的持久化写入用哪个版本 | `spec.versions[].storage` | 必须恰好选一个 |
| 哪些版本曾被用作存储、目前仍需考虑 | CRD 的 `status.storedVersions` | 可能同时看到 v1、v2，不是对象数量统计 |

另外，`metadata.resourceVersion` 是用于并发控制、列举和监听的标记；`metadata.generation` 用来跟踪期望的变化。都不是数据格式版本。详见[API 对象版本与 List-Watch](./05-API对象版本与ListWatch.md)。

### 1.1 为什么 kubectl 已经显示 v2，新建对象还可能按 v1 保存

`kubectl get databases.example.com` 没有显式选择版本，通常使用发现信息中的首选版本。在都对外服务时，符合 Kubernetes 命名规则的稳定版 v2 优先于 v1；它们的排序和存储标记是两个机制。把新版本放在 YAML 最后一行也不能阻止客户端选中它。

```bash
kubectl get --raw /apis/example.com | jq '{preferredVersion,versions}'
kubectl get crd databases.example.com -o json |
  jq '{versions:[.spec.versions[] | {name,served,storage}],
       history:.status.storedVersions,conversion:.spec.conversion.strategy}'
```

如果第一条选 v2，而第二条仍是 v1 存储，这正是一个允许通过 v2 访问、尚未改变落盘格式的阶段。增加一种新表示可能立刻影响使用发现信息的脚本，所以必须提前检查读取字段的程序。

## 2. 字段改名，究竟是谁在翻译

假定两版除了引擎版本字段改名外，其他字段的结构和语义相同。显式请求两个入口，避免默认版本改变样本。

```bash
kubectl get --raw /apis/example.com/v1/namespaces/data/databases/user-db |
  jq '{apiVersion,uid:.metadata.uid,spec}'
kubectl get --raw /apis/example.com/v2/namespaces/data/databases/user-db |
  jq '{apiVersion,uid:.metadata.uid,spec}'
```

```text
v1   uid=db-7   engine=mysql   version="8.0"         replicas=3
v2   uid=db-7   engine=mysql   engineVersion="8.0"   replicas=3
```

这是同一个对象的两个表示，不是要维护两份数据库。比较结果时还要排除两次读取之间发生的并发修改。

- `strategy: None` 主要改变 API 版本标识，未知字段还可能被裁剪。适用于表示兼容的场景，不会把 `version` 自动映射为 `engineVersion`。
- `strategy: Webhook` 把转换委托给服务。新旧版本各自要定义结构化 Schema，转换程序还要维护默认值、可空语义、状态字段和业务约束。不要直接在上篇清单里复制一份 v1，并只改版本名。

以下只是 CRD 的 `spec.conversion` 片段，省略真实服务、证书信任配置以及两版 Schema。这里的 `v1` 是**转换调用协议**版本，与数据库 API 用 v1 还是 v2 是两回事。

```yaml
conversion:
  strategy: Webhook
  webhook:
    conversionReviewVersions: ["v1"]
    clientConfig:
      service:
        namespace: db-system
        name: db-converter
        path: /convert
        port: 443
```

### 2.1 一次 List 为什么可能让整页失败

```mermaid
sequenceDiagram
    participant C as v2 客户端
    participant A as API Server
    participant D as 对象读取层
    participant W as 转换服务
    C->>A: List databases
    A->>D: 读取本页对象
    D-->>A: A 和 B 是 v1，C 是 v2
    A->>W: ConversionReview，目标 v2，对象 A 和 B
    W-->>A: 按原顺序返回转换后的 A 和 B
    A-->>C: 返回 v2 列表
```

这是一次可能的批处理，不承诺调用次数或一定访问 etcd。API Server 可以把多个待转换对象放在一次请求中。转换器须回传相同的请求 UID，按输入顺序逐个返回目标版本的对象，保持对象的 kind、名称、命名空间和 UID。**请求 UID 标识这次调用，不能拿它替换对象 UID。**

若 B 的历史值无法转换，整次列表请求可能报错，即使单独读 C 一直正常。控制器启动时往往要先完成列表同步，因此故障也会表现为“控制器进程活着，却迟迟不开始工作”。同样，监听 v2 时遇到旧表示的变更，或旧客户端向新存储写入时，都可能需要转换。

### 2.2 读得出来，写回去就一定安全吗

假设 v2 又新增 `spec.backupWindow`，而 v1 无法表达它。旧控制器读 v1 后只改了副本数，再用整对象 PUT 写回。若转换时丢弃了窗口字段，v2 用户配置的备份时间就可能消失。`resourceVersion` 可以防止覆盖更新后的对象，却不能阻止一个版本正确、语义有损的请求。

在隔离样本中至少比较下面三组结果：

| 样本 | 经过的路径 | 不可丢失的内容 |
|---|---|---|
| 老对象未显式指定副本数 | v1 → v2 → v1 | 有效副本数、默认值语义和引擎版本 |
| 新对象带备份时间 | v2 → 旧客户端修改副本数 → v2 | 只有副本数发生预期变化，备份时间仍在 |
| 控制器只上报状态 | 旧版 `/status` → v2 读取 | 期望配置不应被重置，状态含义仍一致 |

如果旧表示装不下新信息，应先设计可逆的兼容字段及保留规则，或在开启新功能前升级并约束旧写入者。换成 PATCH 也要验证实际转换路径，不保证天然无损。让转换程序依赖一次即时数据库查询会使普通读请求也受外部故障牵连，尽量保持转换独立、确定且无副作用。

## 3. 切换存储标记时，已有对象去了哪里

假定从这一刻起各 API Server 都已看到同一份 CRD，新写入没有并发变更。表中最后一列是由操作顺序推导的结果，不是用 `kubectl get` 读取的底层信息。

| 时刻 | 操作 | 客户端看到 | 持久化表示 |
|---|---|---|---|
| 09:00 | 只有 v1 时创建 A | v1 | A=v1 |
| 10:00 | 提供 v2，仍以 v1 存储，读取 A | v2 | A=v1 |
| 11:00 | 切换为 v2 存储，再次读取 A | v2 | A=v1 |
| 11:10 | 旧客户端经 v1 创建 B | v1 | A=v1，B=v2 |
| 11:20 | A 的副本数真正改变并成功写入 | 请求的版本 | A=v2，B=v2 |

普通读取不会重写 A。若还有一万份很少更新的申请，靠业务自然写入无法给出确定的完成时间。这正是[存储版本迁移](https://kubernetes.io/docs/concepts/overview/working-with-objects/storage-version/)要解决的问题。

### 3.1 为什么不能只把旧版本设成不再提供

`served: false` 关闭的是客户端访问入口。它不会搬运旧对象，旧客户端仍在使用该入口时会失败；即使没有旧客户端，新版本读请求也可能还需要把历史对象转换出来。反过来，已经完成重写但仍提供 v1 时，旧客户端读写又可能依赖反向转换。

保留定义、对外服务和保留转换能力是三个决定。停止服务前先查审计记录和清单；移除版本定义前还必须完成存量迁移并核对 `storedVersions`。停止转换服务之前还要确认其余版本以及共用该服务的其他 CRD 都不再需要它。

## 4. 如何确认存量重写完成

### 4.1 先查能力，再读迁移对象

按[上游正式版说明](https://kubernetes.io/blog/2026/08/31/kubernetes-v1-37-storage-version-migration-ga/)，内置 Storage Version Migration 自 Kubernetes 1.37 起进入 GA，提供 `storagemigration.k8s.io/v1`。不要把新版清单直接套给旧集群。不同发行版、托管环境和账号暴露的能力还要实际核对。

```bash
kubectl version
kubectl api-resources --api-group=storagemigration.k8s.io
kubectl get --raw /apis/storagemigration.k8s.io/v1 | jq '.resources[].name'
kubectl auth can-i get storageversionmigrations.storagemigration.k8s.io
```

404、403、API 可发现但任务没有进展，分别要检查版本或路径、授权、控制器与任务状态。只看到 API 名字不证明任务已经执行。

下面只用于解释[迁移对象](https://kubernetes.io/docs/tasks/manage-kubernetes-objects/storage-version-migration/)。这是可能影响整个资源类型的批量写操作，不应为了查一条数据而提交。前提是目标存储版本已切换并稳定，转换正确、备份可恢复，且变更窗口允许额外的 API 与存储负载。

```yaml
apiVersion: storagemigration.k8s.io/v1
kind: StorageVersionMigration
metadata:
  name: databases-after-v2
spec:
  resource:
    group: example.com
    resource: databases
```

关键不是任务名里的 `v2`，而是**当前 CRD 决定写入版本**。这里按资源组和复数资源名选择目标，不是只处理命名空间 `data` 中的 `user-db`。迁移期间要避免另一个发布任务再次改变定义，观察请求排队、写延迟、转换错误和控制器积压。

### 4.2 Succeeded 为真，还要看什么

假设平台已执行迁移，按任务名只读检查：

```bash
kubectl get storageversionmigrations.storagemigration.k8s.io databases-after-v2 -o json |
  jq '{target:.spec.resource,started:.metadata.creationTimestamp,conditions:.status.conditions}'
kubectl get crd databases.example.com -o json |
  jq '{uid:.metadata.uid,storage:[.spec.versions[] | select(.storage) | .name],
       recorded:.status.storedVersions}'
```

```text
示意：任务目标 example.com/databases，Succeeded=True
情况甲：storage=["v2"]，recorded=["v2"]
情况乙：storage=["v2"]，recorded=["v1","v2"]
```

- **甲**符合新版内置迁移成功后的预期。再核对任务时间、目标和定义身份，确认不是过去某次迁移的结果。抽查新旧样本的字段、状态与业务行为。
- **乙**不能直接移除 v1。先确认用的是否是相应版本的内置迁移器、任务是否对应本次切换，再查执行期间 CRD 有没有被更新。上游特别指出，这种并发更新可能让任务成功而历史记录没有收敛；稳定定义后应重新评估并按流程重试。
- **没有内置迁移器时**，人工工具要完整分页列举、逐个安全重写、处理冲突与限速、记录失败并复核遗漏。完成后才按对应版本流程维护历史记录。先修改 `storedVersions` 只会抹去线索，不会改写任何实例。

## 5. 旧控制器回退后，如何判断是哪一层失败

| 假设观察到的现象 | 先查什么 | 为什么 |
|---|---|---|
| 旧版本路径返回 404 | 区分版本发现路径、资源集合与单对象，检查 `served`、命名空间、名称 | 单个对象不存在不等于整个版本下线 |
| 某些 GET 或 List 报转换失败 | 确认请求版本、转换器地址、证书、可用端点和旧值处理 | 只读也可能需要转换，不能只找写入准入规则 |
| 服务端试算反馈未知字段 | 对照在线目标版本 Schema、真实字段路径和字段校验模式 | 试算失败还没到调谐阶段 |
| 对象能保存但新字段没有效果 | 检查保存结果、控制器观察代次、所用客户端版本和日志 | 旧程序可能完全不理解新语义 |
| 新建对象都正常，旧对象偶发错误 | 对照创建年代、缺省字段及迁移记录 | 新对象不能代表历史数据 |

**自检：** 新控制器出现缺陷，能否直接回滚到只认识 v1 的镜像？

**答案：** 先检查 v1 是否仍提供、转换服务是否会跟着回滚、旧程序能否无损处理新数据。尤其要查旧程序的整对象更新和删除清理逻辑。如果旧程序可能抹掉新字段，应阻止不兼容的写入，保留可用的转换路径，选择兼容修复或经过验证的数据恢复方案。[Helm 的发布历史](../commands/07-helm命令详解.md)不是这份 CR 的历史快照。

## 6. 延伸阅读

- [多版本声明、转换协议与旧版本退出](https://kubernetes.io/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definition-versioning/)
- [生产升级前检查：定位哪个客户端仍在访问旧 API](../operations/cluster/07-Kubernetes生产集群升级前检查与故障回退.md)
- [控制器如何报告进度与处理删除](../extensions/01-api-operators/05-控制器与Operator模式.md)
