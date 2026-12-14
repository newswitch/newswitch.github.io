---
title: "SQL Server 事务、锁、行版本、tempdb 与日志"
sidebar_label: "03. SQL Server 事务、锁、行版本、tempdb 与日志"
sidebar_position: 3
description: "从并发读写到 WAL 与恢复，理解隔离级别、RCSI、Snapshot、阻塞和死锁，以及 tempdb/版本存储的边界。"
tags: [SQL Server, 数据库, T-SQL]
---

# SQL Server 事务、锁、行版本、tempdb 与日志

## 1. 日志先于数据页持久化

事务修改缓冲池中的页，同时生成事务日志。WAL 要求相关日志先于脏页持久化，提交也有相应日志持久化约束。数据文件不必在每次提交时把所有修改页落盘，所以日志写延迟可以在数据盘吞吐不高时决定提交延迟。

日志是恢复链的一部分，不应通过删除 ldf 文件或反复 Shrink 解决空间问题。[事务日志](https://learn.microsoft.com/en-us/sql/relational-databases/logs/the-transaction-log-sql-server?view=sql-server-ver17)。

## 2. 隔离级别与行版本

READ COMMITTED 的行为受数据库是否启用 READ_COMMITTED_SNAPSHOT 影响：锁式读提交与基于版本的语句级读并非同一种执行路径；SNAPSHOT 事务级视图还需要对应数据库配置，并有写冲突规则。

```sql
SELECT name, is_read_committed_snapshot_on,
       snapshot_isolation_state_desc
FROM sys.databases
WHERE name = DB_NAME();
```

这是查询配置，不开启隔离选项。开启版本隔离可能改变一致性和资源消耗，需要评估应用语义及版本存储，不能作为所有阻塞的通用修复。

## 3. 锁、Latch 与等待

锁保护逻辑并发语义，Latch 保护引擎内部结构的短期访问，磁盘 I/O 等待又是另一类。看到等待并不意味着死锁：

- 阻塞链有持锁者和等待者，长事务可能放大队列。
- 死锁存在资源等待环，由检测与牺牲者回滚打破。
- 超时是客户端或服务端预算耗尽，不必然产生死锁。
- NOLOCK/READ UNCOMMITTED 可能读取不一致数据，不是免费解除所有等待的方法。

```sql
SELECT session_id, blocking_session_id, status, wait_type,
       wait_time, wait_resource
FROM sys.dm_exec_requests
WHERE session_id <> @@SPID;
```

该 DMV 需要适当的服务器监控权限，具体权限随版本而异。没有当前等待不证明过去没有阻塞；瞬时视图应与事件及时间线结合。[锁与行版本指南](https://learn.microsoft.com/en-us/sql/relational-databases/sql-server-transaction-locking-and-row-versioning-guide?view=sql-server-ver17)。

## 4. tempdb 为什么可能成为瓶颈

tempdb 承载临时对象、部分排序/哈希溢写和某些版本存储等工作。排序内存不足、长快照读和临时表高并发可能同时消耗它。启用 ADR 后，相关持久版本存储位置与语义需要按目标数据库核对，不能把全部版本数据都统一算到 tempdb。

容量、文件布局、增长策略与存储延迟共同决定表现；“按 CPU 数无限增加文件”不是调优定律。先区分页分配争用、I/O 慢、空间不足和长事务保留。[tempdb](https://learn.microsoft.com/en-us/sql/relational-databases/databases/tempdb-database?view=sql-server-ver17)。

## 5. 写事务应保持多短

在事务中等待外部 HTTP、人工输入或很慢的文件操作，会拉长锁和日志保留时间。将不必要的外部等待移出事务，按一致性要求设计 Outbox/幂等，而不是简单把所有事务拆成互不关联的小语句。

回滚一个大事务同样可能耗时；Kill 会话不是瞬间释放所有资源。先确定负责人、业务影响和恢复空间，再决定干预。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：启用 RCSI 后，是否就不需要锁？**

答：不是。行版本减少某些读写阻塞，写写竞争、Schema 锁和内部同步仍存在，还需支付版本保存与清理成本。

**问：日志满但磁盘有空间，原因可能是什么？**

答：日志不能重用可能受未完成事务、日志备份、复制或 HA 等因素限制；先查日志重用等待原因，不先删除文件。
