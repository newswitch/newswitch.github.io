---
title: "SQL Server 学习路线"
sidebar_label: "00. SQL Server 学习路线"
sidebar_position: 0
description: "从数据库引擎和部署到 T-SQL、事务、执行计划、日志恢复及高可用，建立 SQL Server 的技术主线。"
tags: [SQL Server, 数据库, T-SQL]
---

# SQL Server 学习路线

SQL Server 不是 MySQL 的另一个拼写。它拥有独立的协议、系统目录、存储引擎、优化器、事务日志与恢复机制；Windows、Linux 和容器提供的是运行环境，不改变数据库仍需正确设计和备份的事实。

本组按 SQL Server 2025（17.x）正式系列讲解，学习授权可选择符合条件的 Standard Developer 或 Enterprise Developer，二者仅用于开发与测试，不作为生产授权。具体功能和平台限制查 [2025 版本矩阵](https://learn.microsoft.com/en-us/sql/sql-server/editions-and-components-of-sql-server-2025?view=sql-server-ver17)。

## 1. 学习路径

| 阶段 | 正文 | 核心问题 |
| --- | --- | --- |
| 系统与安装 | [架构和部署](./01-架构Windows-Linux容器部署与安全连接.md) | 请求进入哪一个实例，谁拥有数据文件 |
| 查询 | [T-SQL 与执行计划](./02-TSQL表索引统计信息与执行计划.md) | 一个查询为何扫描、查找、排序或等待内存 |
| 一致性 | [事务、锁与 tempdb](./03-事务锁行版本tempdb与日志.md) | 并发读写怎样保证语义，在哪儿等待 |
| 数据安全 | [备份与恢复](./04-完整差异日志备份与时间点恢复.md) | 哪些文件和日志可以形成有效恢复链 |
| 服务连续性 | [高可用与升级](./05-AlwaysOn故障转移升级与容量.md) | 副本、选主、客户端与备份各负责什么 |
| 诊断 | [监控与排障](./06-QueryStore等待连接与故障排查.md) | 如何区分阻塞、I/O、CPU、计划回退与连接故障 |

通用关系模型、SQL 与可靠性可分别复用 MySQL/PostgreSQL 和 [数据库可靠性](../../database-reliability/00-数据库可靠性与备份恢复学习路线.md)，但具体系统表、日志和命令不混用。

## 2. 一条请求的路径

```mermaid
flowchart LR
  A["客户端 / 连接池"] --> B["TDS、TLS、登录与会话"]
  B --> C["解析、绑定、优化与计划缓存"]
  C --> D["执行器、锁 / 行版本"]
  D --> E["Buffer Pool / 数据页"]
  D --> F["事务日志：WAL"]
  E --> G["数据文件与存储"]
  F --> G
```

请求慢不一定发生在执行器：可能尚未取得连接、等待 TLS 或被锁阻塞。观察连接成功、SQL 完成、事务提交与副本确认时要分别命名。

## 3. 命令和示例的范围

本组解释步骤和命令，不安装实例、不创建数据库、不执行备份/恢复。数据库名、LSN 和输出为教学示例；恢复必须使用隔离目标和受核验备份，不覆盖现有业务数据库。

### 3.1 思考与答案 {/* #思考与答案 */}

**问：学会 MySQL 的 SQL 和备份命令，能否原样管理 SQL Server？**

答：SQL 思路可复用，但 T-SQL、事务默认行为、日志链、实例管理和 HA 都需要重学；Binlog 位置不能替代 SQL Server LSN。

**问：Developer 版功能丰富，能否直接用于正式业务？**

答：不能仅按功能决定。Developer 有非生产用途限制，应按对应授权与功能矩阵选择生产版本。
