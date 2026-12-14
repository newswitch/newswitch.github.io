---
title: "GCP Cloud SQL 连接、身份、高可用、PITR 与维护"
sidebar_label: "01. GCP Cloud SQL 连接、身份、高可用、PITR 与维护"
sidebar_position: 1
description: "区分 Cloud SQL 网络通道、Auth Proxy、数据库登录、区域高可用和时间点恢复，解释连接与维护边界。"
tags: [GCP, 公有云, 平台工程]
---

# GCP Cloud SQL 连接、身份、高可用、PITR 与维护

## 1. 先选引擎，再谈托管能力

Cloud SQL for MySQL、PostgreSQL 和 SQL Server 的引擎、插件、身份与恢复支持不同。通用数据库原理可以复用，托管参数、日志和平台限制不能互相套用。[Cloud SQL](https://docs.cloud.google.com/sql/docs)。

创建前确定引擎/正式版本、Region、HA、存储与增长、连接方式、备份/PITR、加密、维护窗口和成本，再配置最小身份与业务验证。

## 2. 网络、代理与数据库身份

Private IP/Public IP 等通道、Cloud SQL Auth Proxy/Connector 的云侧身份以及数据库登录是不同检查点。代理可以处理特定连接安全与授权，不自动授予 SQL 表权限，也不能修复应用连接池泄漏。

```bash
gcloud sql instances list --project=learning-project
gcloud sql instances describe learning-db --project=learning-project
```

查询实例配置不建立 SQL 连接；真实 SQL 验收还要使用相应驱动、数据库身份和 TLS/Connector 配置。[连接概览](https://docs.cloud.google.com/sql/docs/mysql/connect-overview)。

## 3. 区域 HA 与读副本

HA 保护适用范围内的区域节点/可用区故障，Read Replica 有独立复制与读取用途。切换仍影响连接、在途事务和缓存；客户端需要重连、结果查询和幂等，不把自动故障转移理解成零中断。

跨区域恢复还要分析控制面、网络、DNS、密钥与应用依赖，不以一个副本状态代替整个服务故障域验证。

## 4. 备份和 PITR

自动备份、日志保留和时间点恢复是有条件的产品能力，必须确认引擎、配置、可恢复窗口与密钥。PITR 常涉及新实例/克隆目标等受支持流程，不能默认直接覆盖当前源实例。

步骤：记录目标时间与时区，核对可恢复窗口，选择隔离目标和网络/身份，恢复并校验事务状态、应用连接与外部副作用，再计划切流。[MySQL PITR](https://docs.cloud.google.com/sql/docs/mysql/backup-recovery/pitr)。其他引擎按各自文档，不能套用 MySQL 日志语义。

## 5. 维护和性能

维护窗口不是绝不发生故障的保证；引擎升级、平台维护、存储增长与参数重启有不同影响。慢请求沿连接池、网络、登录、SQL/锁、I/O 和提交分层，使用受支持监控与数据库视图，不尝试 SSH 托管数据库主机。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Auth Proxy 已连接，为什么应用查询仍被拒绝？**

答：云侧连接授权和数据库内部身份/表权限不同，还要核对目标库、用户和 SQL 授权。

**问：启用 HA 是否自动获得任意历史时间点恢复？**

答：不是，HA 与备份/PITR 保护不同风险，历史恢复还依赖备份和日志窗口。
