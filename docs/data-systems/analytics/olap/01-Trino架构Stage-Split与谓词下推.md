---
title: "Trino Coordinator、Worker、Stage、Split 与谓词下推"
sidebar_label: "01. Trino Coordinator、Worker、Stage、Split 与谓词下推"
sidebar_position: 1
description: "从 SQL 计划、Stage、Task、Split、Exchange 和 Connector 理解 Trino 分布式查询与性能边界。"
tags: [Trino, MPP, Stage, Split, Pushdown]
---

# Trino Coordinator、Worker、Stage、Split 与谓词下推

当前状态、查询/Driver 区别、归一化采集与排队告警见[Trino 核心监控指标采集与告警](./05-Trino核心监控指标采集与告警.md)。

Trino 是分布式 SQL 查询引擎，不是通用 OLTP 数据库，也不默认保存业务表数据。Connector 连接 Iceberg、Hive、关系库等数据源；Coordinator 规划，Worker 并行读取和计算。

## 1. 架构

```mermaid
flowchart LR
  C["Client"] --> CO["Coordinator"]
  CO -->|"Tasks"| W1["Worker"]
  CO --> W2["Worker"]
  W1 --> D1["Catalog/Storage"]
  W2 --> D2["Catalog/Storage"]
  W1 <-->|"Exchange"| W2
```

Coordinator 解析 SQL、访问 metadata/statistics、优化计划、切 Stage 并调度；Worker 执行 operators、读取 splits、通过 exchange交换中间页。Coordinator 是控制面瓶颈，Worker/存储是数据面。

## 2. Stage、Task、Split

Exchange 把 plan 切成 stages；每个 stage 在多个 Worker 上有 task；scan task 消费 connector 产生的 split。一个 split 可对应文件范围、分片或外部数据源工作单元。

Split 太少并行不足，太多会增加 planning/scheduling 和对象请求。Iceberg 小文件首先表现为 split 和 metadata 膨胀。

### 2.1 一次按地区统计订单的执行过程

假设 `orders` 有 1 TiB Parquet，查询只取某日的 `region, amount` 并按地区求和。Connector 先从 Catalog 获取表和文件元数据，利用分区/文件统计淘汰不相关文件，再给剩余读取范围生成 Split。Split 是待执行工作，不是一台 Worker，也不固定等于一个线程。

扫描 Stage 的 Task 用 Driver 执行扫描、过滤和局部聚合；同一 Task 可有多个 Driver。按 `region` 分区的 Exchange 将中间结果发给下游聚合 Stage，最后由结果链路返回客户端。若局部聚合有效，网络传的是每地区的部分和，而不是全部订单；若分组键几乎每行唯一，局部聚合收益就很小。

这里能分别定位：Catalog 慢会卡规划，文件多会增加元数据和 Split 开销，读取慢会卡扫描，热地区会让一个聚合分区拖尾。Worker CPU 平均很低，不能排除单 Task 倾斜或等待远端数据。

## 3. Pushdown

Connector 能力决定 predicate、projection、aggregation、join、limit 等是否下推。下推可减少远端读取/传输，但并非所有表达式和数据源都支持。使用 `EXPLAIN`、scan input bytes/rows 和远端 SQL/指标证明。

对 Iceberg/Parquet，partition/file/row-group统计裁剪与 Trino filter 是多个层次；查询写了 WHERE 不代表每层都生效。

## 4. Join 与 Exchange

例如 10 GiB 的 build side 广播到 20 个执行节点，内存需求并不是“全局只占 10 GiB”：各接收节点都要建立自己的 Hash Table，且内存布局、其他算子和并发查询还会放大占用。Partitioned Join 减少每节点需要保留的分片，却付出两侧数据按键重分布的网络代价。统计失真和严重倾斜都会使估算失效。

Broadcast/replicated Join 复制小侧到各 Worker；partitioned Join 让两侧按 key 重分布。错误统计可能广播过大或选择低效顺序。动态过滤可用 build side 值减少 probe scan，效果取决于生成时机和 connector支持。

## 5. 内存与 Spill

Hash Join、aggregation、sort消耗 query memory。资源组限制并发与队列；内存超限应先看 operator和数据倾斜。Spill 将部分中间数据写磁盘以缓解内存，但增加 I/O，支持范围随版本确认。

## 6. Coordinator 规划慢

症状是查询久处于 planning/queued、Worker CPU低。检查 Catalog latency、manifest/file/split 数、统计、Coordinator heap/GC、并发和 metadata cache。增加 Worker 无法解决 Coordinator 单点规划瓶颈。

## 7. 可观测性

- queued/planning/execution time；
- Stage/Task scheduled/running/blocked；
- input rows/bytes、physical input、output；
- exchange bytes、network、blocked reason；
- operator CPU/wall、memory、spill；
- split count、skew 和 failed task；
- Coordinator/Worker heap、GC、HTTP/request。

### 7.1 用计划和运行证据分清裁剪是否有效

以下假定已存在 `iceberg.analytics.orders`，日期列为 `order_date`，只展示分析方法。`EXPLAIN` 查看计划；`EXPLAIN ANALYZE` **会真正执行查询**，大表不能随意运行。

```sql
EXPLAIN (TYPE DISTRIBUTED)
SELECT region, sum(amount)
FROM iceberg.analytics.orders
WHERE order_date = DATE '2026-12-01'
GROUP BY region;
```

预期检查的是扫描列、日期约束、局部/最终聚合与 Exchange 分区键，不是匹配某个固定版本的节点名称。运行后再比 physical input、文件/Split 数和实际输出；只看到计划中有 Filter，不足以证明文件已经少读。

`EXPLAIN ANALYZE` 的 CPU、Scheduled、Blocked 时间可能是多个 Task 的累计值，不能直接相加当成用户耗时；先看查询级 Planning/Execution，再找异常 Task。[执行与统计语义](https://trino.io/docs/current/sql/explain-analyze.html)。

## 8. 实验

对同一 Iceberg 表执行全扫、列裁剪、分区过滤、高选择性过滤和 Join。保存 EXPLAIN、files/splits、physical input和时间。制造小文件后再 compaction，对比 planning 与执行。

## 9. 掌握验收

- 画出 Coordinator、Worker、Connector 与存储；
- 区分 Stage、Task、Split；
- 用实际 input 证明 pushdown/裁剪；
- 判断 planning 慢还是 execution 慢；
- 从物理计划选择 broadcast/partitioned Join。

下一篇：[ClickHouse MergeTree、分区、排序键与合并](./02-ClickHouse-MergeTree分区排序键与后台合并.md)

## 10. 参考资料 {/* #参考资料 */}

- [Trino Documentation](https://trino.io/docs/current/)
- [Trino Query Optimizer](https://trino.io/docs/current/optimizer.html)
