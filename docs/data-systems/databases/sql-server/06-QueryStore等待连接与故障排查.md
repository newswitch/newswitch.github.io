---
title: "SQL Server Query Store、等待、连接与故障排查"
sidebar_label: "06. SQL Server Query Store、等待、连接与故障排查"
sidebar_position: 6
description: "以请求分层、Query Store 和等待证据定位连接慢、阻塞、计划回退、日志写入和资源授权问题。"
tags: [SQL Server, 数据库, T-SQL]
---

# SQL Server Query Store、等待、连接与故障排查

## 1. 先定位请求停在哪里

连接池等待、DNS、TCP、TLS、登录、数据库切换、编译、执行、提交和结果读取是不同阶段。应用总耗时是它们的组合；数据库 SQL 很快不证明请求全链路很快。

先从应用记录目标实例、数据库、请求时间、超时阶段和 Trace ID，再看引擎。查询全文、参数和计划可能包含敏感信息，采集要限范围、脱敏。

## 2. DMV 是当前视图，不是完整历史

```sql
SELECT session_id, status, command, blocking_session_id,
       wait_type, wait_time, cpu_time, total_elapsed_time,
       logical_reads, reads, writes
FROM sys.dm_exec_requests
WHERE session_id <> @@SPID;
SELECT name, log_reuse_wait_desc FROM sys.databases;
```

第一条查询的合成字段摘录：

```text
session_id  status     blocking_session_id  wait_type  wait_time  cpu_time  total_elapsed_time
61          suspended  54                   LCK_M_S    2400       8         2450
```

该请求在采样时等待共享锁，wait_time、cpu_time、total_elapsed_time 的口径不同，单位为相应 DMV 定义的毫秒。先追会话 54 的事务与执行路径，不凭这一行宣布数据库 CPU 不足，更不能直接 KILL 54；阻塞者可能承担关键事务，终止还会引发回滚。一次快照也不能代替整段等待分布。

前者关联正在执行请求的等待与资源，后者帮助解释日志重用为什么受阻。字段单位与累计范围需按 DMV 文档核对，监控身份只获必要权限。[sys.dm_exec_requests](https://learn.microsoft.com/en-us/sql/relational-databases/system-dynamic-management-views/sys-dm-exec-requests-transact-sql?view=sql-server-ver17)。

教学片段：

```text
session_id blocking_session_id wait_type     cpu_time total_elapsed_time
84         72                  LCK_M_X      12       18000
```

它支持“84 当前在等待相关锁，72 是阻塞者”的判断，不证明 72 必须立即杀掉，也不证明最初是谁引发了长事务。

## 3. Query Store 解决什么

Query Store 保存查询、计划与运行统计的历史，用来比较计划变化、耗时和资源趋势。它不是逐请求完整 Trace，也不是越大越好；捕获模式、保留、空间上限及清理都需要预算。

```sql
SELECT actual_state_desc, desired_state_desc,
       current_storage_size_mb, max_storage_size_mb,
       readonly_reason
FROM sys.database_query_store_options;
```

期望状态和实际状态分开看，空间或其他条件可能使其进入只读。查询计划强制只能针对有证据的退化，不能替代统计信息、索引和业务谓词修复。[Query Store](https://learn.microsoft.com/en-us/sql/relational-databases/performance/monitoring-performance-by-using-the-query-store?view=sql-server-ver17)。

## 4. 常见等待的证据链

| 方向 | 可能机制 | 要补的证据 |
| --- | --- | --- |
| 锁等待 | 长事务、热点、访问顺序 | 阻塞链、事务起点、对象和应用逻辑 |
| WRITELOG | 日志持久化延迟 | 提交频率、日志盘延迟、HA 确认 |
| PAGEIOLATCH | 数据页 I/O | 缓存命中、查询读量、数据盘性能 |
| RESOURCE_SEMAPHORE | 内存授权等待 | 并发、估算行数、排序/哈希及溢写 |
| CPU/调度 | 计算或并行压力 | 可运行任务、CPU、计划与并发 |
| 网络结果读取 | 客户端慢/大结果 | 返回量、客户端消费和链路 |

等待名指示等待类别，不自动等于唯一根因；例如数据页等待可能来自低效扫描，不一定是磁盘硬件坏。

## 5. 干预前后如何验证

保留基线与时间窗口，每次只改变可归因的一项：查询、索引、计划或资源。比较正确性、P95/P99、吞吐、CPU、逻辑读、日志和空间；计划缓存清空会影响全实例，不作为默认第一步。慢 SQL、阻塞和不稳定计划需要不同修复。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：CPU 只有 20%，数据库为何仍慢？**

答：可能在等锁、I/O、内存授权、连接或客户端读取；先看等待与请求路径，而不是仅增加 CPU。

**问：一个等待类型占比很高，能直接据此采购更快磁盘吗？**

答：不能。还需区分工作量增加、查询低效、缓存和存储本身退化，并以固定负载和延迟证据验证。
