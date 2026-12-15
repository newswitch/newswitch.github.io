---
title: "SQL Server Always On、故障转移、升级与容量"
sidebar_label: "05. SQL Server Always On、故障转移、升级与容量"
sidebar_position: 5
description: "区分可用性组和故障转移群集实例，解释同步提交、客户端重连、备份及平台仲裁边界。"
tags: [SQL Server, 数据库, T-SQL]
---

# SQL Server Always On、故障转移、升级与容量

## 1. 高可用先问保护什么

Always On Availability Groups（AG，可用性组）复制数据库级数据，Failover Cluster Instance（FCI，故障转移群集实例）主要提供实例级故障转移，往往依赖相应共享存储与集群机制。两者故障域、登录/作业处理、存储依赖及平台支持不同。

Always On 是功能集合，不是一项可以自动解决所有故障的单一开关。版本/授权、Windows WSFC 或 Linux Pacemaker 的受支持组合要分别核对。[Always On 概览](https://learn.microsoft.com/en-us/sql/database-engine/availability-groups/windows/overview-of-always-on-availability-groups-sql-server?view=sql-server-ver17)、[Linux HA](https://learn.microsoft.com/en-us/sql/linux/sql-server-linux-ha-basics?view=sql-server-ver17)。

## 2. 同步提交与异步提交

同步提交会等待相应同步副本按协议完成日志持久化确认；异步提交减少远端等待，但灾难切换时可能缺失尚未到达的日志。同步并不意味着无业务中断：故障检测、仲裁、角色变化、恢复与客户端重连仍消耗时间。

不要把“两个数据库状态都是在线”当成同步完成证据；需要检查副本角色、同步状态、发送/重做队列和错误。

### 2.1 用日志队列区分“还没发送”与“尚未重做”

在已配置 AG 的 SQL Server 实例上，可由获授权的监控角色只读查询：

```sql
SELECT DB_NAME(database_id) AS database_name,
       is_local, synchronization_state_desc,
       synchronization_health_desc,
       log_send_queue_size, redo_queue_size
FROM sys.dm_hadr_database_replica_states;
```

以下是教学示意，不是现场数据；主/次副本可见行和部分列的可用性不同，远端状态也可能滞后：

```text
database_name  is_local  synchronization_state_desc  health   send_KB  redo_KB
orders         0         SYNCHRONIZING               HEALTHY  102400   2048
```

`log_send_queue_size` 表示尚未发送的日志量，`redo_queue_size` 表示已在次副本日志中、但尚未重做的量，单位 KB；后者不是“还没复制”。持续发送积压与持续重做积压应分别关联网络/发送路径和次副本执行能力。单次大小不能精确推出 RPO 秒数，更不能用 HEALTHY 一列替代故障转移资格检查。[DMV 字段、可见范围与权限](https://learn.microsoft.com/en-us/sql/relational-databases/system-dynamic-management-objects/sys-dm-hadr-database-replica-states-transact-sql?view=sql-server-ver17)。

## 3. 客户端也参与可用性

监听器/DNS 指向的是接入方式，不会让已断开的事务自动成功。客户端要区分查询可重试、写入结果未知、连接池失效和业务幂等。故障前发送的写入若超时，不能默认未提交；重新执行可能造成重复。

跨子网配置、连接超时和驱动选项按实际监听器和网络设计核对。健康检查通了，不等于已有会话不受切换影响。

## 4. 数据库之外的状态

| 状态 | 风险 | 需要管理的对象 |
| --- | --- | --- |
| 登录与权限 | 连接到新主后无法登录或用户不匹配 | 登录、身份映射与授权 |
| 作业与维护 | 新主没有任务或两边重复执行 | 调度、主角色判断与幂等 |
| 证书与密钥 | 恢复或连接失败 | TLS、TDE/备份加密材料 |
| 外部副作用 | 数据回退但消息/扣款未回退 | Outbox、幂等键、对账 |

AG 不是配置和所有实例级对象自动全复制的证明。数据库误删也可能传播至副本，因此备份独立设计。

## 5. 升级和回退

先确认受支持升级路径、兼容性级别、驱动与功能，再预留迁移与回退容量。引擎二进制降级、数据库文件格式、兼容性级别是不同概念；调回 compatibility_level 不等于让新版数据库能被旧版引擎打开。

滚动升级也要按 AG 混合版本限制执行，不能长期维持任意跨版本复制。[升级可用性组](https://learn.microsoft.com/en-us/sql/database-engine/availability-groups/windows/upgrading-always-on-availability-group-replica-instances?view=sql-server-ver17)。

容量预算覆盖主/副本数据、日志、重做积压、tempdb、备份、恢复临时空间和增长余量。三份副本不是只有一份业务数据大小；日志队列在异常期间还会扩大。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：同步副本正常，为什么仍然需要备份？**

答：它主要保护节点故障与部分数据持久化风险，合法的误删/错误更新可以同步传播；备份提供独立时间点与故障域。

**问：升级后把兼容性级别调回旧值，是否就是完整回滚？**

答：不是。它影响部分查询和行为兼容，不恢复旧文件格式或外部状态；回滚必须有受支持的迁移/恢复路径。
