---
title: "Debezium Resnapshot、增量补表、Offset 重置、Topic 重建、升级与迁移"
sidebar_label: "12. 重建、补表、升级与迁移"
sidebar_position: 12
description: "用可审计流程完成 Debezium 补表、重快照、Offset/Topic 重建和版本迁移。"
tags: [Debezium, Resnapshot, Migration, Recovery]
---

# Debezium Resnapshot、增量补表、Offset 重置、Topic 重建、升级与迁移

重建不是“删掉 Offset 再重启”。它会重新定义存量基线、重复范围和事件顺序，必须先选择恢复目标，再操作状态。

当前 3.7.1.Final 修复了若干重启续传、GTID、逻辑消息位置及增量快照状态问题。
因此重启后异常时，先比对精确补丁和对应修复条件，再判断是否必须重建；不能把所有续传问题都归结为 Offset 损坏。
修复客户端也不自动补回此前已缺失的数据，仍要做源端与目标端对账。
[3.7.1.Final 修复说明](https://debezium.io/releases/3.7/)。

## 1. 先选择目标

| 场景 | 优先方案 | 原因 |
| --- | --- | --- |
| 新增一张大表 | Incremental Snapshot | 不打断其他表 Streaming |
| 少量 Key 缺失 | 定向修复/补数 Topic | 影响范围最小 |
| History 完整、短时停机 | 从 Offset 续跑 | 保持连续位置 |
| 源日志已过期 | 恢复日志备份或重建基线 | 原 Offset 已不可读 |
| 目标 Topic 契约彻底变化 | 新 Topic 并行迁移 | 可验证、易回滚 |

## 2. 变更前证据包

保存 Connector/Worker 版本与配置、Source Offset、Schema History、源端最早/当前日志位置、Topic 分区和 Schema、下游消费组位置、关键表行数与校验结果。没有这些证据，就无法量化丢失和重复。

## 3. 安全重建流程

1. 停止写入不是默认要求，但要记录重建期间的增量边界；
2. 在新 Connector 名称和新 Topic Prefix 上做并行验证；
3. 完成一致快照并追平 Streaming；
4. 按主键分片比较行数、哈希和关键聚合；
5. 暂停下游写入，记录双边水位并切换；
6. 保留旧链路到观察期结束，再按审批清理。

直接复用旧 Topic 可能把 `op=r` 与旧增量混在一起；新 Topic 更便于对账和回滚。

### 3.1 新旧链路并行，不等于事件可以混合落地

假设旧链路已经写入订单 7 的版本 12，新链路快照却读到版本 11。如果把两路消息无条件按到达顺序 Upsert，同一个旧值可能覆盖新值。需要隔离目标、使用可比较的业务/源版本，或在明确一致边界上切换；不同 Connector 的时间戳和两个 Kafka Topic Offset 不构成天然全局顺序。

并行验证应为新 Connector 配置独立身份和必要的复制资源：例如 MySQL server ID、PostgreSQL Replication Slot/Publication 的选择，要按 Connector 要求避免争用。新名称、新 Prefix 也不保证所有内部状态自动隔离，必须核对 Offset 身份和 Schema History 配置。

切换时选一个可验证边界：暂停目标发布、记录旧链路已生效范围，确认新链路覆盖并追到该范围，再发布新目标。允许上游继续写时需要持续追赶与去重协议；若业务无法提供可比较版本，短暂停写建立切换屏障可能更简单，但会牺牲可用窗口。

## 4. Offset 重置边界

先确认 Source Partition 的身份字段。仅修改 Offset 而不匹配 Schema History，会在旧日志位置使用错误表结构。任何人工 Offset 操作都必须在支持的 API/工具下完成，保留前后值，并证明目标日志仍存在。

## 5. 升级

检查 Debezium、Kafka Connect、JDK、Converter、数据库和 Operator 兼容矩阵；阅读行为变更与弃用参数；用生产配置副本重放样本；先升级非关键 Connector。回滚条件不仅是进程失败，也包括 Schema 改变、Lag 失控和异常重放。

## 6. 完成标准

来源位置持续推进；重建期间没有不可解释的日志缺口；新旧目标对账达到阈值；消费者处理重复仍幂等；旧状态可在观察期内恢复。只有这五项同时满足才可关闭变更。

参考：[Debezium Signalling](https://debezium.io/documentation/reference/stable/configuration/signalling.html)、[Debezium Releases](https://debezium.io/releases/)。
