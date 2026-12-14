---
title: "SQL Server T-SQL、表、索引、统计信息与执行计划"
sidebar_label: "02. SQL Server T-SQL、表、索引、统计信息与执行计划"
sidebar_position: 2
description: "通过可读的订单查询解释聚集索引、非聚集索引、覆盖、统计信息、估算与实际计划，以及参数敏感性。"
tags: [SQL Server, 数据库, T-SQL]
---

# SQL Server T-SQL、表、索引、统计信息与执行计划

## 1. 从业务条件设计表

表至少明确主键、唯一约束、NULL、金额/时间类型和数据保留。T-SQL 的 TOP、参数、批处理 GO 与 MySQL 的 LIMIT 不同；GO 是客户端批分隔符，不是数据库引擎里的 SQL 语句。

以下 DDL 只描述隔离学习数据库中的新表，不要求现在执行：

```sql
CREATE TABLE dbo.learning_orders (
  order_id bigint NOT NULL,
  tenant_id int NOT NULL,
  created_at datetime2(3) NOT NULL,
  total_amount decimal(18,2) NOT NULL,
  CONSTRAINT PK_learning_orders PRIMARY KEY CLUSTERED (order_id)
);
CREATE INDEX IX_learning_orders_tenant_created
ON dbo.learning_orders (tenant_id, created_at)
INCLUDE (total_amount);
```

数据页通常为 8 KiB；聚集索引叶级组织表数据，非聚集索引另存键与定位信息。聚集主键不是“所有查询都天然按主键排序”；没有 ORDER BY 不承诺返回顺序。[索引体系](https://learn.microsoft.com/en-us/sql/relational-databases/sql-server-index-design-guide?view=sql-server-ver17)。

## 2. 索引为什么能减少工作

```sql
SELECT TOP (20) order_id, created_at, total_amount
FROM dbo.learning_orders
WHERE tenant_id = 7
  AND created_at >= '2026-12-01T00:00:00'
ORDER BY created_at;
```

以 tenant_id 等值后按时间范围定位，INCLUDE 减少为金额回表的需要。但索引也有写入、日志、空间和维护成本；字段顺序应服务真实筛选与排序，不把每个字段都单独建索引。

参数类型与列类型不匹配、对列套函数或隐式转换，可能让可用的定位方式改变。先看谓词和数据分布，不是看到 Scan 就宣布坏计划：读大部分表时扫描可能合理。

## 3. 估算计划不执行，实际计划会执行

`SET SHOWPLAN_XML ON` 这类机制用来获取估算计划；实际计划则需要执行查询。对有副作用或大扫描的 SQL，不能以“查看计划”为由无审查执行。

隔离、可控的 SELECT 才考虑：

```sql
SET STATISTICS IO ON;
SET STATISTICS TIME ON;
SELECT COUNT_BIG(*) FROM dbo.learning_orders WHERE tenant_id = 7;
SET STATISTICS IO OFF;
SET STATISTICS TIME OFF;
```

逻辑读表示页访问，不等于物理磁盘读；CPU 时间与 elapsed time 的差异可能来自并行或等待。教学输出“逻辑读 12、返回 1 行”说明聚合结果只有一行，不能由此认定只访问一条底层记录。

## 4. 统计信息与参数敏感

优化器依据统计信息、约束和代价模型估计行数。估算 10 行实际 100 万行，可能使 Join、内存授权和并行选择失配。检查统计更新时间、直方图、谓词相关性及数据倾斜，而不是盲目 FORCE INDEX 或清空所有计划缓存。

同一参数化 SQL 在小租户和大租户的最优计划可能不同。Query Store、参数敏感计划机制及查询重写都要按版本和证据选择；RECOMPILE 可能改善一次查询，也会增加编译成本。[统计信息](https://learn.microsoft.com/en-us/sql/relational-databases/statistics/statistics?view=sql-server-ver17)、[执行计划](https://learn.microsoft.com/en-us/sql/relational-databases/performance/display-and-save-execution-plans?view=sql-server-ver17)。

## 5. 优化的验证单位

固定参数范围、数据量、并发和缓存条件，比较逻辑读、CPU、耗时、等待、返回行数和写入代价。单次热缓存更快，不能直接归因于新索引；上线后还要观察不同查询是否退化。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：有复合索引，为什么还会扫描？**

答：可能是查询返回比例很高、前导键不匹配、隐式转换、统计偏差或回表代价较高；先查看谓词与行数，而不是只看操作符名称。

**问：INCLUDE 的字段和索引键有什么区别？**

答：包含列主要供叶级覆盖读取，不承担与键列相同的排序/定位角色；能减少回表不代表能按它高效查找或排序。
