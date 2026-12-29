---
title: "Metrics、Access Log、Trace、Telemetry、Prometheus、Grafana 与 Kiali"
sidebar_label: "10. Istio 可观测性体系"
sidebar_position: 10
description: "把网格 RED 指标、访问日志和 Trace 与应用信号关联，并治理维度、采样和 Sidecar/Ambient 差异。"
tags: [Istio, Telemetry, Prometheus, Tracing, Kiali]
---

# Metrics、Access Log、Trace、Telemetry、Prometheus、Grafana 与 Kiali

网格遥测描述代理看到的连接和请求，不等于应用业务结果。正确做法是用 Istio RED 指标发现网络层异常，再用应用指标、Trace 和日志确认根因。

## 1. 信号路径

```text
Envoy/ztunnel/waypoint
├─ Metrics → Prometheus → Grafana/Alert
├─ Access Log → Collector/Loki
└─ Trace Span → OTel Collector → Tempo/Jaeger

Kiali ← Prometheus + Istio/Kubernetes配置 + Trace可选
```

Telemetry API 控制指标覆盖、访问日志 Provider 和 Trace Provider。配置作用域可在 Mesh、Namespace、Workload 叠加，变更前检查继承。

## 2. 指标

核心维度包括来源/目标工作负载、服务、响应码、协议和 Reporter。删除不需要的高基数维度，禁止请求 ID、完整 Path 参数和用户 ID。

Sidecar 常从源/目标两侧报告；Ambient ztunnel 与 Waypoint 的 Reporter 和 Span 结构不同，迁移后必须更新查询，避免双计数或漏数。

例如一次 A→B 的 HTTP 调用，两侧 Sidecar 都可能各记录一次请求。如果把 source/destination Reporter 不加区分地求和，会把 100 次调用算成 200 次。网关入口数、服务间调用数和重试 Attempt 数本来就是不同统计边界；一个外部请求扇出三个内部调用也不是计数错误。

先明确要衡量入口 SLO 还是 B 服务处理量，再固定 Reporter、来源/目标与错误口径。应用返回 HTTP 200 但正文表示业务失败时，代理 HTTP 成功率仍可正常，必须增加业务指标。分位数也不能跨实例直接平均，应按同口径 Histogram Bucket 合并后计算。

### 2.1 调用方报错而服务端成功率正常

以 checkout 到 price 的 HTTP 调用为例。先看源代理在过去五分钟记录的 5xx 比例。假设保留了 Istio 标准标签，来源工作负载名为 checkout，多个集群共用监控时还要限定集群。

```promql
100 *
sum(rate(istio_requests_total{
  reporter="source", source_workload_namespace="shop", source_workload="checkout",
  destination_service="price.catalog.svc.cluster.local", response_code=~"5.."
}[5m]))
/
sum(rate(istio_requests_total{
  reporter="source", source_workload_namespace="shop", source_workload="checkout",
  destination_service="price.catalog.svc.cluster.local"
}[5m]))
```

先按原序列算 `rate` 再求和，避免不同实例计数器重置相互掩盖。把两处 `reporter` 一起改成 `destination` 对照到达目标的请求，并分别查询分母。若时间窗内确实有流量，但没有任何 5xx 时间序列，分子可能为空；不要把采集故障或分母为零也填成成功。

