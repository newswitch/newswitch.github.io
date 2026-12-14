---
title: "判定账本、物化统计与 SQL 计算"
sidebar_label: "04. 判定账本、物化统计与 SQL 计算"
sidebar_position: 4
description: "建立独立人口集合、接收事实和版本化判定，以PostgreSQL查询演示成熟窗口、LEFT JOIN补未知、零分母及可重算报告。"
tags: [SLI, PostgreSQL, SQL, 账本, 物化]
---

# 判定账本、物化统计与 SQL 计算

## 1. 将人口集合与结果分开

人口集合记录所有进入承诺的逻辑操作，事实表保存接收证据，判定账本记录某个定义及测量修订下的分类。它们分开，才能发现“有受理但永远没有结果”的操作。

| 记录 | 需要固定的内容 |
| --- | --- |
| 人口集合 | 作用域、逻辑ID、受理时间、有效性、定义版本、截止时间 |
| 接收证据 | 来源/事件ID、内容摘要、业务版本、发生/接收时间、验证状态 |
| 判定账本 | 操作身份、定义/测量修订、证据截止、good/bad/unknown、依据 |
| 批次报告 | 时间区间、人口版本、修订、计算时间、计数与完整性 |

人口 ID 应在业务作用域内唯一；事件唯一键与人口唯一键不是同一约束。判定唯一性至少绑定操作、定义和测量修订；多个修订不能作为多次业务操作相加。

## 2. 物化器做什么

物化器读取已持久化人口和证据，依照固定合同生成判定及汇总。它不应向业务系统重新提交支付、库存或退款动作；测量和业务执行分权，才能安全重算。

```text
业务人口/权威事实
 → 幂等接收与冲突隔离
 → 按操作归并，按截止选择证据
 → 判定账本
 → 原子发布同一代窗口快照
 → 指标导出与历史报告
```

