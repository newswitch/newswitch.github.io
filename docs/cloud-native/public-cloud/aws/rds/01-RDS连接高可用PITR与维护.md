---
title: "AWS RDS 连接、高可用、PITR 与维护"
sidebar_label: "01. AWS RDS 连接、高可用、PITR 与维护"
sidebar_position: 1
description: "区分 RDS DB Instance、Multi-AZ 形态、读副本与备份，理解连接恢复、PITR 新实例及维护边界。"
tags: [AWS, 公有云, 平台工程]
---

# AWS RDS 连接、高可用、PITR 与维护

## 1. 托管的是引擎运维的一部分

RDS 负责受支持范围内的主机、存储、备份与维护，应用仍负责 Schema、索引、连接池、事务与业务恢复。RDS for MySQL、PostgreSQL 与其他引擎的参数、日志和恢复机制不同；Aurora 也不能简单等同于普通 RDS 实例。

部署先确定引擎正式版本、实例/存储、网络和认证、备份窗口、加密、维护策略与业务容量，再进行客户端验证。[RDS 架构](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Welcome.html)。

## 2. Multi-AZ 与 Read Replica

Multi-AZ DB Instance 和 Multi-AZ DB Cluster 具有不同架构和端点能力，不能把“Multi-AZ”统一解释成一个可读取备用节点。Read Replica 侧重读扩展或相应灾备用途，复制延迟和提升行为也需按引擎判断。

自动故障转移仍可能导致连接断开，应用必须正确刷新 DNS/连接并处理事务结果未知。把 JDBC 地址硬编码成旧 IP 会绕过端点切换。

## 3. 只读查询与连接排查

```bash
aws rds describe-db-instances --region ap-southeast-1 --profile learning-readonly --query 'DBInstances[].{Id:DBInstanceIdentifier,State:DBInstanceStatus,Engine:Engine,Endpoint:Endpoint.Address}' --output json
```

数据库 available 不是 SQL 验收。沿 DNS、路由/安全组、TLS、数据库身份、连接数/池等待、SQL 和提交逐层判断。托管实例通常不能靠 SSH 主机排障，应使用受支持日志、指标与数据库视图。

## 4. PITR 是创建恢复目标

RDS 的时间点恢复创建新 DB Instance，不直接把原实例原地退回过去。先查询可恢复窗口，选择隔离 Subnet/安全组、规格和参数，恢复后验证数据、密钥权限、应用连接和性能，再决定切换。[PITR](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html)。

控制台显示恢复完成，也可能仍有后台数据初始化等性能影响；不能按第一条 SQL 成功就宣布容量达标。手工/自动备份保留和实例删除后的行为要按具体设置核对。

## 5. 维护与容量

参数组变更可能立即生效或等待重启，版本升级可能改变计划、驱动和扩展兼容。回退不等于选择旧镜像重启；数据库格式与云产品支持路径都需核对。

观察 CPU、内存压力、I/O、存储增长、连接、锁、复制与业务 P99；平均 CPU 低但连接池排队时，先找瓶颈而不是扩大实例。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Multi-AZ 是否保证误删后自动找回数据？**

答：不能，副本通常会传播合法误删；找回历史状态依赖可恢复备份与日志。

**问：为什么恢复要保留旧实例并使用隔离新实例？**

答：避免二次覆盖并允许校验、对账和受控切流；恢复数据点与当前外部消息等副作用也需要协调。
