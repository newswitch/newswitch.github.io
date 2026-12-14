---
title: "Redpanda 学习路线"
sidebar_label: "00. Redpanda 学习路线"
sidebar_position: 0
description: "从 Kafka 协议兼容和 Raft 日志到部署、rpk、消费语义、分层存储与恢复，理解 Redpanda。"
tags: [Redpanda, Kafka, 消息系统]
---

# Redpanda 学习路线

Redpanda 提供 Kafka 协议生态兼容的事件流平台，但实现并不是把 Kafka Broker 换个名字。它的线程/核模型、Raft、管理 API、数据和恢复流程需要独立学习。

本组按 26.3 正式系列文档，功能、授权与升级条件依当前发行说明核对；不把 Enterprise/Cloud 能力或示例开发模式当成全部自建部署默认。[发行说明](https://docs.redpanda.com/streaming/current/reference/releases/redpanda/)、[架构](https://docs.redpanda.com/streaming/current/get-started/architecture/)。

## 1. 阅读顺序

[分区、Raft 与执行](./01-线程核分区Raft与生产消费路径.md) → [部署、安全与 rpk](./02-部署CPU磁盘TLS权限与rpk.md) → [消费、事务与兼容](./03-Offset幂等事务Schema与Kafka兼容.md) → [分层存储、恢复和排障](./04-TieredStorage恢复升级容量与排障.md)。

Kafka 的日志/消费者基础复用 [Kafka 主线](../kafka/00-Kafka从零到精通学习路线.md)，不重写同一套通用概念；本文不启动 Broker、生产消息、提交 Offset 或测试切换。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：Kafka 客户端可以连接，是否说明所有 Kafka 插件和管理行为完全兼容？**

答：不能，协议/API 版本、客户端特性、认证和管理实现需要查支持矩阵并验证。

**问：Redpanda 是否必须部署 ZooKeeper 才能选主？**

答：不是，其内部共识与管理架构有自己的实现，不能照搬旧 Kafka 的控制面依赖。