多个写入者需要事务、唯一约束、所有权或其他真实协调机制。单独的 `ON CONFLICT DO NOTHING` 不能证明内容正确、窗口完整或跨系统效果唯一。[PostgreSQL INSERT](https://www.postgresql.org/docs/18/sql-insert.html)。

## 3. 为什么 LEFT JOIN 很关键

从人口集合 LEFT JOIN 判定：没有结果的成熟操作补为 unknown。若改成 INNER JOIN，它会从分母消失；若从结果表开始统计，无法区分“没有操作”和“操作没有结果”。

判定未生成与结果确实未知可以在内部进一步区分，两者都不能被视为 good。物化器欠账还要单独报告，不能长期依赖 unknown 掩盖计算停滞。

## 4. 一份可读的 SQL 算例

以下仅使用 PostgreSQL 18 的 `VALUES`、CTE、LEFT JOIN、聚合 FILTER 和 NULLIF，不依赖真实业务表。时间使用 UTC；`v1` 的人口和初次判定已经过前文约定的身份及证据处理。

```sql
WITH params AS (
  SELECT timestamptz '2026-12-14 00:03:00+00' AS as_of,
         timestamptz '2026-12-14 00:00:00+00' AS window_start,
         timestamptz '2026-12-14 00:02:30+00' AS window_end
), population(operation_id, deadline_at, eligible) AS (
  VALUES
    ('op-a', timestamptz '2026-12-14 00:02:00+00', true),
    ('op-b', timestamptz '2026-12-14 00:02:00+00', true),
    ('op-c', timestamptz '2026-12-14 00:02:00+00', true),
    ('op-d', timestamptz '2026-12-14 00:05:20+00', true),
    ('op-e', timestamptz '2026-12-14 00:02:00+00', false),
    ('op-f', timestamptz '2026-12-14 00:02:00+00', true)
), decisions(operation_id, outcome) AS (
  VALUES ('op-a', 'good'), ('op-b', 'bad'), ('op-f', 'good')
), matured AS (
  SELECT p.operation_id, COALESCE(d.outcome, 'unknown') AS outcome
  FROM population p
  CROSS JOIN params x
  LEFT JOIN decisions d USING (operation_id)
  WHERE p.eligible
    AND p.deadline_at >= x.window_start
    AND p.deadline_at < x.window_end
    AND p.deadline_at + interval '30 seconds' <= x.as_of
), counts AS (
  SELECT count(*) AS valid,
         count(*) FILTER (WHERE outcome = 'good') AS good,
         count(*) FILTER (WHERE outcome = 'bad') AS bad,
         count(*) FILTER (WHERE outcome = 'unknown') AS unknown
  FROM matured
)
SELECT valid, good, bad, unknown,
       round(100.0 * good / NULLIF(valid, 0), 2) AS lower_pct,
       round(100.0 * (good + unknown) / NULLIF(valid, 0), 2) AS upper_pct,
       round(100.0 * (good + bad) / NULLIF(valid, 0), 2) AS coverage_pct
FROM counts;
```

预期教学输出，不是线上查询结果：

```text
 valid | good | bad | unknown | lower_pct | upper_pct | coverage_pct
-------+------+-----+---------+-----------+-----------+-------------
     4 |    2 |   1 |       1 |     50.00 |     75.00 |        75.00
```

op-d 不在成熟窗口内，op-e 不在完成承诺的有效人口中；op-c 没有判定仍进入分母。算例的 50%～75% 是未知分类形成的边界，不是业务质量达标线。

真实表必须按作用域、定义版本和同一测量修订连接，不能照抄算例中为便于阅读而简化的单 ID 连接。人口键和判定键若不唯一，JOIN 会放大行数，需要先修正约束而不是最后加一个 DISTINCT 掩盖问题。

## 5. 查询入口与安全范围

仓库将同一查询保存在 `examples/observability/business-sli/cohort-example.sql`。在独立、只读数据库账号中可使用以下读取命令；DSN 由本地受控配置提供，不输出或提交凭据。

```bash
# [R] 仅执行文件内的VALUES查询；不改业务状态
psql "$SLI_READONLY_DSN" -X -v ON_ERROR_STOP=1 \
  -f examples/observability/business-sli/cohort-example.sql
```

`-X` 不读取个人 psql 启动文件；`ON_ERROR_STOP` 遇 SQL 错误即停止。账号权限仍是真正的访问边界，查询参数不能代替最小权限。

## 6. 零分母、索引与计算成本

没有有效成熟操作时返回 NULL，展示“无可评价样本”，不自动补成 100%。同样要区分人口确实为零、入口数据缺失和查询失败。

规模较大时可按定义、区域、截止时间分区或索引，增量生成小窗口，再按操作身份和修订对账。聚合范围和更新成本需要结合真实执行计划，不对业务主库无限制扫描。

发布快照时，计数、窗口边界、人口版本和生成时间应来自同一代计算。不能先更新 good，过几秒才更新 valid，造成临时超过 100% 的比例。数据库备份还需包含定义、原始证据和修订关系，而不只是最终百分比。

## 7. 自检与解答

**问：LEFT JOIN 后空结果直接过滤掉，是否仍能测出没有回调的操作？**

答：不能。空结果被过滤后等同于从分母删掉这些操作。成熟但缺少判定的操作应保留为 unknown，并检查物化器是否欠账。

**问：返回 0/0 时，能否展示 100% 表示没有失败？**

答：不能。没有有效样本不等于证明全部成功，应展示不可评价，并另行核对是否存在数据缺失。

**问：判定表保存了三次修订，统计时能否把三行都累加？**

答：不能。一份报告应选择一致的测量修订，每个逻辑操作只计一次；修订历史用于解释变化，不是新增业务。

## 8. 参考资料

- [PostgreSQL 18 聚合函数](https://www.postgresql.org/docs/18/functions-aggregate.html)
- [PostgreSQL 18 SELECT](https://www.postgresql.org/docs/18/sql-select.html)