假设无重试，100 次调用有 10 次在源端就因找不到健康实例失败，另外 90 次都成功。源端错误率是 10%，目标端在收到的 90 次中可以零错误。反过来，源端重试一次后成功，目标可能看见两次尝试。两端相减不能直接解释成丢包。若失败时缺少目标元数据，先按来源与响应标志放宽筛选，查看 `unknown` 和原始序列。见 [Istio 指标定义](https://istio.io/latest/docs/reference/config/metrics/)。

## 3. Access Log

记录时间、方法、规范化路由、响应码、Flags、上下游地址、Duration、Bytes、mTLS Principal、Trace ID。日志格式结构化并脱敏 Authorization/Cookie。全量成功日志成本高，可对低价值流量采样。

### 3.1 哪个代理最先返回错误

| 标记 | 这台 Envoy 观察到什么 | 下一份证据 |
| --- | --- | --- |
| `NR` | 没有匹配路由或连接过滤链 | 监听器、SNI、authority、路径 |
| `UH` | 选不到健康上游 | 被选中的 Cluster、端点与驱逐状态 |
| `UF` | 上游建连失败 | 网络、端口、握手失败详情 |
| `UO` | 上游资源溢出 | 并发、待处理请求、连接池或重试限制 |
| `UT` | 等待上游超时 | 路由预算、尝试次数和应用时间轴 |

记录 `RESPONSE_FLAGS` 的同时保留 `RESPONSE_CODE_DETAILS`、`UPSTREAM_CLUSTER` 和 `UPSTREAM_HOST`。标记是代理的局部观察，不是最终根因。对照[两跳的 503 日志](../04-production/15-跨命名空间请求逐跳排障.md)和 [Envoy 标记定义](https://www.envoyproxy.io/docs/envoy/v1.38.4/configuration/advanced/substitution_formatter)。

## 4. Trace

代理要接收到并传播 Trace Header 才能关联；应用仍应创建业务 Span。采样率在入口一致配置，避免每层独立决策。网格 Span 数、Sidecar/Ambient 差异和批量消息链路需在容量模型中体现。

应用收到上游请求再创建下游请求时，需要把入站上下文注入新请求；代理无法仅凭“时间相近、来自同一 Pod”可靠猜出父子关系。采样未选中的请求、错误的上下文传播和后端写入失败都可能使 Trace 缺失，应分别检查，不把没有 Trace 当作没有执行。

### 4.1 代理都上报了，为什么查询结果里有两条 Trace

假设入口调用 orders，orders 再调用 inventory。两跳代理都记录了 HTTP 200，orders 的入口 Span 属于 T1，调用 inventory 的出口 Span 却属于 T2。代理能看到入站和出站连接，却不知道同一进程中几十个并发请求各自触发了哪一次下游调用。

按[网格追踪的上下文传播要求](https://istio.io/latest/docs/tasks/observability/distributed-tracing/overview/)，在受信边界内检查应用的 HTTP 客户端、异步任务和消息投递是否传递了正确上下文。采用 W3C 时看 traceparent 等字段；使用 B3 时检查对应传播器。正常的同步父子调用可共用 Trace ID，但每段 Span ID 应不同。不要盲目转发所有入站请求头，尤其是凭证。

| 观察 | 对照证据 | 优先排查 |
|---|---|---|
| 两段都有记录但 Trace ID 不同 | 对照同一次业务请求的出入口日志 | 上下文丢失、传播格式或显式重建根 Span |
| 请求实际到达但查不到部分 Span | 同时间窗的采样策略、代理导出错误和 Collector 拒收计数 | 是没有采样，还是采集链路丢弃 |
| 同一业务操作出现三次下游调用 | 对照时间、重试策略与上游响应标志 | 确认是重试、并发扇出还是重复提交 |

**问题：** 能否把应用 T1 直接当作创建 Kubernetes 资源的控制面 Trace ID？

**答案：** 不能。跨越 API Server 要重新确认追踪信任边界。结合操作时间、资源、调用身份和审计记录缩小范围，再看[控制面请求时间轴](../../../../sre/observability/kubernetes/11-Kubernetes控制面核心指标与告警.md)。若不能唯一关联，应标为时间相关而非同一条请求。

## 5. Kiali 边界

Kiali 根据指标和配置展示拓扑与校验，不是数据平面真相源。没有流量或 Prometheus 数据时图为空；边存在只说明观测到流量，不证明业务依赖一定合理。

## 6. SLO 与告警

- Gateway/Service 请求成功率与 P99；
- Upstream Connect Failure、Reset、Timeout；
- mTLS/Authorization 拒绝率；
- xDS 配置同步与 Istiod Push；
- ztunnel/Waypoint/Sidecar 资源和重启；
- 证书剩余时间。

告警链接到具体 Workload 的 Proxy 配置、Trace 和日志，而不是只给一张集群总图。

参考：[Istio Observability](https://istio.io/latest/docs/tasks/observability/)、[Telemetry API](https://istio.io/latest/docs/reference/config/telemetry/)。
