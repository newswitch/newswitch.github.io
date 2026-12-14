---
title: "MongoDB BSON 文档建模、CRUD、索引与执行计划"
sidebar_label: "01. MongoDB BSON 文档建模、CRUD、索引与执行计划"
sidebar_position: 1
description: "解释文档聚合、嵌入引用、类型与唯一约束，通过查询形态理解复合索引、扫描及 explain 指标。"
tags: [MongoDB, 数据库, 运维]
---

# MongoDB BSON 文档建模、CRUD、索引与执行计划

## 1. 文档边界从访问模式来

BSON 支持对象、数组、日期、二进制与数值等类型；类型影响比较、排序和索引。金额不能因为展示为 12.34 就随意用浮点保存，应选择 Decimal128 或业务定义的整数最小单位，并与驱动保持一致。

同一订单的少量、有限条目可以考虑嵌入，以减少多次读取并利用单文档原子更新；无限增长的事件列表则可能导致文档膨胀和热写。引用适合独立生命周期或大规模复用对象，但需要管理额外读取与跨文档一致性。单文档大小上限等限制必须纳入设计。[数据建模](https://www.mongodb.com/docs/manual/data-modeling/)、[BSON 类型](https://www.mongodb.com/docs/manual/reference/bson-types/)。

## 2. CRUD 的读写边界

在已选择的隔离学习数据库中，以下为写入示意：

```javascript
db.learning_orders.insertOne({
  _id: "order-001",
  tenantId: 7,
  createdAt: ISODate("2026-12-01T00:00:00Z"),
  state: "new",
  amountCents: 1200
});
db.learning_orders.updateOne(
  {_id: "order-001", state: "new"},
  {$set: {state: "paid"}}
);
```

更新条件包含旧状态，可以实现特定状态转换的条件保护；仍需检查 matchedCount/modifiedCount，匹配 0 不是网络错误，也不应无条件重写。删除命令可能不可恢复，本文不以清空 Collection 作为学习准备。

## 3. 用查询设计复合索引

```javascript
db.learning_orders.createIndex({tenantId: 1, createdAt: -1});
db.learning_orders.find(
  {tenantId: 7, createdAt: {$gte: ISODate("2026-12-01T00:00:00Z")}},
  {_id: 1, createdAt: 1, amountCents: 1}
).sort({createdAt: -1}).limit(20);
```

createIndex 是状态变更，会消耗磁盘、内存与复制资源，不能当成只读诊断。复合索引的前导字段、范围与排序共同影响利用方式；不能把任何多条件查询都变成“每字段一个索引”。

唯一索引保护键约束，TTL 索引用于异步到期清理而不是精确到秒的业务调度；数组的 Multikey 行为又有额外约束。[索引](https://www.mongodb.com/docs/manual/indexes/)。

## 4. explain 看什么

```javascript
db.learning_orders.find({tenantId: 7})
  .limit(20)
  .explain("executionStats");
```

executionStats 会执行相应查询以收集数据，可能产生真实读取负载；限定环境和条件。观察 nReturned、totalKeysExamined、totalDocsExamined、排序及获胜计划，而不是只看是否出现 IXSCAN。新执行引擎和版本的计划树结构可能不同。

教学数据“返回 20、扫描 500000 文档”说明候选工作量很大；“扫描 20 键、20 文档”也不能直接证明线上 P99 正常，因为并发、I/O、锁和客户端等待尚未计入。[Explain](https://www.mongodb.com/docs/manual/tutorial/explain-indexes/)。

## 5. Schema 与演进

Schema Validation 能约束字段类型和必需项，应用仍需版本化演进。先兼容读旧/新文档，再受控回填，观察索引和写入成本；不要一次把所有历史文档同步重写。新增字段、可选字段和缺失字段的查询语义也需明确。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：MongoDB 没有固定表结构，是否就不用考虑字段类型？**

答：仍必须考虑。类型决定比较、排序、驱动映射和索引行为；混合日期字符串与 Date 类型会制造语义差异。

**问：看到 IXSCAN 是否就说明查询已优化完成？**

答：不是，可能仍扫描大量键、回表、排序或在其他资源上等待；必须看工作量、结果量和真实业务时延。
