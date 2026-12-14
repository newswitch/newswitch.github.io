---
title: "TiDB 学习路线"
sidebar_label: "00. TiDB 学习路线"
sidebar_position: 0
description: "从分布式 SQL 与 KV 存储，学习 TiDB 事务、部署、索引、TiFlash、监控、备份恢复和迁移。"
tags: [TiDB, TiKV, PD, 分布式数据库, 学习路线]
---

# TiDB 学习路线

TiDB 是兼容 MySQL 协议的分布式 SQL 数据库。它把 SQL 处理、数据存储和集群调度分开，通过 TiKV 保存事务数据，通过可选的 TiFlash 加速分析查询。理解它的关键，是解释一条 SQL 怎样变成多个 KV 请求，以及跨节点仍如何保持事务语义。

## 1. 学习顺序

| 顺序 | 文章 | 主要问题 |
| --- | --- | --- |
| 1 | [架构与数据路径](./01-SQL-TiKV-PD-Region与Raft数据路径.md) | TiDB、TiKV、PD、Region 和 Raft 分别负责什么 |
| 2 | [事务与隔离](./02-TSO-MVCC分布式事务与锁.md) | 时间戳、版本、锁和提交怎样配合 |
| 3 | [部署与维护入口](./03-TiUP部署拓扑安全与集群维护.md) | 本机学习、多机部署、Kubernetes 与故障域有什么不同 |
| 4 | [SQL 与索引](./04-MySQL兼容表设计索引与执行计划.md) | MySQL 经验哪些能复用，哪些必须重新验证 |
| 5 | [HTAP 与 TiFlash](./05-TiFlash列存MPP与HTAP资源隔离.md) | 列式副本为何异步复制但仍能一致读取 |
| 6 | [容量与排障](./06-监控容量热点慢SQL与故障排查.md) | 怎么区分 SQL、热点、事务、磁盘和调度瓶颈 |
| 7 | [备份恢复](./07-BR快照日志备份PITR与恢复验证.md) | 快照、日志、GC 与恢复目标有什么关系 |
| 8 | [迁移与 CDC](./08-MySQL迁移DM-Lightning与TiCDC.md) | 如何导入、追增量、校验、切换与继续分发变更 |

SQL 基础可先阅读 [MySQL](../mysql/00-MySQL从零到精通学习路线.md)，备份目标和故障域先阅读[数据库可靠性](../../database-reliability/00-数据库可靠性与备份恢复学习路线.md)。不要把 TiDB 理解成“多台 MySQL 加一层分库分表代理”。

## 2. 正式版本基线

本组采用 **TiDB Self-Managed 8.5.8 LTS**，复核日期为 2026-12-10。官方发布记录标注该版本发布于 2026-08-27。TiDB Cloud 的产品功能、预览能力与自建 8.5 不完全相同；开发分支和 Beta 不作为本组默认部署版本。[正式发布记录](https://docs.pingcap.com/releases/tidb-self-managed/)

部署时同时记录 TiDB、TiKV、PD、TiFlash、TiUP 和备份/迁移工具版本。文档页面的 `stable` 可能随时间移动，应将版本和配置归档，不能仅保存一个会变化的网页链接。

## 3. 学到什么程度才算理解

能解释一次写入经过哪组 Region 的多数派；能区分 SI 与 MySQL InnoDB RR；能说明扩容为何不能立刻消除单 Key 热点；能验证备份与连续日志覆盖恢复点，并说明 MySQL 协议兼容为什么不保证业务迁移零改动。

`examples/data-systems/tidb/` 提供多机拓扑和 SQL 学习样例，仅适用于独立学习环境，不是已经加固和压测过的生产模板。
