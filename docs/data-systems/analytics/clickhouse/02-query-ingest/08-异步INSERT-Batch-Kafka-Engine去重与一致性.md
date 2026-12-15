---
title: "异步 INSERT、Batch、Kafka Engine、去重与一致性"
sidebar_label: "08. 异步 INSERT、Batch、Kafka Engine、去重与一致性"
sidebar_position: 8
description: "设计 ClickHouse 高吞吐摄取、异步确认、Kafka 消费、去重和可重放链路。"
tags: [ClickHouse, Async Insert, Kafka Engine, Deduplication]
---

# 异步 INSERT、Batch、Kafka Engine、去重与一致性

小批高频 INSERT 产生大量 Part。客户端批量或 Async Insert 在服务端缓冲多请求再写 Part，以延迟/内存换吞吐。

## 1. Async Insert {/* #async-insert */}

`wait_for_async_insert` 决定客户端是否等待缓冲数据真正写入。若不等待，服务异常可能让客户端误以为已成功；关键数据应等待确认并监控 async queue/error。按 query shape/settings 分缓冲，参数过多会碎片化批次。

## 2. Kafka Engine {/* #kafka-engine */}

```text
Kafka topic → Kafka Engine consumers
→ Materialized View → MergeTree target
→ commit Kafka offset
```

异常窗口可能造成重复，目标表/业务需 event ID、version 或可合并引擎幂等。Schema/解析失败会阻塞或跳过，必须隔离坏消息并保留重放。

## 3. 去重 {/* #去重 */}

Insert block dedup、replicated dedup window、ReplacingMergeTree 各有时间/键边界，不是全局唯一约束。记录 source topic/partition/offset 或 event ID，审计重复和缺口。

## 4. ACK 丢失时怎样重复 {/* #31-ack-丢失时怎样重复 */}

Kafka 的 partition 2、offset 100 已写入目标，但消费者在提交 offset 前退出。重启后再次消费 100，目标就可能收到第二份。若先提交 offset 再写目标，崩溃窗口则变成数据缺口。两步顺序不能凭空构成跨系统原子事务；必须使用可重放来源、目标幂等和对账，或选择经过验证的端到端集成保证。

批量也有成本边界：每次 INSERT 的数据若跨多个分区，可能产生多份 Part；把每行单独写入会增加固定开销，而无限等待攒大批又会恶化可见延迟和恢复量。Async Insert 在服务端聚合这项工作，等待确认能获得写入结果，但不自动保证任意副本故障下零丢失或所有业务事件全局去重。

## 5. 端到端写入可靠性实验 {/* #端到端写入可靠性实验 */}

给每个事件加入稳定 `event_id` 和递增序号，测试同步 batch、async insert 和 Kafka Engine/物化视图路径。分别在客户端超时、服务端接受后断连、消费者重启和副本不可用时重试，对账源事件、目标行和唯一业务键。

```sql
SELECT event_time, query_id, written_rows, written_bytes, exception
FROM system.query_log WHERE query_kind = 'Insert' ORDER BY event_time DESC LIMIT 20;
SELECT * FROM system.asynchronous_insert_log ORDER BY event_time DESC LIMIT 20;
```

异步写响应语义取决于等待配置；网络超时不能证明写入失败。ClickHouse 的 block 级去重有窗口和 token 边界，不等于任意业务行 exactly-once。Kafka 消费位点、目标写入和物化视图也要通过幂等键、重放和对账闭环保证。

## 6. 验收题 {/* #验收题 */}

- Async Insert 不等待有什么 RPO？
- Kafka offset 与 ClickHouse 写入之间为何可能重复？
- ReplacingMergeTree 何时才收敛？
- 为什么小 INSERT 会制造 Part explosion？

参考答案：

1. 不等待时，确认可能只代表进入内存缓冲，尚未刷出的数据在故障下有丢失风险；不能据此给出固定秒数 RPO，要看缓冲、故障与来源重放能力。
2. 目标写入与位点提交之间有故障窗口，重启会重放已写数据；只调整二者顺序不能替代原子性或幂等。
3. 后台在同分区合并对应排序键后才收敛，没有固定完成时限；若查询需立刻看到最终版本，要显式选择查询语义并承担成本。
4. 每批写入及其分区分布会产生 Part，小批高频使创建速度超过后台合并能力，增加文件、元数据、I/O 和查询开销。

## 7. 参考资料 {/* #参考资料 */}

- [Asynchronous inserts](https://clickhouse.com/docs/optimize/asynchronous-inserts)
- [Kafka table engine](https://clickhouse.com/docs/engines/table-engines/integrations/kafka)
