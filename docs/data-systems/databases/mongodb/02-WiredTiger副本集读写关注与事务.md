---
title: "MongoDB WiredTiger、副本集、读写关注与事务"
sidebar_label: "02. MongoDB WiredTiger、副本集、读写关注与事务"
sidebar_position: 2
description: "区分缓存、Journal、检查点、Oplog、选主和读写关注，解释事务重试与超时结果未知。"
tags: [MongoDB, 数据库, 运维]
---

# MongoDB WiredTiger、副本集、读写关注与事务

## 1. 存储与复制是两条链

WiredTiger 管理页、缓存、检查点和相应日志机制；副本集通过 Oplog 复制逻辑操作并维护主从角色。Journal 不是 Oplog，检查点也不是独立备份。副本集复制正常，不证明对象已经存在于一份离线可恢复备份。

一次写入先通过权限与路由，在主节点执行，再按读写关注的约定决定何时向客户端确认。具体持久化与复制确认不能只用“写到内存”或“写到三台”概括。[存储引擎](https://www.mongodb.com/docs/manual/core/wiredtiger/)、[副本集](https://www.mongodb.com/docs/manual/replication/)。

## 2. Write Concern 与 Read Concern

w:1 和 w:"majority" 等待的确认范围不同，journal 选项与多数派持久化默认又要结合部署配置判断。仲裁节点不保存完整业务数据，不能把它视为第三份数据副本。

readPreference 决定候选节点选择；readConcern 决定读取一致性语义。选择 secondary 不等于自动获得最新数据；选择 majority 也不等于所有操作都线性一致。[写关注](https://www.mongodb.com/docs/manual/core/replica-set-write-concern/)、[读关注](https://www.mongodb.com/docs/manual/reference/read-concern/)。

| 配置层 | 回答的问题 |
| --- | --- |
| readPreference | 允许选择哪些角色/节点 |
| readConcern | 什么版本的数据可以读取 |
| writeConcern | 需要怎样的写入确认 |
| Session / causal consistency | 相关操作之间怎样维持因果顺序 |

## 3. 选主期间客户端发生什么

驱动监测拓扑与主节点，故障时可能经历服务器选择等待、旧连接失效与重连。至少记录 serverSelectionTimeoutMS、连接/套接字超时和业务总超时，它们不是一个参数。

写入超时可能发生在服务端已提交但确认未到达之后。重试写和事务重试由驱动及操作类型决定，不能从“支持 retryable writes”推出任意 HTTP 业务都恰好执行一次。

## 4. 事务不是免费的默认包装

单文档更新具有相应原子性，多文档事务用于确有跨文档一致性要求的场景。长事务会保留资源并影响版本清理；事务里等待外部 API 会放大锁、超时与回滚成本。

驱动事务 API 通常需要处理可重试标签和提交结果未知等不同错误。外部扣款、发消息等副作用不能随着数据库事务回滚自动撤销，应使用 Outbox、业务幂等键或补偿机制。[事务](https://www.mongodb.com/docs/manual/core/transactions/)。

## 5. 只读查看拓扑

```javascript
db.hello();
rs.status();
```

hello 提供当前连接节点的角色/拓扑信息，rs.status 提供副本状态；后者需要适当权限并仅适用于相应副本集上下文。示例中的 PRIMARY、SECONDARY 只说明角色，不能单凭角色证明复制延迟和多数派可写。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：两个数据节点加一个 Arbiter，是否等于三份可恢复数据？**

答：不是，仲裁节点不保存一份完整业务数据；故障容忍、写关注和备份要按真实数据成员评估。

**问：写超时后为什么不能直接再插入一次不同 _id 的记录？**

答：第一次可能已成功，再插入新 _id 会形成重复业务事实；应通过稳定业务键、驱动重试契约和状态查询确认。
