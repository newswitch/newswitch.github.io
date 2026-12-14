---
title: "MongoDB 备份、Oplog、恢复、FCV 与升级边界"
sidebar_label: "05. MongoDB 备份、Oplog、恢复、FCV 与升级边界"
sidebar_position: 5
description: "区分逻辑导出、物理/托管备份和连续恢复，解释 Oplog 窗口、隔离还原、FCV 及降级限制。"
tags: [MongoDB, 数据库, 运维]
---

# MongoDB 备份、Oplog、恢复、FCV 与升级边界

## 1. 副本、导出和备份

副本会传播合法误删；mongoexport 主要导出应用数据，不能当成完整数据库备份。mongodump 保存 BSON 数据与相应元数据，适合一定规模的逻辑备份；大集群还要评估受支持的物理、存储或托管备份方案与恢复时长。[备份方法](https://www.mongodb.com/docs/manual/core/backups/)。

备份范围包括数据、索引/元数据、身份与配置、加密密钥以及恢复所需的工具与版本。可读取备份文件不等于能在目标版本启动恢复。

## 2. Oplog 的窗口

Oplog 是有保留范围的复制日志。实际可覆盖时间取决于写入速率、容量和保留设置，不是固定“永远保存最近一天”。从节点离线超过可追赶范围可能需要重新同步；备份任务也可能因起点日志被滚动覆盖而无法完成一致性要求。

只读查询：

```javascript
rs.printReplicationInfo();
rs.printSecondaryReplicationInfo();
```

在正确角色、权限与版本下使用，输出为复制/日志时间信息，不是备份完成证明。

## 3. mongodump 与 oplogReplay

对受支持的完整副本集转储，可按工具限制使用 `mongodump --oplog` 捕获转储期间日志，再用 `mongorestore --oplogReplay` 完成相应恢复。该模式有拓扑、操作和命名空间限制，不能一边只转储任意子集，一边声称获得全局一致快照。

不要把此机制泛化为“给多分片随便跑一次 dump 就获得全局事务一致备份”，也不把 dump 附带的一小段日志视为无限期连续 PITR。[mongodump](https://www.mongodb.com/docs/database-tools/mongodump/)、[mongorestore](https://www.mongodb.com/docs/database-tools/mongorestore/)。

实际步骤：核对工具兼容、目标角色与权限，限制负载并生成新备份集，保存元数据/摘要，转移到独立故障域，在隔离新目标恢复，校验索引、关键记录与业务不变量。不对正在服务的数据库使用 drop 恢复选项来“试一下”。

## 4. FCV 不是二进制版本

```javascript
db.adminCommand({getParameter: 1, featureCompatibilityVersion: 1});
```

FCV 控制相关功能兼容状态，二进制升级和 FCV 提升是不同步骤。必须按源版本、目标版本、拓扑和官方路径操作；不能跨越不受支持的中间步骤，也不能假设把 FCV 改回旧值就能任意回退二进制。

驱动、Database Tools、认证、索引与持久化特性同样参与兼容性。8.3 的具体升级入口与限制见 [官方升级说明](https://www.mongodb.com/docs/manual/release-notes/8.3-upgrade-from-8.0-standalone/)；副本集和分片另按对应路径。

## 5. 恢复完成的判据

至少核对恢复点、库/集合/索引、关键业务金额或状态、身份、客户端连接与数据完整性；记录耗时和未覆盖窗口。一个恢复作业成功但应用连错数据库，也不能算恢复成功。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：有一份 mongoexport JSON，是否能替代集群备份？**

答：不能。它不自动保留完整集群元数据、索引、权限和一致性恢复链，适用的数据交换范围与数据库恢复不同。

**问：Oplog 有 24 小时容量，是否每次都能追赶 24 小时？**

答：不能按容量这样承诺。日志时间窗口受写速率影响，要观察真实最早/最晚时间与最低保留等配置。
