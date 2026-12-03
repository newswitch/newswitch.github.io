---
title: "Kafka 从零到精通学习路线"
sidebar_label: "00. Kafka 从零到精通学习路线"
sidebar_position: 0
description: "从分区日志、Producer 与 Consumer 开始，深入 KRaft、部署、安全、协议源码、跨集群灾备、容量和生产验收。"
tags: [Kafka, KRaft, 消息队列, 流处理, 学习路线]
---

# Kafka 从零到精通学习路线

本路线把 Kafka 的分区日志、Producer、Consumer Group、复制、事务、容量和积压治理组织成一条学习主线，并纳入部署、安全、协议源码和跨集群灾备内容。

主线使用 **Apache Kafka 4.x + KRaft**。ZooKeeper 架构只用于理解历史迁移，不再作为新建生产集群默认方案；关键生产集群分离 Controller 与 Broker 角色。

当前正式入口为 **4.4.0**，官方同时列出 4.3.2、4.2.2 等维护版本。固定 4.1 的协议说明仍是历史快照，
不代表新建集群应该安装旧补丁。Broker、Java Client、Connect、Streams 和第三方 Connector 需要各自核对。
[正式下载与维护列表](https://kafka.apache.org/community/downloads/)。

## 1. 端到端路径

```text
Producer Record
  → serialization / partitioner / accumulator batch
  → broker network thread / request queue / I/O thread
  → leader partition log / page cache
  → follower fetch / ISR / high watermark
  → fetch response
  → consumer group assignment / fetch
  → application processing
  → offset commit / downstream transaction
```

## 2. 课程结构 {/* #2-13-篇路线 */}

| 编号 | 文章 | 优先级 |
| --- | --- | --- |
| K00 | Kafka 从零到精通学习路线 | P0 |
| K01 | [Kafka 架构、分区日志、Segment 与索引](./01-Kafka架构分区日志Segment与索引.md) | P0 |
| K02 | [Producer Batching、Acks、重试与幂等](./02-Producer-Batching-Acks重试与幂等.md) | P0 |
| K03 | [Consumer Group、Offset、Rebalance 与顺序](./03-Consumer-Group-Offset-Rebalance与顺序.md) | P0 |
| K04 | [副本、ISR、Leader 选举与 KRaft](./04-副本ISR-Leader选举与KRaft.md) | P0 |
| K05 | [Kafka 事务与端到端 Exactly-Once](./05-Kafka事务与端到端Exactly-Once.md) | P1 |
| K06 | [Topic、Partition、磁盘、网络与容量规划](./06-Topic-Partition磁盘网络与容量规划.md) | P0 |
| K07 | [Kafka 积压、故障排查、滚动升级与 Kubernetes](./07-Kafka积压故障排查滚动升级与Kubernetes.md) | P1 |
| K08 | [KRaft 单机、分离角色集群、Docker 与 Kubernetes 部署](./08-Kafka-KRaft单机分离角色Docker与Kubernetes部署.md) | P0 |
| K09 | [TLS、SASL、ACL、配额与多租户安全](./09-Kafka-TLS-SASL-ACL配额与多租户安全.md) | P1 |
| K10 | [Network Thread、Request Handler、Replica Fetch 与源码路径](./10-Kafka网络线程请求处理副本拉取与源码路径.md) | P2 |
| K11 | [MirrorMaker 2、跨集群复制、灾备切换与一致性](./11-MirrorMaker2跨集群复制灾备切换与一致性.md) | P1 |
| K12 | [生产验收、监控告警、基准测试与故障演练](./12-Kafka生产验收监控基准与故障演练.md) | P1 |
| K14 | [核心监控指标采集与告警](./14-Kafka核心监控指标采集与告警.md) | P1 |

命令实验使用 [Kafka Topic、Producer、Consumer 与 Group 命令手册](./13-Kafka-Topic-Producer-Consumer与Group命令手册.md)，与 K01～K12 的原理和生产实践配合学习。

## 3. 学习顺序

1. K01：理解 append-only log、Segment、Offset 和 Page Cache；
2. K02～K03：分别沿发送与消费路径追踪批处理、重试、顺序和重平衡；
3. K04～K05：理解 ISR/HW、KRaft 元数据和 Exactly-Once 的边界；
4. K06～K07：做容量、积压、升级和故障治理；
5. K08～K12：掌握可复现部署、安全、源码、跨集群与验收。

## 4. P0 验收题

- `acks=all` 为什么不等于绝对不丢消息？
- Producer 幂等解决哪些重复，无法解决哪些业务重复？
- Consumer 已处理但尚未提交 Offset 时崩溃会发生什么？
- ISR、LEO、High Watermark 分别表示什么？
- KRaft Controller Quorum 与 Broker 副本 ISR 是不是同一套多数派？
- Partition 增加后为何原有 Key 的全局映射可能改变？
- Lag 很高时应增加 Consumer、Partition 还是先修下游？
- MirrorMaker 复制完成是否代表消费组、事务和业务切流全部完成？

### 4.1 参考答案

1. 它确认的是满足当前 ISR/min.insync.replicas 等条件的复制状态，不覆盖全部相关副本故障、误删与业务错误。
2. 幂等 Producer 处理相应会话和协议范围内的重试重复，不能去重应用主动重复发送的两笔业务操作。
3. 恢复后会从已提交位置重读，可能再次执行已完成业务，需幂等目标或事务性位点衔接。
4. ISR 是同步副本集合；LEO 是某副本下一追加位置；High Watermark 是相应复制提交可见边界，它们不是同一个数。
5. 不是。Controller Quorum 管理集群元数据，分区 ISR 决定该分区复制路径，两者有不同成员和故障条件。
6. 常见按分区数取模的映射会变化，历史数据不会自动重分区，因此不能假设同 Key 跨扩容前后仍在同一日志。
7. 先区分可并行度与真正瓶颈；分区已足够而下游被打满时，加消费者可能只增加争抢。
8. 不代表。还需消费位点转换、应用身份、事务语义、最终追平、写入隔离与切流后对账。

## 5. 部署学习要求

K08 必须覆盖：

```text
开发：combined broker,controller
生产：3/5 Controller + 独立 Broker
制品：二进制/systemd、Docker、Kubernetes Operator/Chart
初始化：cluster.id、storage format、metadata.version
安全：首次即启 TLS/SASL/ACL
验收：controller quorum、ISR、produce/consume、滚动重启
```

Apache Kafka 官方文档明确指出 combined 模式便于小环境，但不推荐关键生产环境，因为 Controller 与 Broker 无法独立滚动和伸缩。

## 6. 官方资料

- [Apache Kafka Documentation](https://kafka.apache.org/documentation/)
- [Kafka 4.0 KRaft Operations](https://kafka.apache.org/40/operations/kraft/)
- [Apache Kafka Source](https://github.com/apache/kafka)

最终能力不是会执行 `kafka-topics.sh`，而是面对延迟、积压、选主和数据差异时，能沿 Producer、Broker Log、Replica、Consumer 和下游事务找到证据。
