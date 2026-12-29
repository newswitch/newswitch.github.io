---
title: "Kubernetes 控制面核心指标与告警"
sidebar_label: "11. 控制面核心指标与告警"
sidebar_position: 11
description: "结合 API 请求、调度队列、控制器工作队列与 etcd 共识/存储指标，解释控制面变慢、失败与告警设计。"
tags: [Kubernetes, API Server, Scheduler, etcd, Prometheus]
---

# Kubernetes 控制面核心指标与告警

控制面故障不一定立刻中断已有业务连接，但会影响发布、扩缩容、调度、故障替换和状态收敛。只监控 Pod 是否 Running，可能直到需要扩容或恢复时才发现控制面已经失去能力。

指标说明以 **Kubernetes v1.34、etcd v3.6** 为基线；etcd 的实际版本以集群部署为准。使用[分层与接入清单](./10-Kubernetes监控指标分层与接入清单.md)中的 job/cluster 标签约定。本文示例阈值用于学习，不是所有集群通用的 SLO。

## 1. 从一次创建请求看监控位置

```mermaid
---
config:
  fontFamily: 'system-ui, sans-serif'
  flowchart:
    rankSpacing: 28
    padding: 10
---
flowchart TB
    accTitle: 控制面状态收敛路径
    accDescr: API 请求持久化后，控制器创建期望对象，调度器绑定节点，再由 kubelet 执行；各阶段有不同等待与错误。
    A[API Server<br/>认证、准入、请求处理] --> B[etcd<br/>共识、持久化]
    B --> C[Controller<br/>期望状态与工作队列]
    C --> D[Scheduler<br/>排队、过滤、绑定]
    D --> E[kubelet 与工作负载<br/>启动、就绪、实际服务]
```

这是便于定位的简化闭环，不是所有请求都串行经过全部组件。一个查询请求不需要触发 scheduler；已有容器的执行也不会逐条请求 etcd。

## 2. API Server：请求结果、延迟与限流

### 2.1 核心指标清单

| 指标 | 类型/单位 | 标签与含义 |
| --- | --- | --- |
| `apiserver_request_total` | Counter，次 | `verb,resource,subresource,code` 等；区分 429、5xx 与调用者错误 |
| `apiserver_request_duration_seconds` | Histogram，秒 | `verb,resource,subresource` 等；没有 `code` 标签，不能直接按成功码过滤 |
| `apiserver_current_inflight_requests` | Gauge，请求数 | `request_kind`；每个 API Server 的在途线索 |
| `apiserver_flowcontrol_rejected_requests_total` | Counter，次 | APF 拒绝，按 `flow_schema,priority_level,reason` 下钻；v1.34 为 Beta |

