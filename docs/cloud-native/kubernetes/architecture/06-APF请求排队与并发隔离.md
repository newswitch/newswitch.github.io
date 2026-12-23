---
title: "kubectl 很慢，API Server 在等什么"
sidebar_label: "06. APF 请求排队与并发隔离"
sidebar_position: 6
description: "沿 FlowSchema、PriorityLevelConfiguration 与并发席位解析列表风暴、排队、拒绝和观察指标。"
tags: [Kubernetes, APF, API Server, 可观测性]
---

# kubectl 很慢，API Server 在等什么

某控制器重新上线后频繁列举全量 Pod，随后用户报告 `kubectl get` 变慢。etcd 请求耗时没有明显变化。需要把一次请求拆开：客户端本地限速、网络与入口、服务端排队、真正执行及返回。排队发生在进入存储之前，慢查询图自然可能看不出来。

## 1. 请求先被分到哪一组

API Priority and Fairness（APF）在 API Server 内管理并发。它与调度器决定哪个 Pod 优先运行无关。

1. **FlowSchema** 按调用身份、动作和资源范围匹配。多个规则匹配时依据 `matchingPrecedence` 等规则选择，数值较小的先匹配。
2. 选中的规则引用 **PriorityLevelConfiguration**。受限级别有并发预算，超额处理可以排队或拒绝。`nominalConcurrencyShares` 表示相对份额，不是固定每秒请求数；实际可用量还受借用、出借等设置影响。
3. 流的区分方式可以基于用户或命名空间。排队模式下系统为流选择有限的候选队列，减少单个高流量调用者挤占所有队列的概率。多个控制器共用身份时，按用户区分未必能分开它们。

```text
假设某级别当前有 12 个并发席位
一批大 LIST 估算各占 3 席，4 个同时执行便占满
若第 5 个到达：依据策略和队列状态等待或被拒绝
```

这是并发示意，不是固定的 LIST 权重。响应规模会影响席位估算，占用时间也重要。即使每秒请求次数相同，列出三个对象和列出三万个对象的压力也可能截然不同。

## 2. 用证据区分等待与执行

```bash
kubectl get flowschemas -o custom-columns='NAME:.metadata.name,ORDER:.spec.matchingPrecedence,LEVEL:.spec.priorityLevelConfiguration.name'
kubectl get prioritylevelconfigurations
```

读配置只能说明可能被分到哪里。已采集 API Server 指标时，按实例和优先级看同一时间窗，先确认该版本暴露的指标与标签：

```promql
histogram_quantile(0.99,
  sum by (instance, priority_level, le) (
    rate(apiserver_flowcontrol_request_wait_duration_seconds_bucket[5m])
  )
)
```

再看 `apiserver_flowcontrol_current_inqueue_requests` 和 `apiserver_flowcontrol_rejected_requests_total` 的增量。排队指标持续升高而拒绝很少，可能是队列吸收了突发；看不到 429 不代表没有等待。反过来，客户端提示本地限速、请求还未发出时，调大服务端并发不会解决它。网关或其他限流也可能返回 429。

## 3. 先减少重复工作

重复全量 LIST 可以结合选择器、[List-Watch 和缓存](./05-API对象版本与ListWatch.md)减少；重连风暴要看退避和启动并发。不要把所有控制器都提高到豁免级别，那会失去原本要保留的隔离。

**问题：** 排队 P99 为 2 秒、请求 P99 为 3 秒，实际执行 P99 就是 1 秒吗？

**答案：** 不能相减。两个分位数通常对应不同的请求，还要核对各指标计时范围。要还原一次请求，使用同一身份、请求标识和时间段的审计或跟踪记录。

[APF 机制与指标](https://kubernetes.io/docs/concepts/cluster-administration/flow-control/) · [官方调试指南](https://kubernetes.io/docs/reference/debug-cluster/flow-control/)
