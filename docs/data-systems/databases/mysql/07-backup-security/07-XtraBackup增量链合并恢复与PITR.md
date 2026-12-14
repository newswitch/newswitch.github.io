---
title: "XtraBackup：增量链、合并、隔离恢复与 PITR"
sidebar_label: "07. XtraBackup：增量链、合并、隔离恢复与 PITR"
sidebar_position: 7
description: "用连续 LSN 算例解释增量依赖、延迟回滚、恢复工作副本、copy-back 和 Binlog 衔接，定位断链与恢复终点错误。"
tags: [MySQL, XtraBackup, LSN, 增量备份, PITR, 恢复]
---

# XtraBackup：增量链、合并、隔离恢复与 PITR

增量备份不是一个可以单独启动的更小数据库。它表示相对于某个基线的变化，恢复时必须沿正确依赖顺序把变化合并回全量副本，再完成恢复。文件夹日期相邻，不代表日志位置连续。

## 1. 用 LSN 而不是文件名证明衔接

假设教学链为：

| 工件 | from_lsn | to_lsn | 依赖 |
| --- | --- | --- | --- |
| F0 | 0 | 120000 | 完整全量 |
| I1 | 120000 | 150000 | F0 |
| I2 | 150000 | 190000 | I1 |

从 F0 恢复到 I2 必须先合并 I1。若另一个增量从 170000 开始，它不能替代 I2，因为 150000～170000 的变化没有对应连续基线。创建增量的基本要求见 [Create an incremental backup](https://docs.percona.com/percona-xtrabackup/8.4/create-incremental-backup.html)。

还要验证这些工件属于同一来源和演进链，不能只因两个 LSN 数字碰巧相等就把不同实例或不同恢复分支的备份拼在一起。

## 2. 增量创建使用哪个目录

延续 [全量备份](./06-XtraBackup版本权限全量备份与Prepare原理.md)中的版本与配置，以下为 `[W]` 教学命令，写入新工件，不能复用失败目标：

```bash
xtrabackup --defaults-file=/etc/mysql/backup-local.cnf \
  --backup --datadir=/var/lib/mysql \
  --target-dir=/srv/backup/mysql/inc-01 \
  --backup-incremental-base=/srv/backup/mysql/full-20261214

xtrabackup --defaults-file=/etc/mysql/backup-local.cnf \
  --backup --datadir=/var/lib/mysql \
  --target-dir=/srv/backup/mysql/inc-02 \
  --backup-incremental-base=/srv/backup/mysql/inc-01
```

第二次基于 I1，所以形成链式增量；若每次都基于 F0，则得到的是相对 F0 的另一种依赖形态，不能机械把所有目录顺次合并。

增量变小不意味着每次扫描成本同等减少，实际读取路径与页面跟踪能力受工具、Server 和功能条件影响。评估应测源盘读取和备份窗口，不能仅比较输出文件大小。

## 3. 为什么中间步骤不能提前回滚

一个事务在 F0 的备份边界可能还未提交，到 I1/I2 时才提交。若对 F0 提前做最终回滚，就可能丢掉后续增量依赖的事务状态。

因此分两种阶段：中间阶段只应用需要的 Redo，最终阶段再执行未提交事务回滚。PXB 8.4.0-8 的新名为 `--apply-redo-only`；旧文章的 `--apply-log-only` 表达同一类行为，不是“只复制 Binlog”。

```text
F0 工作副本：应用 Redo，延后回滚
→ 合并 I1：继续延后回滚
→ 合并最终 I2：完成 Redo 和未提交事务回滚
→ 得到最终可恢复的全量工作副本
```

Prepare 必须操作全备工作目录，增量目录是输入。最终结果仍在全备工作目录，不会出现在最后一个增量目录。

## 4. 三步合并示例

前置条件：F0、I1、I2 的原始工件已校验，并分别复制为 `/srv/restore-work/base`、`inc-01`、`inc-02`。保留原件不变；每次恢复尝试使用新的工作副本，避免复用已消费/改写的增量。

```bash
# [W] F0 只做中间恢复，不完成最终回滚
xtrabackup --prepare --apply-redo-only \
  --target-dir=/srv/restore-work/base

# [W] I1 为中间增量
xtrabackup --prepare --apply-redo-only \
  --target-dir=/srv/restore-work/base \
  --prepare-incremental-from-dir=/srv/restore-work/inc-01

# [W] I2 为最终增量，不再保留 apply-redo-only
xtrabackup --prepare \
  --target-dir=/srv/restore-work/base \
  --prepare-incremental-from-dir=/srv/restore-work/inc-02
```

每一步核对退出码、完整日志和 LSN 元数据，失败时停止，不继续下一步。教学边界应依次推进到 120000、150000、190000；实际文件字段和输出以工具为准。官方 [Prepare incremental backup](https://docs.percona.com/percona-xtrabackup/8.4/prepare-incremental-backup.html)同时说明了重复使用同一增量输入的限制。

若只是恢复一个独立全备，不再追加增量，则直接最终 Prepare；不要为所有恢复任务统一加 `--apply-redo-only` 却永远不做最后一步。

## 5. copy-back 的目标必须是隔离空目录

恢复是 `[D]` 高影响操作，不以“新机器”替代目标验证。确认恢复进程停止、目录真实路径、挂载、归属和剩余空间；不得指向正在提供业务的 `/var/lib/mysql`。

```ini
# 独立恢复实例的配置片段，不是完整 Server 配置
[mysqld]
datadir=/srv/mysql-restore/data
socket=/srv/mysql-restore/mysql.sock
port=13306
bind-address=127.0.0.1
skip_replica_start=ON
```

关闭复制自动启动只是一个隔离措施，仍需网络、账号、事件调度和外部任务隔离。实例的 `server_id`、UUID、Binlog、Keyring、插件和错误日志路径还需按恢复用途配置；不能与源实例共享 socket 或文件路径。

```bash
# [R] 确认挂载、真实路径、内容；要求目标已建好但为空
realpath /srv/mysql-restore/data
findmnt -T /srv/mysql-restore/data
find /srv/mysql-restore/data -mindepth 1 -maxdepth 1 -print

# [D] 仅在目标为空、目标服务停止且配置核对后执行
xtrabackup --defaults-file=/etc/mysql/restore-lab.cnf \
  --copy-back --target-dir=/srv/restore-work/base
```

配置文件中的 datadir 必须指向上述隔离目标。copy-back 后由管理员仅对明确恢复目录修正所需属主与权限，再用独立服务单元启动。不要使用强制非空目录选项绕过错误目标检查；`--move-back` 会移走备份文件，也不适合拿唯一原件试恢复。[恢复说明](https://docs.percona.com/percona-xtrabackup/8.4/restore-a-backup.html)。

## 6. 物理备份之后如何接 PITR

Prepare 将工作副本恢复到对应备份状态。若要到误删之前的另一个时刻，需要从该工件对应的 Binlog/GTID 边界继续应用完整日志，不能从全备前或事故后任意位置开始。

```text
F0 + I1 + I2
→ 最终一致备份状态及其日志坐标
→ 连续归档 Binlog
→ 在目标事务之前停止
→ 业务校验
```

单用 `--stop-datetime` 的字符串容易受时区、事件时间和事务边界影响。应先在隔离实例解析日志、定位误操作事务及安全终点，避免半个事务或漏掉后续正确事务；具体命令见 [Binlog/PITR](./04-Binlog-PITR误删恢复与灾难恢复演练.md)。

LSN 是 InnoDB 日志地址，Binlog 文件位置和 GTID 是另一套坐标，不能把 `190000` 当作 mysqlbinlog 的起始位置。

## 7. 启动后怎样判断数据可用

```sql
-- [R] 使用隔离恢复实例的连接执行
SELECT @@hostname, @@port, @@server_uuid, VERSION();
SHOW ENGINE INNODB STATUS;
SELECT COUNT(*), MIN(order_id), MAX(order_id) FROM app.orders;
```

表名为业务示例，COUNT 会实际扫描或访问索引，应估算代价。检查顺序包括错误日志、表空间/插件/密钥、对象清单、关键范围计数/校验、业务不变量与抽样查询，而不是只看 `SELECT 1`。

若恢复用于建立副本，还需要正确身份和 GTID/复制初始化流程；若用于接替主库，必须先隔离旧主和旧入口。不要在验证实例上直接启用应用写入后又把它当成原始备份对照物。

## 8. 常见错误

| 错误 | 影响 | 处理方向 |
| --- | --- | --- |
| 缺少 I1 却直接合并 I2 | LSN 断链 | 找齐原始依赖或选择另一个完整恢复点 |
| 全备先做最终 Prepare，再追加增量 | 已完成回滚，状态不再适合后续链 | 从未经修改的原始备份重新建工作链 |
| 用已合并目录当永久原件 | 后续尝试无法重现原始起点 | 原件不可变，恢复副本分离 |
| 只有数据文件没有密钥 | 加密页无法解密 | 恢复密钥及权限，不编辑页面跳过加密 |
| 恢复成功但回放错起点 | 重复或遗漏事务 | 核对工件坐标、日志连续性和目标事务 |

## 9. 自检与解答

**问：F0 的 to_lsn 为 120000，I1 的 from_lsn 为 120080，可以因为差距小就继续吗？**

答：不能。需要严格核对工具要求的衔接与来源，不能用“差得不多”替代连续性；先查错用 last_lsn、缺失工件或错误基线。

**问：最终数据在 inc-02，还是 base？**

答：在被 Prepare 的全备工作目录 base。增量目录提供输入，不能只把 inc-02 拷贝成 datadir。

**问：物理恢复成功，为什么还可能达不到五分钟 RPO？**

答：备份状态可能早于五分钟前，后续 Binlog 又可能未归档、缺段或无法回放。RPO 取决于实际可验证的连续恢复终点，不取决于最近一次进程退出为零。

## 10. 参考资料

- [XtraBackup 8.4 命令参数](https://docs.percona.com/percona-xtrabackup/8.4/xtrabackup-option-reference.html)
- [MySQL Point-in-Time Recovery](https://dev.mysql.com/doc/refman/8.4/en/point-in-time-recovery.html)
