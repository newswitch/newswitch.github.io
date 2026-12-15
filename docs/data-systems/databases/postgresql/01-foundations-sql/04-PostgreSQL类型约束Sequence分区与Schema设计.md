---
title: "类型、约束、Sequence、Partition 与 Schema 设计"
sidebar_label: "04. 类型、约束、Sequence、Partition 与 Schema 设计"
sidebar_position: 4
description: "从数据类型、约束、标识列、分区和在线演进设计可长期维护的 PostgreSQL Schema。"
tags: [PostgreSQL, Schema设计, Partition, Constraint]
---

# 类型、约束、Sequence、Partition 与 Schema 设计

正确 Schema 把业务不变量放入数据库，并让常用查询与存储布局匹配。

## 1. 类型和约束 {/* #类型和约束 */}

- 金额用整数最小单位或 `numeric(p,s)`，不用浮点；
- 时间明确 `timestamp with time zone` 表示时刻，时区在展示层转换；
- ID 选择 bigint/UUID 时评估索引局部性和分布式生成；
- `NOT NULL`、CHECK、UNIQUE、FK 是并发下可靠约束；
- Enum 修改成本高，稳定集合可用，频繁变化考虑引用表/约束。

约束不仅保证正确，还帮助优化器推理。应用先查再写不能替代 UNIQUE，因为两个并发事务可同时通过检查。

## 2. Sequence/Identity {/* #sequenceidentity */}

Identity 通常由 Sequence 提供值。Sequence 为吞吐允许 cache，事务回滚不会回收数字，因此不能保证无空洞或严格提交顺序。是否唯一还取决于循环、重置、显式写入及约束，不能把取号机制代替 PRIMARY KEY/UNIQUE。

## 3. 分区 {/* #分区 */}

Range/List/Hash 分区用于裁剪、生命周期和维护超大表。分区键应出现在主要过滤和保留策略中。分区过多增加规划、catalog 和运维成本；分区不是自动提升所有查询。

```text
parent partitioned table
├─ 2026_08
├─ 2026_09
└─ default/next partitions
```

提前创建未来分区，监控 Default 分区和分区裁剪。唯一约束通常需包含分区键才能跨分区正确实现。

## 4. 在线演进 {/* #在线演进 */}

采用 expand-migrate-contract：先加可兼容列/索引，再双读写或回填，验证后收紧约束，最后删除旧字段。大表 `CREATE INDEX CONCURRENTLY`、`NOT VALID`/`VALIDATE CONSTRAINT` 有不同锁与失败清理语义。

## 5. Schema 评审实验 {/* #schema-评审实验 */}

```sql
CREATE TABLE orders (
  id bigint GENERATED ALWAYS AS IDENTITY,
  tenant_id bigint NOT NULL,
  amount numeric(18,2) CHECK (amount >= 0),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id, created_at),
  UNIQUE (tenant_id, id, created_at)
) PARTITION BY RANGE (created_at);
CREATE TABLE orders_2026_08 PARTITION OF orders
FOR VALUES FROM ('2026-08-01 00:00:00+00') TO ('2026-09-01 00:00:00+00');
```

这里两个唯一性定义都包含分区键 `created_at`，否则 PostgreSQL 18 会拒绝在该分区父表建立它们。复合主键保证的是 `(id, created_at)`，不是跨全部分区独立强制 `id` 唯一；若业务必须以 id 全局唯一，应重新选择分区/键模型，而不是假装 Sequence 等于全局约束。[分区表约束限制](https://www.postgresql.org/docs/18/ddl-partitioning.html#DDL-PARTITIONING-DECLARATIVE-LIMITATIONS)

测试时覆盖时区边界、NULL、金额精度、重复键、缺少分区和 sequence/identity 跳号。Sequence 保证并发取号，不保证无间隙；业务连续编号需要独立流程。分区键必须出现在适当的唯一约束中，并准备未来分区和 default partition 监控。

变更前用 `pg_depend`/目录和应用查询盘点依赖，区分 metadata-only 与会扫描/重写表的 DDL。大表加约束可先 `NOT VALID` 再 `VALIDATE CONSTRAINT`；所有 DDL 仍要设置 `lock_timeout`、观察锁等待并准备回滚。

## 6. 验收题 {/* #验收题 */}

- Sequence 为什么会跳号？
- FK 相比应用检查解决了什么并发问题？
- 分区键为什么影响唯一约束？
- 大表加 NOT NULL 如何减少长锁风险？

参考答案：

1. 取号不随业务事务回滚，缓存和异常退出也会留下空洞；编号不代表提交顺序或连续票据。
2. FK 让引用检查参与数据库并发与锁协议，防止应用检查后父行被并发删除等竞态；跨系统关系仍需其他协议。
3. 分区局部索引不能单独检查其他分区的任意键，父表唯一/主键约束须满足分区键要求；包含它后唯一性粒度也随之改变。
4. 可先用受支持的 NOT VALID 检查约束限制新写，再分阶段验证历史数据，最后设置 NOT NULL；有效约束可帮助避免重复全表验证，但最终 DDL 仍需锁，应设置等待上限并核对目标版本支持。

## 7. 参考资料 {/* #参考资料 */}

- [Data types](https://www.postgresql.org/docs/18/datatype.html)
- [Constraints](https://www.postgresql.org/docs/18/ddl-constraints.html)
- [Partitioning](https://www.postgresql.org/docs/18/ddl-partitioning.html)
