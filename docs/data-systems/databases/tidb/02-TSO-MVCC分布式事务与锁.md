---
title: "TSO、MVCC、分布式事务与锁"
sidebar_label: "02. TSO、MVCC、分布式事务与锁"
sidebar_position: 2
description: "理解 TiDB 的时间戳、快照版本、两阶段提交、悲观与乐观事务、SI、写偏斜和超时后的不确定结果。"
tags: [TiDB, MVCC, 事务, TSO, 锁]
---

# TSO、MVCC、分布式事务与锁

分布式事务需要回答两个问题：一次读取应看到哪个版本，一次多 Key 写入何时算整体提交。TiDB 用时间戳和多版本组织可见性，再通过事务协议协调写入，不能把它简化成“多个节点同时执行 COMMIT”。

## 1. start_ts、commit_ts 与快照

TSO 是 Timestamp Oracle，提供有序、唯一的时间戳。`start_ts` 标识事务开始和快照，成功提交还会获得对应的提交时间。应用不应自行用服务器秒表替代这些时间戳。[TSO](https://docs.pingcap.com/tidb/stable/tso/)

下面是合成的逻辑时序，数字只表示顺序，不是真实 TSO 编码：

```text
Key x 的已提交版本：commit_ts=80 → 余额 100
                      commit_ts=120 → 余额 90
事务 A 的快照：start_ts=100 → 读取余额 100
事务 B 的快照：start_ts=130 → 读取余额 90
```

MVCC 让不同快照看到不同的已提交版本。正在写入但未完成提交的数据还涉及锁检查与事务状态解析，不能只用“选时间戳最大的一行”实现真实存储引擎。

## 2. 两阶段提交解决跨 Key 原子性

以基础的乐观事务 2PC 为模型：事务先读取和暂存修改；Prewrite 阶段检查冲突并写入锁/待提交信息；之后取得提交时间，提交 Primary，并推进 Secondary 的提交或后续解析。Primary 状态帮助判断事务最终结果。[乐观事务](https://docs.pingcap.com/tidb/stable/optimistic-transaction/)

```mermaid
sequenceDiagram
  participant T as TiDB 事务协调
  participant P as Primary 所在存储
  participant S as Secondary 所在存储
  T->>P: Prewrite 与冲突检查
  T->>S: Prewrite 与冲突检查
  T->>P: Commit Primary
  T->>S: 提交或后续状态解析
```

实际系统还包含 Async Commit、1PC 等优化路径，其触发条件和开关要按版本确认。理解基础协议有助于解释锁解析与不确定结果，但不能把每个真实事务的网络往返都固定画成同样四步。

## 3. 乐观与悲观模式

乐观事务主要在提交前检查冲突，适合冲突较少的情况；悲观事务对需要修改的数据较早加锁，可以把冲突暴露到执行阶段。悲观不代表无死锁，乐观也不代表无等待。

```sql
SHOW VARIABLES LIKE 'tidb_txn_mode';
SHOW VARIABLES LIKE 'transaction_isolation';
BEGIN PESSIMISTIC;
SELECT balance FROM learning_tidb.accounts WHERE id = 1 FOR UPDATE;
ROLLBACK;
```

示例需要先建立学习表。`FOR UPDATE` 是当前读的锁定行为，不应套用普通快照读的重复读取直觉。锁持有时间、操作顺序、事务大小和跨 Region 数量都会影响等待。[悲观事务](https://docs.pingcap.com/tidb/stable/pessimistic-transaction/)

## 4. REPEATABLE-READ 名称相同，语义不等同

TiDB 为兼容性把 Snapshot Isolation（SI）对外标为 `REPEATABLE-READ`，但它不等同于 MySQL InnoDB RR，也不等同于串行化隔离。不要依赖 MySQL 的 Gap Lock 或 Next-Key Lock 经验推导 TiDB 行为。[隔离级别](https://docs.pingcap.com/tidb/stable/transaction-isolation-levels/)

例如两位医生各自看到“还有另一人在值班”，然后分别修改自己的不同记录为离岗，若缺少共同约束或锁定设计，SI 下可能出现写偏斜。两个事务没有修改同一行，并不能保证跨行业务规则始终成立。

应把业务不变量落实成可验证的约束、受控的共同锁定对象或适合的并发控制方案，而不是只把会话隔离名称设为 RR。

## 5. 超时不代表未提交

客户端等待 COMMIT 时连接断开，可能发生在服务端已经提交之后。盲目重放转账会重复扣款。应用应使用业务幂等键、状态查询和明确的补偿设计，区分可重试冲突、事务回滚与结果未知。

重试通常应重新开始一个完整业务事务，重新读取前提，并限制次数、退避与总时长。不能只重放失败的最后一句 SQL，也不能让框架自动重试掩盖业务状态变化。

## 6. GC 与长事务

旧版本需要保留一段时间，供活跃快照、备份和复制等使用。GC 安全点与服务保护信息决定哪些历史可以回收。长期事务或异常复制任务可能扩大历史版本占用；已经被 GC 清理的历史不能再通过旧时间戳读回。[GC](https://docs.pingcap.com/tidb/stable/garbage-collection-overview/)

## 7. 理解检查与答案

**问题：TiDB 的 RR 能直接等同于 InnoDB 的 RR 吗？**

答案：不能，TiDB 采用 SI，并发写入、当前读、写偏斜和范围锁等行为要单独验证，不能只看相同名称。

**问题：客户端 COMMIT 超时，可以直接重试转账吗？**

答案：不可以先假定失败。提交结果可能未知，应通过业务幂等键和状态查询确认，再执行受控重试或补偿。

**问题：悲观事务是否消除了死锁？**

答案：没有。不同事务以相反顺序持有多个锁仍可能死锁，应统一访问顺序、缩短事务并处理回滚重试。
