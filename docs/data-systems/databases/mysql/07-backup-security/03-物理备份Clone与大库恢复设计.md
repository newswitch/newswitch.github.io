---
title: "物理备份、Clone 与大库恢复设计"
sidebar_label: "03. 物理备份、Clone 与大库恢复设计"
sidebar_position: 3
description: "理解 InnoDB 物理备份的一致性、prepare/copy-back、Clone 供应和大库恢复的资源与时间预算。"
tags: [MySQL, 物理备份, Clone, 大库恢复]
---

# 物理备份、Clone 与大库恢复设计

物理备份复制数据页和日志，比逐行逻辑重建更适合大库，但必须由支持在线一致性的工具协调数据文件与 redo。运行中直接复制 datadir 通常不是可靠备份。

## 1. 生命周期

```text
backup/copy
→ capture changed pages and redo
→ finalize metadata/checksum
→ transfer/encrypt/store
→ restore to isolated target
→ prepare/apply redo
→ copy-back or start target
→ validate
```

不同工具的 prepare 顺序、增量链和兼容矩阵不同，严格遵循对应版本文档。

## 2. 工具选择

- MySQL Enterprise Backup：官方商业物理备份；
- 生态物理备份工具：核对 MySQL 8.4 支持与测试；
- 云厂商快照：核对 crash/application consistency；
- Clone Plugin：在线把一个实例克隆到另一个实例，适合供应副本/集群成员。

Clone 依赖 donor 可用和网络，不等于跨账号、不可变、长期保留的备份。

## 3. 一致性与元数据

备份工件应绑定服务器版本、UUID、GTID、开始/结束、工具版本、增量父链、校验和和密钥。恢复时若缺任一增量或密钥，整条链可能不可用。

### 3.1 备份工具必须识别目标数据格式

本系列使用 MySQL 8.4 LTS。Enterprise Backup、Percona XtraBackup 与其他工具有自己的支持范围，
不能从工具名称中的“8”推断它能读取任意 MySQL 8.4 或 9.7 的页、Redo 和数据字典。
应分别确认备份源、执行备份的工具、执行 Prepare 的工具和恢复端四者的精确版本。
[MySQL Enterprise Backup 8.4 支持范围](https://dev.mysql.com/doc/mysql-enterprise-backup/8.4/en/)。

物理恢复不是跨大版本升级接口。即使备份可以完整恢复到原系列，进入另一条 LTS 仍需受支持的升级或逻辑迁移路径。
成功完成 Backup 也不能跳过 Prepare 和隔离恢复；加密页还需要相应 Keyring、密钥和权限，而不仅是备份目录。

## 4. 大库资源模型

```text
backup time ≈ bytes read / effective throughput
restore time ≈ download + decrypt + prepare + copy + startup recovery + validation
```

effective throughput 受源盘、目标盘、网络、压缩 CPU、并发业务和限速影响。prepare 也可能 CPU/I/O 密集；恢复目标要预留数据、临时、redo、binlog 和校验空间。

## 5. 从副本备份

优点是降低主库 I/O；风险是副本延迟/漂移、备份时应用停止、binlog 位置不匹配。备份前确认 GTID 和数据健康，备份后让副本追平并检查延迟。

## 6. Clone 边界

部署前核对 donor/recipient 版本、平台、插件、权限、网络、加密和磁盘空间。Clone 会替换 recipient 数据，应只指向已确认的空/可重建目标，并确保没有错误路由到业务。

## 7. 恢复设计

恢复到新实例，禁止应用接入；完成 prepare/权限/配置；以只读方式做物理校验和业务校验；若需 PITR 再从备份记录点应用 Binlog；最后按变更流程切流。

## 8. 演练矩阵

全备恢复、全备+增量链、缺失增量、损坏块、密钥轮换后恢复、跨 AZ 下载、目标资源降级、恢复后建立复制。记录每阶段耗时，才能知道 RTO 的真正组成。

## 9. 用恢复资源而非备份速度承诺 RTO

假设需传输 5 TiB，目标有效读取/写入仅能维持 500 MiB/s，单次完整搬运约需 `5 × 1024 × 1024 / 500 = 10486` 秒，即约 2.9 小时；还未加 Prepare、启动、日志重放和业务校验。增加下载并发无法突破目标盘总带宽，还可能挤占 Prepare I/O。

因此备份系统不仅保存文件，还要保存能解释它的一致性元数据和密钥依赖。Prepare 把采集期间不同时间的页推进到工具定义的一致点；它不生成缺失的增量，也不修复任意坏页。恢复完成后要重新建立实例/复制身份和授权，不能把 donor 的配置不加检查地复制到所有目标。

**问题：Clone 能快速复制，为什么不等于长期备份？**

答案：它依赖可用 donor 和受支持的兼容组合，主要供应实例；不能替代独立故障域、历史保留、不可变性和密钥恢复。

**问题：备份目录在，但 Prepare 使用了不匹配版本，可以继续试启动吗？**

答案：不应直接用唯一工件试错。先核对源、备份工具、Prepare 工具和恢复端兼容性，保留原工件，在隔离副本处理。

## 10. 参考资料 {/* #参考资料 */}

具体工具路径继续阅读 [XtraBackup 全备与 Prepare](./06-XtraBackup版本权限全量备份与Prepare原理.md)、[增量链与恢复](./07-XtraBackup增量链合并恢复与PITR.md)和 [流式传输与排障](./08-XtraBackup流式传输容量安全与排障.md)。这些工具步骤不改变物理备份的一致性、兼容性与隔离恢复前提。

- [InnoDB Backup](https://dev.mysql.com/doc/refman/8.4/en/innodb-backup.html)
- [Clone Plugin](https://dev.mysql.com/doc/refman/8.4/en/clone-plugin.html)
- [MySQL Enterprise Backup 8.4](https://dev.mysql.com/doc/mysql-enterprise-backup/8.4/en/)
