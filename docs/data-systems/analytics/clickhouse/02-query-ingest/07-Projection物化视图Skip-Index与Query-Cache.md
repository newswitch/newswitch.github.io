---
title: "Projection、Materialized View、Skip Index 与 Query Cache"
sidebar_label: "07. Projection、Materialized View、Skip Index 与 Query Cache"
sidebar_position: 7
description: "按查询形状选择投影、物化视图、跳数索引和缓存，理解写放大与一致性。"
tags: [ClickHouse, Projection, Materialized View, Skip Index]
---

# Projection、Materialized View、Skip Index 与 Query Cache

| 能力 | 解决问题 | 代价 |
| --- | --- | --- |
| Projection | 同表替代排序/预聚合布局 | 存储、写入、物化 |
| Materialized View | 写入时把 block 转入目标表 | 目标治理、历史回填 |
| Skip Index | Granule 级排除 | 元数据/写入，选择性依赖 |
| Query Cache | 重复查询结果 | 失效、新鲜度、内存 |

## 1. Projection {/* #projection */}

优化器可选择 Projection，适合稳定高频查询。已有历史数据需 MATERIALIZE；执行前估算空间和 Merge 负载。

## 2. Materialized View {/* #materialized-view */}

它像 INSERT trigger 处理新写入 block，不会自动回填旧数据。源重试重复会流入目标，聚合目标需可合并状态/幂等设计。变更定义时用新目标表回填、双验证再切换。

## 3. Skip Index {/* #skip-index */}

minmax、set、Bloom 等仅在数据与 Granule 有可跳过特征时有效。随机高基数导致 Bloom 过大或命中差。用 `EXPLAIN indexes=1` 证明 dropped granules。

## 4. Cache {/* #cache */}

缓存适合相同查询和可接受新鲜度，不能掩盖错误排序键。监控命中、容量和查询参数高基数。

## 5. 同一条查询的四种不同加速点 {/* #41-同一条查询的四种不同加速点 */}

假设原表按 `(tenant, ts)` 排序，频繁查询某 `request_id`。Projection 可以提供另一种有利于该查询的布局；增量 MV 可以把新插入块投影到独立目标表；Skip Index 尝试排除不含目标的 Granule；Query Cache 则复用之前的最终结果。前三者改变读取工作量，结果缓存可能根本不再读表，不能用同一个“索引命中率”解释。

若每个 Granule 都含大量不同 request_id，集合/Bloom 结构不能有效排除，维护它反而增加写入和空间。若查询每次使用不同参数，结果缓存也难命中。选择先由查询形状和数据分布决定，再验证具体版本支持的 Projection 能力与优化器选择，不能只看到配置创建成功就认定生效。

## 6. 加速结构的选择实验 {/* #加速结构的选择实验 */}

对固定查询集分别建立 Projection、增量物化视图和 data skipping index，使用 `EXPLAIN indexes=1`、query_log 比较 read_rows、read_bytes、P99、写放大和额外磁盘。Query Cache 还要比较命中率、失效和数据新鲜度。

```sql
SELECT table, name, type, expr, granularity
FROM system.data_skipping_indices WHERE table = 'events';
SELECT * FROM system.projections WHERE table = 'events';
```

Projection 是同表的替代物理布局；物化视图在插入时把新 block 转写到目标表，不会自动修复历史数据或所有更新；skip index 只能跳过不可能命中的 granule。每种结构都必须有重建、回填、对账和回滚方案，不能只证明查询变快。

## 7. 验收题 {/* #验收题 */}

- Materialized View 为什么不回填旧行？
- Projection 与 MV 的目标存储边界有何不同？
- Skip Index 为什么不是二级 B-Tree？
- Query Cache 如何影响实时数据可见体验？

参考答案：

1. 本篇所说的增量 MV 由新插入块触发，定义创建之前的行没有经过该触发路径，需要独立回填并处理回填与新写的边界；不要与其他刷新型视图混淆。
2. Projection 由原表管理其替代布局并可由优化器选择；MV 写入独立目标表，要管理目标 Schema、保留、回填与查询入口。
3. Skip Index 通常证明整组数据“不可能命中”，不是按每个键直接定位唯一行的 B-Tree；效果依赖 Granule 内分布。
4. 复用旧结果会引入可接受的新鲜度窗口，不能假定每次新写入都立即出现在缓存命中结果中。强实时查询要明确绕过/失效策略和版本行为。

## 8. 参考资料 {/* #参考资料 */}

- [Projections](https://clickhouse.com/docs/data-modeling/projections)
- [Materialized views](https://clickhouse.com/docs/materialized-view)
