---
title: "XtraBackup：版本、权限、全量备份与 Prepare 原理"
sidebar_label: "06. XtraBackup：版本、权限、全量备份与 Prepare 原理"
sidebar_position: 6
description: "以 MySQL 8.4 与 PXB 8.4.0-8 的适配为边界，理解在线复制数据页、Redo、备份锁、元数据与 Prepare，解释成功备份和可恢复的区别。"
tags: [MySQL, XtraBackup, InnoDB, Redo, 备份, 恢复]
---

# XtraBackup：版本、权限、全量备份与 Prepare 原理

XtraBackup 是物理备份工具：它主要读取数据库文件，而不是把每行数据转成 `INSERT`。难点不是复制速度，而是数据库在复制过程中仍会修改页面，最终必须把来自不同时刻的文件整理成一致的恢复状态。

## 1. 先固定版本与格式

本组三篇以 MySQL 8.4 系列和 **Percona XtraBackup 8.4.0-8** 的命令接口为教学基线，核对日期为 2026-12-14。该正式版发布于 2026-11-23；这不表示它与任意 MySQL 8.4 补丁、云厂商引擎或 MySQL 9.x 都兼容。使用前分别核对 Server、PXB、Prepare 工具、恢复端和加密插件的支持范围。

PXB 8.4.0-8 的新旧参数对应如下，旧名仍被接受但会产生弃用警告，新旧名不能在同一命令中重复传入。见 [8.4.0-8 发布说明](https://docs.percona.com/percona-xtrabackup/8.4/release-notes/8.4.0-8.html)。

| 阶段 | 本组采用的新名 | 旧教程常用名 |
| --- | --- | --- |
| 备份增量的基线 | `--backup-incremental-base` | `--incremental-basedir` |
| 合并指定增量 | `--prepare-incremental-from-dir` | `--incremental-dir` |
| Prepare 仅应用 Redo，延后回滚 | `--apply-redo-only` | `--apply-log-only` |

```bash
# [R] 确认实际可执行文件和功能，不读取密码文件内容
command -v xtrabackup
xtrabackup --version
xtrabackup --help
```

不要使用跳过版本检查作为兼容性方案。物理备份也不是跨大版本升级通道，升级路径继续参考 [MySQL 版本与回滚](../08-production-operations/01-MySQL版本升级兼容性回滚与灰度验证.md)。

## 2. 一次在线物理备份经过什么

```text
连接 Server，读取版本/参数和状态
→ 协调备份锁与必要的元数据保护
→ 持续收集需要的 Redo
→ 复制各个数据文件
→ 记录一致性坐标与备份元数据
→ 完成最后日志收集、释放保护
→ 在备份副本上 Prepare
```

假设页面 A 在复制后又被更新，页面 B 在更新后才被复制，两页自然不属于同一个瞬间。Redo 为后续恢复提供可应用的变化；未提交事务则需要回滚。这里类似崩溃恢复中的前滚与回滚，但处理对象是备份副本，不是直接在源库上“修复页面”。

在线不等于无锁、无资源影响。引擎类型、DDL、非事务表和所需坐标会影响锁策略。不能加一个 `--no-lock` 就假定一致性仍然成立；具体机制见 [How XtraBackup works](https://docs.percona.com/percona-xtrabackup/8.4/how-xtrabackup-works.html)。

## 3. SQL 权限和文件权限是两条通路

PXB 既需要连接数据库取得状态和锁，也需要操作系统权限读取表空间、Redo 及必要的密钥配置。拥有备份账号密码，不代表能读取主机文件；容器能够访问 socket，也不代表已经挂载数据和密钥路径。

以下为管理员给已创建的本地专用备份账号授权的教学 SQL，属于 `[W]`。应按实际功能裁剪，不授予日常业务账号：

```sql
GRANT BACKUP_ADMIN, PROCESS, RELOAD, LOCK TABLES, REPLICATION CLIENT
ON *.* TO 'backup'@'localhost';
GRANT SELECT ON performance_schema.log_status TO 'backup'@'localhost';
GRANT SELECT ON performance_schema.keyring_component_status TO 'backup'@'localhost';
GRANT SELECT ON performance_schema.replication_group_members TO 'backup'@'localhost';
```

历史表写入、副本线程管理等功能还可能需要额外权限，不能把这些条件权限全部塞给每个备份账号。也不能因报 access denied 直接授予 `ALL PRIVILEGES`。参见 [连接与权限说明](https://docs.percona.com/percona-xtrabackup/8.4/privileges.html)。

## 4. 准备受控配置与目标目录

教学约定：源实例 socket 为 `/run/mysqld/mysqld.sock`，datadir 为 `/var/lib/mysql`，备份目录为独立磁盘上的 `/srv/backup/mysql`。执行身份和安全策略已经允许所需读取，目标目录不能与源 datadir 相同。

配置文件 `/etc/mysql/backup-local.cnf` 的概念内容为：

```ini
[xtrabackup]
user=backup
password=REPLACE_WITH_SECRET_FROM_SECURE_PROVISIONING
socket=/run/mysqld/mysqld.sock
```

占位密码必须通过受控方式提供；配置只允许备份执行身份读取。不要将密码写在进程命令行、Git 仓库或公开日志中；选项文件也不是自动加密的保险箱。备份进程若以高权限运行，应将读源数据、写备份和删除归档的权限分开管理。

备份前查看实例身份、格式和数据量，而不是只看主机名：

```sql
SELECT @@hostname, @@port, @@server_uuid, VERSION();
SELECT @@datadir, @@innodb_page_size, @@lower_case_table_names;
SHOW VARIABLES LIKE 'log_bin';
```

这些是 `[R]` 查询，需使用有权的数据库连接执行。加密表空间还需要记录 Keyring/组件、密钥可用性和恢复身份，不能只保存配置路径。

## 5. 全量备份命令与参数

以下 `[W]` 命令写入一个新的独立备份目录并给源实例增加 I/O 与锁请求；路径、账号、磁盘及源身份确认后才适合执行：

```bash
xtrabackup --defaults-file=/etc/mysql/backup-local.cnf \
  --backup \
  --datadir=/var/lib/mysql \
  --target-dir=/srv/backup/mysql/full-20261214 \
  --parallel=2
```

| 参数 | 含义 | 容易误解之处 |
| --- | --- | --- |
| `--defaults-file` | 指定选项文件，应放在最前面的选项位置 | 不能随意与其他默认配置混用 |
| `--backup` | 采集备份 | 不是 Prepare 或恢复 |
| `--datadir` | 源数据文件位置 | 不是输出目录 |
| `--target-dir` | 本次备份目标 | 不覆盖或复用上次失败的半成品目录 |
| `--parallel` | 文件复制并行度等相关阶段的并行控制 | 不表示全流程线性加速 |

备份源盘和目标盘在同一故障域，不能提供主机损毁后的保护。后台复制到远端也需要完整工件发布机制，未完成传输的目录不能被标记为可恢复点。

## 6. 读懂备份文件

```bash
# [R] 已确认路径后，只读检查元信息
cat /srv/backup/mysql/full-20261214/xtrabackup_checkpoints
cat /srv/backup/mysql/full-20261214/xtrabackup_binlog_info
```

以下 LSN 为缩小后的教学输出，不是实际实例记录：

```text
backup_type = full-backuped
from_lsn = 0
to_lsn = 120000
last_lsn = 120080
```

`to_lsn` 用于后续增量链衔接；`last_lsn` 是另一个日志边界，不能因为数字较大就随意代替前者。LSN 是日志位置，不是事务数或时间戳。

`xtrabackup_binlog_info` 保存恢复/复制关联的 Binlog 坐标，可能附带 GTID 信息；不能拿源库事故后的“当前坐标”代替备份自身坐标。`backup-my.cnf` 保存 Prepare 所需的格式相关参数，不是完整备份了原始 my.cnf。文件含义参见 [备份文件说明](https://docs.percona.com/percona-xtrabackup/8.4/xtrabackup-files.html)。

## 7. Prepare 何时做

对一个不再追加增量的独立全备，可以在**备份的工作副本**上运行：

```bash
# [W] 修改备份工作副本，不接触正在运行的源 datadir
xtrabackup --prepare --target-dir=/srv/restore-work/full-20261214
```

前置条件是完整备份已经可靠复制到工作目录。Prepare 会改写该副本，不应把唯一原始工件边试边改。若后续要合并增量，不能现在就做最终回滚，应按 [增量链与恢复](./07-XtraBackup增量链合并恢复与PITR.md)中的顺序处理。

日志中的 `completed OK!` 表示此阶段报告完成，不证明数据库启动、表数据、密钥和业务结果均已通过检查。Prepare 的具体流程见 [Prepare a full backup](https://docs.percona.com/percona-xtrabackup/8.4/prepare-full-backup.html)。

## 8. 全备的验收信息

完整工件至少绑定源 UUID/版本、工具版本、开始结束时间、文件清单和校验、LSN、Binlog/GTID、加密依赖、压缩方式、存储位置与父链。物理文件不包括所有外部插件、业务配置或外部系统状态，应另行归档。

判断分四级：备份命令成功、传输工件完整、Prepare 成功、隔离启动与数据校验成功。只有最后一级才提供对应恢复路径的实际证据。

## 9. 自检与解答

**问：热备期间没有停库，是否意味着完全不会阻塞业务？**

答：不是。备份会争用 I/O/CPU，某些阶段还需要锁和元数据协调；应同时观察业务长尾、DDL 和锁等待，而不仅是备份速度。

**问：全备显示 completed OK，能否直接替换生产 datadir？**

答：不能。还要确认兼容、完整传输、Prepare、密钥和独立恢复验证，恢复目标必须停库并确认为空，不能直接覆盖运行中的数据目录。

**问：PXB 8.4.0-8 的新参数是否可以直接复制给更旧工具？**

答：不可以。旧工具可能不识别新名；先核对实际版本与帮助，并选择同一套参数语义，不能同时传新旧名称试图兼容。

## 10. 延伸阅读

- [物理备份与 Clone 边界](./03-物理备份Clone与大库恢复设计.md)
- [XtraBackup 8.4 官方文档](https://docs.percona.com/percona-xtrabackup/8.4/)