请求类型应分组观察，不能把大 LIST、普通 GET 和 WATCH 的延迟混成一条无上下文 P99。精确标签与稳定性见[v1.34 指标参考](https://v1-34.docs.kubernetes.io/docs/reference/instrumentation/metrics/)。

### 2.2 指标卡：服务端 5xx 比例

```promql
(
  sum by (cluster) (rate(apiserver_request_total{job="kube-apiserver",code=~"5.."}[5m]))
  /
  sum by (cluster) (rate(apiserver_request_total{job="kube-apiserver"}[5m]))
)
and on (cluster)
(sum by (cluster) (rate(apiserver_request_total{job="kube-apiserver"}[5m])) > 1)
```

这是观察到的 API 请求 HTTP 5xx 占比，不包括没有到达 API Server 的 DNS/TLS/网络失败。独立客户端探测不可省。低流量门槛 1 次/秒是教学取值，小型关键集群还需用连续失败次数与探测告警兜底。

429 单独看：它可能是 APF/限流在保护系统，也可能让关键控制器无法收敛；不能与所有 4xx 一起忽略。401/403 常与凭据/RBAC 变更有关，404 也不必然是服务故障，需要按调用对象解释。

### 2.3 指标卡：非长连接请求 P99

```promql
histogram_quantile(0.99,
  sum by (cluster, verb, le) (
    rate(apiserver_request_duration_seconds_bucket{job="kube-apiserver",verb!~"WATCH|WATCHLIST|CONNECT"}[5m])
  )
)
```

输出秒。按 verb 分组后仍需对热点 resource/subresource 下钻。该值不是“客户端 kubectl 命令总耗时”，后者可能含发现、连接、重试和多个 API 调用。直方图长尾受 bucket 边界限制，先核对实际 bucket 再选择阈值。

### 2.4 同样都是 429，如何证明压力在哪个级别

先按实例和请求动作定位，再看 APF（API 优先级与公平性）。下面各段是独立查询，假设已限定一个集群，采集时使用 `job="kube-apiserver"` 并保留实例标签。以目标集群实际暴露的[指标和标签](https://kubernetes.io/docs/reference/instrumentation/metrics/)为准；没有序列时先核对采集白名单、聚合与版本。

```promql
sum by (instance, verb, resource, subresource) (
  rate(apiserver_request_total{job="kube-apiserver",code="429"}[5m])
)
```

```promql
sum by (instance, priority_level, flow_schema, reason) (
  rate(apiserver_flowcontrol_rejected_requests_total{job="kube-apiserver"}[5m])
)
```

前一组的单位是每秒返回 429 的请求数，后一组是每秒被 APF 拒绝的请求数。它们没有共同的单请求标识。不能把某个 `flow_schema` 的数直接分配给最高频资源，也不能用这两条曲线相减计算入口网关拒绝量；被入口直接挡掉的请求根本没有到 API Server。

```promql
sum by (instance, priority_level) (
  apiserver_flowcontrol_current_executing_seats{job="kube-apiserver"}
)
```

```promql
sum by (instance, priority_level) (
  apiserver_flowcontrol_current_inqueue_requests{job="kube-apiserver"}
)
```

这两项是采样时的**席位数**和**等待请求数**，不对它们做 `rate`。并排看 `apiserver_flowcontrol_current_executing_requests`（执行请求数）、`apiserver_flowcontrol_nominal_limit_seats`（名义席位）和 `rate(apiserver_flowcontrol_dispatched_requests_total[5m])`（每秒派发数）。借用会改变实际可用量，名义上限不是硬阈值。几十毫秒的突发还可能落在两次采样之间。

| 同一优先级的示例快照 | 执行请求 | 执行席位 | 等待请求 | 近 5 分钟 APF 拒绝速率 |
| --- | ---: | ---: | ---: | ---: |
| 实例 A | 18 | 54 | 64 | 8 次/秒 |
| 实例 B | 20 | 20 | 0 | 0 次/秒 |

A 的执行请求更少，席位却更多。下一步按 A 的 `flow_schema` 分组，结合[响应头对应的规则](../../../cloud-native/kubernetes/architecture/06-APF请求排队与并发隔离.md)和[调用方审计](../../../cloud-native/kubernetes/security/cluster/14-API审计与请求追溯.md)检查是否有更重的 LIST。这个快照支持“负载不均”，尚不能证明是哪个控制器。若排队不高、执行时间上涨，转查第 6.1 节的请求追踪。

## 3. 调度：排队与单次尝试不同

| 指标 | 类型/单位 | 解释 |
| --- | --- | --- |
| `scheduler_pending_pods` | Gauge，Pod 数；`queue` | active、backoff、unschedulable、gated 分开看 |
| `scheduler_schedule_attempts_total` | Counter，次；`result,profile` | success、unschedulable、error，不是唯一 Pod 数 |
| `scheduler_scheduling_attempt_duration_seconds` | Histogram，秒；`result,profile` | 一次调度尝试耗时，不含此前所有排队与反复重试时间 |

```promql
sum by (cluster, queue) (
  scheduler_pending_pods{job="kube-scheduler"}
)
```

该查询要求每个调度队列只有一个有效贡献者；HA leader/standby、多个 scheduler profile 和自定义调度器应先确认范围与去重方式。不能把 standby 的旧值与 leader 相加当精确总数。

`unschedulable` 高先查 FailedScheduling 事件：资源、亲和性、污点、拓扑、PVC 绑定或资源声明。`error` 高更偏向调度内部/API/插件故障；`gated` 可能是有意等待 scheduling gates。扩机器不一定解决上述所有问题。

即使单次调度 P99 很低，Pod 也可能反复失败并长时间 Pending；必须同时看对象 Pending 持续时间和事件。反过来，Pending 已绑定节点但在拉镜像，也不是 scheduler 队列问题。

## 4. Controller：工作队列是否能收敛

以下 `workqueue_*` 在 v1.34 参考中为 **Alpha**，升级需检查是否仍暴露及标签变化。主要标签 `name` 区分队列，目标 job/instance 区分组件。

| 指标 | 类型/单位 | 诊断问题 |
| --- | --- | --- |
| `workqueue_depth` | Gauge，项 | 尚未处理的队列深度 |
| `workqueue_adds_total` | Counter，项 | 入队速率 |
| `workqueue_retries_total` | Counter，次 | 重试增长 |
| `workqueue_queue_duration_seconds` | Histogram，秒 | 被取出处理前的队列等待 |
| `workqueue_work_duration_seconds` | Histogram，秒 | 单项处理时间 |
| `workqueue_longest_running_processor_seconds` | Gauge，秒 | 最长仍在处理的任务 |

```promql
histogram_quantile(0.99,
  sum by (cluster, instance, name, le) (
    rate(workqueue_queue_duration_seconds_bucket{job="kube-controller-manager"}[5m])
  )
)
```

保留 instance 是为了看某个控制器进程是否异常。P99 只包含已经结束等待的观测；完全卡住、没有新观测时，图可能很“平静”，因此还需 depth、最长运行时间与对象 observed generation。

重试增长不等于数据损坏：乐观并发冲突、依赖未就绪也可能触发重试。先看日志中的具体错误和事件，再决定是否调大并发。API 限流或 etcd 慢时盲目增加 worker，反而可能进一步放大压力。

## 5. etcd：共识、持久化与配额

### 5.1 核心指标

| 指标 | 类型/单位 | 用途 |
| --- | --- | --- |
| `etcd_server_has_leader` | Gauge，0/1 | 该成员是否知道 leader，不是本成员是否就是 leader |
| `etcd_server_leader_changes_seen_total` | Counter，次 | leader 变化与抖动线索 |
| `etcd_server_proposals_pending` | Gauge，项 | 等待提交的提案 |
| `etcd_server_proposals_failed_total` | Counter，次 | 提案失败，与选举/失去 quorum 等关联 |
| `etcd_disk_wal_fsync_duration_seconds` | Histogram，秒 | WAL 持久化耗时 |
| `etcd_disk_backend_commit_duration_seconds` | Histogram，秒 | backend commit 耗时 |
| `etcd_mvcc_db_total_size_in_bytes` | Gauge，字节 | 数据库已分配大小 |
| `etcd_server_quota_backend_bytes` | Gauge，字节 | backend 配额；与磁盘可用字节分别监控 |

成员和磁盘指标的语义见[etcd v3.6 指标说明](https://etcd.io/docs/v3.6/metrics/)，容量操作边界见[维护手册](https://etcd.io/docs/v3.6/op-guide/maintenance/)。高配额使用率不能通过删除宿主机文件处理；compact、defrag、备份与恢复是不同操作。

### 5.2 指标卡：按成员看 fsync P99

```promql
histogram_quantile(0.99,
  sum by (cluster, instance, le) (
    rate(etcd_disk_wal_fsync_duration_seconds_bucket{job="etcd"}[5m])
  )
)
```

输出秒，不要再按 1000 倍错误比较。先保留成员维度，避免集群聚合稀释一台慢盘；再看 backend commit、peer RTT、CPU 调度、主机 I/O 和 API 延迟的时间关联。

单个成员 `has_leader == 1` 不能证明整个集群能完成写入，少数派成员或丢失抓取还会造成观测偏差。集群应按已配置成员、quorum 和客户端读写探测判断，不用 `sum(has_leader) >= 1` 宣称健康。

## 6. 可执行告警示例与响应

```yaml
groups:
  - name: kubernetes-control-plane-example
    rules:
      - alert: EtcdMemberHasNoLeader
        expr: etcd_server_has_leader{job="etcd"} == 0
        for: 1m
        labels:
          severity: critical
        annotations:
          summary: "etcd 成员持续无法确认 leader"
          action: "检查成员与 quorum、peer 网络、证书、时钟和磁盘；同时验证 API 写入能力"
```

这是成员级症状，需按集群分组，配合抓取覆盖与 API 探测；1 分钟窗口应结合选举配置、SLO 和演练调整。禁止仅凭这条告警自动重建成员或恢复旧快照。

| 症状组合 | 第一条排查路径 |
| --- | --- |
| API 5xx/延迟升，etcd fsync/commit 同步升 | 检查 etcd 成员磁盘、主机竞争、写入量和后端配额 |
| API 429 升，控制队列/重试升 | 查 APF、异常客户端和请求放大，再查服务端容量 |
| Pending 升，调度 unschedulable 升 | 查事件、request、亲和性、拓扑和存储绑定 |
| 队列升、处理时间长，API/etcd 正常 | 查对应控制器日志、外部依赖与 reconcile 逻辑 |
| 所有内部指标消失但业务仍运行 | 先查采集网络/证书与控制面可达性，不能把无数据当恢复 |

### 6.1 写请求用了 900 毫秒，能把它算在 etcd 头上吗

先用请求动词、资源类型、范围和时间窗限定指标，再看[系统组件追踪](https://kubernetes.io/docs/concepts/cluster-administration/system-traces/)。API Server 可以为入站 HTTP 和出站 Webhook、etcd 等调用生成 Span。它向下游传播 W3C 上下文，但不直接采用不受信任的入站追踪上下文。因此客户端 Trace ID、API 审计的 auditID 和服务端 Trace ID 不是同一字段。

假设同一条已采样写请求的时间轴如下，所有时间都相对于请求开始，子区间为示意：

```text
API 请求                  0 ───────────────────────────── 900 ms
Webhook A                        180 ───────────── 680
Webhook B                         200 ────── 500
存储调用                                               730 ─ 770
```

两个 Webhook 的区间重叠，覆盖的墙钟时间只有 500 ms，不能把 500 与 300 直接相加。这一次记录中存储调用只占 40 ms。未解释的时间仍可能包含排队、认证鉴权、对象处理、序列化或未插桩的工作。用同一时窗的 APF 等待、Webhook 延迟及存储指标验证是否有普遍趋势，不要将不同请求的 P99 相减。

**问题：** 采集器没有收到慢请求的 Span，能判断请求没进控制面吗？

**答案：** 不能。核实命中的 API 副本、追踪配置、采样、导出失败和收集器丢弃。假设根采样率为每百万 1000 次，1000 次请求平均才采到一次，并不保证包含最慢的一次。用审计阶段时间和入口日志补证；避免把请求 ID 当成 Prometheus 常驻标签。

### 6.2 把二十秒拆开，而不是相加四个 P99

一次发布的教学时间线如下。假设主机已校时、请求与对象身份已核对，审计策略记录所需阶段。每条证据只能解释自己覆盖的区间。

```text
10:00:00  client     waiting for client-side throttling
10:00:02  apiserver  RequestReceived    PATCH deploy/cart
10:00:05  apiserver  ResponseComplete   200
10:00:11  controller create replicasets/cart-b
10:00:12  scheduler  pod cart-b-x bound
10:00:13  kubelet    Pulling
10:00:19  kubelet    Pulled
10:00:20  kubelet    Started
```

前 2 秒先核对客户端令牌桶和连接耗时，集群看不到还没发出的请求。API 内的 3 秒包含多段；按匹配的流模式与优先级看 [APF](../../../cloud-native/kubernetes/architecture/06-APF请求排队与并发隔离.md) 等待分布，再看准入与存储。05 到 11 秒比较同一控制器的 `workqueue_depth`、`workqueue_queue_duration_seconds` 和重试计数；也要排除副本预算暂不允许创建。最后 6 秒明显落在拉取窗口，用 [节点指标](./12-Kubernetes节点工作负载与存储指标.md)、运行时日志和缓存命中交叉验证，不能据此说启动命令执行了 6 秒。

在 Prometheus 上选含事件的窗口，先数样本再读分位值：

```promql
sum by (priority_level) (increase(apiserver_flowcontrol_request_wait_duration_seconds_count[5m]))
```

没有时间序列要核对目标、采集权限、版本和标签；有序列但计数没增长也只说明这组样本没有新观察。桶按多请求聚合，不能证明这一次请求恰好排队 3 秒。回到 [日志追踪](./13-从入口请求到容器实例与推理任务的日志追踪.md)，用请求 ID、对象 UID 和容器 ID 逐段关联；Started 仍非 Ready。

## 7. 验收题

**问：API 5xx 为零，可以证明 Kubernetes API 可用吗？** 不可以；请求可能根本没到 API Server，必须有客户端视角探测。

**问：scheduler 单次调度耗时很低，为什么 Pod 等了半小时？** 单次尝试快不代表成功，可能反复 unschedulable/backoff 或处于 gated；先看对象与事件。

**问：etcd 文件系统余量很多，为什么仍然拒绝写？** backend 配额是独立限制；应检查数据库大小、配额与 NOSPACE 告警，而非仅看主机可用字节。
