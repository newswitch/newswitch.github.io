---
title: "MySQL 兼容、表设计、索引与执行计划"
sidebar_label: "04. MySQL 兼容、表设计、索引与执行计划"
sidebar_position: 4
description: "以学习表解释 TiDB SQL 兼容边界、聚簇索引、写入热点、统计信息、分布式执行计划与查询回归。"
tags: [TiDB, SQL, 索引, 执行计划, MySQL]
---

# MySQL 兼容、表设计、索引与执行计划

MySQL 客户端能连上 TiDB，只证明协议接入成功。存储引擎、事务、DDL、系统表和部分功能不同，迁移前应按实际 SQL 与依赖逐项验证，而不是仅运行 `SELECT 1`。

## 1. 哪些 MySQL 经验可以复用

表结构、联合索引的选择性、避免无界扫描、连接池和事务边界仍然重要。但存储过程、触发器、事件、部分锁与隔离行为等不能假定原样兼容；MySQL 的 Binlog 复制协议也不是 TiDB 的默认输出链路。[兼容说明](https://docs.pingcap.com/tidb/stable/mysql-compatibility/)

应用测试要覆盖字符集/排序规则、大小写、时间与时区、隐式转换、唯一约束、错误码、DDL 和事务重试。ORM 生成的 SQL 与应用手写 SQL 都需要纳入清单。

## 2. 学习表及其访问模式

以下在专用 `learning_tidb` 库建立小样本，不要在已有业务库直接执行。完整脚本见 `examples/data-systems/tidb/learning.sql`。

```sql
CREATE DATABASE IF NOT EXISTS learning_tidb;
CREATE TABLE IF NOT EXISTS learning_tidb.accounts (
  id BIGINT PRIMARY KEY CLUSTERED,
  tenant_id BIGINT NOT NULL,
  balance DECIMAL(18,2) NOT NULL,
  updated_at DATETIME NOT NULL,
  KEY idx_tenant_time (tenant_id, updated_at, id)
);
```

聚簇主键参与行数据组织；二级索引支持按租户与时间筛选。索引不是免费的缓存，每次相关字段写入也要维护索引 KV，增加事务与复制成本。小样本只用于理解结果，优化器不一定选择索引。

## 3. 顺序主键与热点

持续递增的行标识可能把新写入集中到 Key 范围尾部；即使集群有很多节点，当前尾部热点也可能集中在少量 Region。单调变化的二级索引同样可能形成热点。

可评估 `AUTO_RANDOM`、分散写入设计、预分裂等机制，但它们有具体语法、适用条件和读路径代价，不能随意在生产主键上切换。分散行 Key 后，某个时间索引仍可能热；反之，业务反复更新同一行时，打散主键并不能解除该行的锁竞争。[热点与 Region](https://docs.pingcap.com/tidb/stable/tune-region-performance/)

## 4. EXPLAIN 看什么

```sql
EXPLAIN
SELECT id, updated_at
FROM learning_tidb.accounts
WHERE tenant_id = 7 AND updated_at >= '2026-01-01 00:00:00'
ORDER BY updated_at, id
LIMIT 20;
```

理解计划时关注 `estRows`、`task`、访问对象和算子信息。`root` 侧重 TiDB SQL 层执行，`cop[tikv]` 表示 TiKV 下推，TiFlash/MPP 有对应任务类型。IndexReader、IndexLookUp、TableReader 的访问成本不同，不能只找“是否出现 Index”三个字。[执行计划](https://docs.pingcap.com/tidb/stable/explain-overview/)

若索引覆盖所需列，可能减少回表；如果需要大量非索引列，索引查找后回表仍可能产生大量请求。返回 20 行也不代表只扫描 20 行，要看条件、排序与 LIMIT 是否被有效利用。

## 5. 估计与实际不一致怎么办

`EXPLAIN ANALYZE` 会执行 SQL 并提供实际行数和时间，不是纯静态解释。对写语句或高开销查询尤其不能误用；学习中只对小型、受控 SELECT 使用。

比较估计行数与实际行数，检查统计信息新鲜度、数据倾斜、参数分布、索引选择和计划变化。`ANALYZE TABLE` 会消耗资源，应按环境和采样策略安排，不是一看到慢 SQL 就全库执行。

性能归因应比较同一数据与同一并发下的扫描行数、RPC、内存、返回量和端到端时间。Hint 可以帮助验证假设，但长期固定计划前仍要评估数据增长与分布变化。

## 6. 理解检查与答案

**问题：MySQL 驱动连接成功，是否证明存储过程与事务行为都兼容？**

答案：不能，协议、语法和语义是不同层，必须核对实际功能和业务不变量。

**问题：使用 AUTO_RANDOM 后，为什么时间索引仍可能热点？**

答案：主键与二级索引有各自 Key 分布，分散行记录不代表分散所有索引，也不能解决同一业务行被集中更新。

**问题：EXPLAIN ANALYZE 可以在生产随意分析任意 SQL 吗？**

答案：不可以，它会真实执行语句。应确认语句副作用、资源成本和目标范围，先在受控小样本或隔离环境验证。
