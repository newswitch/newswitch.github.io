---
title: "SQL、TiKV、PD、Region 与 Raft 数据路径"
sidebar_label: "01. SQL、TiKV、PD、Region 与 Raft 数据路径"
sidebar_position: 1
description: "把一条 SQL 拆解为优化执行、KV 编码、Region 路由和 Raft 复制，理解 TiDB 各组件与故障边界。"
tags: [TiDB, TiKV, PD, Region, Raft]
---

# SQL、TiKV、PD、Region 与 Raft 数据路径

单机数据库的表、索引、事务与日志，在 TiDB 中没有消失，而是分布到了不同角色。一条简单的 `UPDATE` 可能涉及记录 Key、多个索引 Key 和多组复制日志；先理解这些对象，才能解释网络往返和分布式开销。

## 1. 核心组件怎么分工

```mermaid
flowchart TB
  C[MySQL 协议客户端] --> T[TiDB SQL 解析优化与执行]
  T -. 时间戳和路由信息 .-> P[PD 集群]
  T --> R1[Region A 的 TiKV Leader]
  T --> R2[Region B 的 TiKV Leader]
  R1 --> F1[Region A 的 TiKV Followers]
  R2 --> F2[Region B 的 TiKV Followers]
  R1 -. 列式副本复制 .-> A[可选 TiFlash]
  R2 -. 列式副本复制 .-> A
```

TiDB Server 是 SQL 层，负责连接、解析、优化、执行和事务协调；TiKV 是事务型 KV 存储；PD 是 Placement Driver，维护集群元信息、调度等能力，并在本组常见部署中提供全局时间戳服务。PD 不转发每一行数据，也不是所有 SQL 必经的数据代理。[架构](https://docs.pingcap.com/tidb/stable/tidb-architecture/)

一个客户端连接建立在某个 TiDB 实例上，事务和会话仍有状态。增加 TiDB 副本可以扩展 SQL 层，但不能无损搬迁已有连接中的临时状态；实例失效后应用要重新连接并处理未确定的事务结果。

## 2. 表与索引怎样变成 KV

可以把记录 Key 粗略理解为“表标识 + 行标识”，索引 Key 粗略理解为“表/索引标识 + 索引值 + 必要的行定位信息”。这只是逻辑示意，不是可手工修改存储文件的二进制格式。

更新一个带二级索引的字段，不只是改一份行记录，还可能删除旧索引项、写入新索引项。索引越多，存储、网络、事务锁和复制负担通常越高。用覆盖索引减少读取成本，也要衡量写入放大。[存储模型](https://docs.pingcap.com/tidb/stable/tidb-storage/)

## 3. Region 不是一张表

Region 是连续 Key 范围的分片单位，可以拆分、合并和迁移。一个大表通常跨多个 Region，表记录和索引也可能落到不同范围；不能按“一个 Region 等于一个业务表”分配机器。

每个 Region 有自己的 Raft 组。TiKV 进程承载许多不同 Region 的副本，可能同时是一些 Region 的 Leader、另一些 Region 的 Follower。因此“这台 TiKV 是主库”不是准确描述，Leader 是以 Region 为单位分布的。

Leader 处理相关请求并组织复制；满足协议要求的多数派确认后推进提交。三个投票副本的多数派是两个，但跨 Region 的事务仍需事务协议协调：**单个 Raft 组的复制一致性不等于跨分片事务已经提交**。

## 4. 查询怎样找到数据

TiDB 根据 Key 范围定位 Region，缓存路由，并把 KV 请求发送到对应存储节点。Region 分裂、Leader 转移或节点变化后，旧路由可能失效，客户端需要更新并重试。

部分过滤、聚合可下推到存储计算，减少返回 SQL 层的数据。选择性很差的扫描仍可能触及大量 Region；大量小请求也会积累 RPC 开销，不能用“集群节点多”推导任意查询都快。

## 5. 故障域比副本数量更重要

假设三份副本都放在一个机架，失去这个机架仍可能同时失去多数派。部署需要将拓扑标签和放置策略落实到实际主机、机架、可用区；配置三个 Pod 却落在同一节点，不是三个独立故障域。

PD 集群的多数派与每个 Region 的多数派是不同集合。PD 故障可能影响时间戳分配、元信息和调度，TiKV Region 丢失多数派可能影响相应范围的数据访问。排障必须说明失效的是哪一组，而不是统称“Raft 坏了”。

跨可用区布局还要预算网络时延和带宽。强一致复制需要支付通信成本，高可用目标和事务延迟需要一起设计。

## 6. 理解检查与答案

**问题：PD 是否像数据库代理一样转发所有行数据？**

答案：不是。它主要提供元信息、时间戳和调度等控制能力，数据请求主要在 TiDB 与存储节点之间流动。

**问题：一台 TiKV 能同时是 Leader 和 Follower 吗？**

答案：可以，角色属于不同 Region 的 Raft 组。同一个进程可以承载许多不同角色的 Region 副本。

**问题：一个 Region 写入多数派成功，跨 Region 事务就完成了吗？**

答案：没有。Raft 处理分片复制，事务协议负责跨 Key/Region 的原子性，必须分别判断其状态。
