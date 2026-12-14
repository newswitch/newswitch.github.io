---
title: "Prometheus 指标窗口与异步业务告警"
sidebar_label: "05. Prometheus 指标窗口与业务告警"
sidebar_position: 5
description: "从版本化业务账本导出同批次Gauge，区分实时Counter与历史口径，构建未知、陈旧和多窗口预算告警。"
tags: [SLI, Prometheus, PromQL, 告警, 错误预算]
---

# Prometheus 指标窗口与异步业务告警

## 1. Counter 不能修正历史事实

Counter 适合记录当前发生的事件。把旧账回放再加进当前 Counter，会让昨天的故障变成今天的流量；通过减 Counter 修正历史又违反其单调语义。

可以维护“首次判定发生数”Counter，用于观察处理速率，但它代表判定发生时间，不天然等于业务到期窗口。历史账本和修订报告保留业务事实，不由抓取端代替。

本篇使用物化器生成的窗口 Gauge：它导出某一明确成熟窗口的 good/bad/unknown 数量，可以随窗口滑动或历史修订改变。Gauge 不使用 `rate()`；Counter 的 `rate()` 则应先按单条序列计算，再聚合。[Prometheus 查询函数](https://prometheus.io/docs/prometheus/latest/querying/functions/)。

## 2. 有限指标契约

```text
biz_slo_matured_operations{flow,region,definition_version,window,outcome}
biz_slo_snapshot_generated_timestamp_seconds{flow,region,definition_version}
```

`window` 只允许有限集合，如 5m/30m/1h/6h；`outcome` 为 good/bad/unknown，三类应显式初始化为 0。指标由自建物化/导出服务提供，不是 Prometheus 内置业务能力。

所有窗口按同一快照生成时刻 T，以各自 `[T-L-W,T-L)` 截止批次计算。生成时间必须在新一代计算完整发布时更新，不能每次 scrape 都更新，否则计算已停止也会显示新鲜。

操作 ID、事件 ID、账户和 Trace ID 保留在受控明细，不作为指标标签。窗口人口及测量修订也保留在报告元数据，不为每次重算产生一套高基数标签。

## 3. 一致快照与导出副本

以下规则假设每个 flow/region/定义只有一套权威导出，或真正不重叠的分片。两个高可用副本导出同一批全部数据，直接 sum 会重复计数；选最大值也不能把不同代的 good、bad、unknown 自动拼成一致快照。

应在导出或查询入口解决副本选择、分片权威和代次一致。先核对本地/远端指标去重机制，再应用下列聚合；不要把基础设施副本数量误当业务量。

## 4. 记录规则与告警

这是一份完整的教学规则文件，目标 99.9%、等待 L=30 秒；14.4 倍、最少 1000 个样本和 120 秒陈旧阈值用于演示，不是通用生产默认。

```yaml
groups:
  - name: async-business-sli
    interval: 30s
    rules:
      - record: biz:slo_total
        expr: sum by (flow, region, definition_version, window) (biz_slo_matured_operations)
      - record: biz:slo_good_ratio
        expr: |
          sum by (flow, region, definition_version, window) (
            biz_slo_matured_operations{outcome="good"}
          ) / biz:slo_total
      - record: biz:slo_bad_ratio
        expr: |
          sum by (flow, region, definition_version, window) (
            biz_slo_matured_operations{outcome="bad"}
          ) / biz:slo_total
      - record: biz:slo_unknown_ratio
        expr: |
          sum by (flow, region, definition_version, window) (
            biz_slo_matured_operations{outcome="unknown"}
          ) / biz:slo_total
      - alert: AsyncBusinessKnownBadFastBurn
        expr: |
          (biz:slo_bad_ratio{window="1h"} > 14.4 * 0.001)
          and on (flow, region, definition_version)
          (biz:slo_bad_ratio{window="5m"} > 14.4 * 0.001)
          and on (flow, region, definition_version)
          (biz:slo_total{window="1h"} >= 1000)
          and on (flow, region, definition_version)
          (time() - biz_slo_snapshot_generated_timestamp_seconds <= 120)
        for: 2m
        labels:
          severity: page
      - alert: AsyncBusinessEvidenceUnknown
        expr: biz:slo_unknown_ratio{window="5m"} > 0.01
        for: 5m
        labels:
          severity: warning
      - alert: AsyncBusinessSnapshotStale
        expr: time() - biz_slo_snapshot_generated_timestamp_seconds > 120
        for: 2m
        labels:
          severity: warning
      - alert: AsyncBusinessSnapshotMissing
        expr: absent(biz_slo_snapshot_generated_timestamp_seconds{flow="order",region="cn-a",definition_version="v1"})
        for: 2m
        labels:
          severity: warning
```

最终 good 下界是 good ratio，上界为 good ratio 加 unknown ratio。规则中的 known bad 只统计已确认违约，未知另行告警；不能因 known bad 很低就报告达标。

新鲜度公式假定生成端与查询端时钟可比较。未来时间戳、某个 outcome 序列缺失、分片重复及快照计数不守恒还需单独检查；一个时间差门禁不证明整个测量链完整。尤其不能让时间戳持续更新、三类计数却停留在旧代。

## 5. 延迟、低流量与预算解释

业务时限 D、证据等待 L、物化周期、规则周期和 `for` 都影响发现时间。快照新鲜只能证明按时计算，不能消除业务本身的观察延迟。对尚未到期的积压和最老操作年龄，应另做风险预警。

最少样本门禁降低低流量比例抖动，却也可能压住真实小流量故障。低流量业务可结合单笔严重失败、未知、积压、黑盒检查及更长窗口，不用统一大流量阈值使小区域失声。

错误预算基于有效操作数。若需估算某个时间段消耗多少月度预算，最好使用该期间 bad 数除以月度允许 bad 数；用“燃烧率乘时间占比”换算，需要额外的流量近似条件。复用[多窗口预算原理](../02-Error-Budget与多窗口燃烧率告警.md)，不要把时间比例永远当事件比例。

## 6. 缺失、零与测试

有指标且 N=0 时比值为 NaN，表示无样本；整条序列缺失则可能是导出或配置故障。规则示例固定了一个预期业务组合的 absent 检查，其他组合需要从受控清单生成，单条 absent 不能自动发现所有缺失租户。

仓库配套 `examples/observability/business-sli/business-sli.rules.yaml` 与 `business-sli.test.yaml`。可在目标正式版 Prometheus 工具环境中执行以下本地检查，不连接或修改业务系统：

```bash
# [R] 本地规则解析和规则测试；不会部署到Prometheus
promtool check rules examples/observability/business-sli/business-sli.rules.yaml
promtool test rules examples/observability/business-sli/business-sli.test.yaml
```

测试需覆盖成熟人口、重复、零分母、未知和指标陈旧。YAML 能解析不等于 PromQL 或实际采集都正确；离线教学函数也不代替 promtool 引擎测试。

## 7. 自检与解答

**问：窗口 Gauge 今天下降，是否说明 Counter 丢了数据？**

答：不是同一指标类型。窗口 Gauge 随窗口移出或修订可以下降；不应对它使用 Counter 的 rate 解释。

**问：后端查询每次都返回当前时间，能否证明物化结果新鲜？**

答：不能。时间戳应在新一代计算完整发布时更新，而不是 scrape 时更新，否则旧结果会被伪装成新结果。

**问：已确认 bad 为 0、unknown 为 10%，能否宣布 100% 达标？**

答：不能。大量未知仍可能隐藏违约，应展示成功区间和测量覆盖，同时处理未知及人口完整性。

## 8. 参考资料

- [Prometheus rate 与聚合](https://prometheus.io/docs/prometheus/latest/querying/functions/)
- [Prometheus 规则单元测试](https://prometheus.io/docs/prometheus/latest/configuration/unit_testing_rules/)
- [Google SRE 多窗口告警与低流量](https://sre.google/workbook/alerting-on-slos/)
