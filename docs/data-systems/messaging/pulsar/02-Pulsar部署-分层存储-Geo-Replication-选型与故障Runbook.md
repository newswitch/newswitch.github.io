---
title: "Pulsar 部署、分层存储、Geo-Replication、选型与故障 Runbook"
sidebar_label: "02. 生产部署与故障 Runbook"
sidebar_position: 2
description: "掌握 Pulsar 生产拓扑、容量、安全、分层存储、跨地域复制和故障定位。"
tags: [Pulsar, Deployment, Tiered Storage, Geo Replication]
---

# Pulsar 部署、分层存储、Geo-Replication、选型与故障 Runbook

指标名称、预计算速率、Entry/Message 与订阅告警边界见[核心监控指标采集与告警](./03-Pulsar核心监控指标采集与告警.md)。

## 1. 生产拓扑

Broker 无状态但依赖 Metadata Store 与 BookKeeper；Bookie 使用独立 Journal 与 Ledger 磁盘并开启机架/可用区感知；Metadata Store 使用奇数节点保持多数派。Kubernetes 部署还要给 Bookie 稳定 PV、反亲和和可控滚动策略。

不要把 Bookie 的高吞吐 Ledger 和低延迟 Journal 随意放在同一受限云盘上；通过磁盘延迟和故障实验验证，而不是只看规格表。

## 2. 容量模型

入口带宽 `W` 经过副本后，Bookie 总写入至少近似 `W × Write Quorum`，再加 Journal、索引和恢复流量。存储按入口速率、保留时长、副本、压缩率与 Backlog 峰值估算。Broker 主要看连接、消息率、协议处理、缓存和分发带宽。

## 3. 分层存储与跨地域

Tiered Storage 把关闭 Ledger 卸载到对象存储，降低热盘成本，但历史读取受对象存储延迟、带宽和 API 影响。Geo-Replication 在集群间异步复制消息，提供地域容灾，不等于零 RPO；还要同步 Tenant/Namespace/Schema 等管理配置。

### 3.1 本地成功、异地到达、异地消费是三个进度

消息在 A 集群持久化并确认，不代表 B 已经收到。A 的 Replicator 继续异步发送，链路中断会在 A 积累复制 Backlog；若 A 在复制完成前永久丢失，B 可能缺少已向生产者确认的数据。因此 RPO 要看复制水位与落后时间，不能只看本地 Broker 存活。

同名 Subscription 在两个集群也不能直接理解成同一游标。复制消息、配置订阅状态复制、消费者业务去重分别解决不同问题；切换时即使订阅进度已传播，外部数据库提交与 ACK 之间仍可能造成重复。[4.2 系列 Geo-Replication](https://pulsar.apache.org/docs/4.2.x/administration-geo/)。

已 Offload 的关闭 Ledger 仍是 Topic 历史的一部分，只是字节读取转向对象存储；对象存储凭据或网络失效时，新消息可能正常，而回放历史失败。排障要按消息所在的 Ledger/层次区分，不应看到热写入正常就认定所有数据可读。

## 4. 安全与升级

启用 TLS、Authentication、Authorization；按 Tenant/Namespace 最小授权；管理 API 与数据面分离。升级按 Metadata、Bookie、Broker 的兼容文档滚动，确保写入 Quorum 和 Broker 容量在任一节点下线时仍够用。

## 5. Runbook

```text
生产延迟升高
→ Broker是否有连接/CPU/GC瓶颈？
→ BookKeeper add_entry延迟是否升高？
→ 是否出现缺Bookie/只读/磁盘满？
→ Metadata操作是否超时？
→ 网络与机架是否形成慢Quorum？
```

消费积压先比较 Publish 与 Dispatch Rate，再检查 Consumer、Subscription 类型和 Unacked/Redelivery。Broker 失败后 Topic 迁移需要时间；若无法迁移，检查 Ownership 和 Metadata，不要直接删除 Ledger 元数据。

## 6. 选型结论

多租户、海量 Topic、计算存储分离和跨地域是核心需求，且团队能运维 BookKeeper 时可重点评估 Pulsar；若 Kafka 生态、Connector 和团队经验更关键，Kafka 通常风险更低。

参考：[Tiered Storage（4.2）](https://pulsar.apache.org/docs/4.2.x/tiered-storage-overview/)、[Geo-replication（4.2）](https://pulsar.apache.org/docs/4.2.x/administration-geo/)。部署参数应与实际正式版本匹配，不以 `next` 开发文档作为生产基线。
