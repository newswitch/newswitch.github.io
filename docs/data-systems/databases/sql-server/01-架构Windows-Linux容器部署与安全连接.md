---
title: "SQL Server 架构、Windows、Linux、容器部署与安全连接"
sidebar_label: "01. SQL Server 架构、Windows、Linux、容器部署与安全连接"
sidebar_position: 1
description: "说明实例、数据库、文件和登录边界，给出不同运行环境的部署步骤与只读验收命令，避免弱化 TLS。"
tags: [SQL Server, 数据库, T-SQL]
---

# SQL Server 架构、Windows、Linux、容器部署与安全连接

## 1. 实例和数据库

一个数据库引擎实例管理多个数据库。数据文件保存页与对象，事务日志保存恢复所需日志；master、model、msdb 和 tempdb 有各自系统职责。数据库文件不等于完整运行环境：登录、作业、证书、密钥和外部依赖也需要管理。

Windows 默认/命名实例、Linux 实例和容器实例在部署路径上不同。实例名、数据库名、DNS 名和实际监听端口是四个坐标，不把“连接 localhost”当成可以复用的生产地址。[数据库文件](https://learn.microsoft.com/en-us/sql/relational-databases/databases/database-files-and-filegroups?view=sql-server-ver17)。

## 2. 三种部署方式的步骤

| 方式 | 安装与配置步骤 | 需要持久化的对象 |
| --- | --- | --- |
| Windows 服务 | 核对系统/授权，安装引擎，选择服务身份/排序规则/目录，配置端口与证书，授权业务登录 | 数据/日志/备份、密钥与实例级配置 |
| Linux 包 | 核对受支持发行版和仓库，安装固定版本 mssql-server，运行 mssql-conf setup，配置资源与 TLS，再验收服务 | /var/opt/mssql 相关数据、配置及证书，按实际路径确认 |
| Linux 容器 | 核对受支持宿主机与架构，固定镜像摘要，设置受管身份/秘密，持久卷与资源限制，配置监听和健康检查 | 数据卷与外部备份；不能只依赖容器可写层 |

Linux 2025 的正式支持平台与预览平台分开判断；例如官方 Ubuntu 页面列出的预览系统不能因为“可以安装”就成为生产基线。[Ubuntu 安装步骤](https://learn.microsoft.com/en-us/sql/linux/install-upgrade/quickstart-install-ubuntu?view=sql-server-ver17)、[容器部署](https://learn.microsoft.com/en-us/sql/linux/quickstart-install-connect-docker?view=sql-server-ver17)。

安装仓库后才讨论 `apt install mssql-server` 等命令；不要把发行版和仓库配置省略成一条能跨所有系统执行的万能安装命令。生产版本还需选择当前受支持的 CU 和升级路径。

## 3. 从进程到连接的验收

Linux 只读证据：

```bash
systemctl status mssql-server --no-pager
ss -lntp
journalctl -u mssql-server --since "-20 min" --no-pager
```

服务 active 只证明进程状态，端口监听只证明传输入口。还要核对客户端使用的 DNS、TLS 服务端身份、登录权限、目标数据库和最小查询。

使用 ODBC 版 sqlcmd 的调用形态如下，口令交互提供，不写入参数：

```bash
sqlcmd -S tcp:db.example.internal,1433 -U learning_reader -d master -b -Q "SELECT @@VERSION;"
```

`-S` 指定服务器和端口，`-d` 选数据库，`-U` 指 SQL 身份，`-b` 让相应错误影响退出码，`-Q` 执行后结束。ODBC 与 Go 两版 sqlcmd 的选项并非完全相同，应先核对发行版本；现代工具的加密默认和 `-N` 取值也存在差异，不照抄旧教程。[sqlcmd 工具](https://learn.microsoft.com/en-us/sql/tools/sqlcmd/sqlcmd-utility?view=sql-server-ver17)。

证书错误应修 DNS、SAN、信任链和服务端配置，不默认追加信任所有证书的选项。

## 4. 最小 SQL 验证

```sql
SELECT
  SERVERPROPERTY('ProductVersion') AS product_version,
  SERVERPROPERTY('Edition') AS edition,
  DB_NAME() AS current_database;
SELECT name, state_desc, recovery_model_desc
FROM sys.databases;
```

示例结果 `17.x / Standard Developer Edition / master` 只说明版本与连接位置，不证明业务数据库、备份和 HA 已就绪。

## 5. 权限与资源前置

业务账户不使用 sa，也不因能登录就授予 sysadmin。容器限制要为数据库引擎、宿主机与文件缓存预留空间；设置最大服务端内存不意味着进程只可能占用这么多内存。数据、日志和备份目录分离解决的首先是空间、故障与 I/O 竞争，不是文件夹名字本身。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：删除并重建容器后数据还在，是否说明已经有备份？**

答：不是，持久卷只是保留当前数据；误删、损坏与卷故障仍会影响它，需要独立可恢复备份。

**问：为什么明确要求 sqlcmd 的发行实现？**

答：Go 与 ODBC 版选项和加密语义可能不同，参数同名不代表取值和默认一致；脚本应固定工具版本并核对帮助。
