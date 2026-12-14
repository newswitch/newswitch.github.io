---
title: "AWS 学习路线"
sidebar_label: "00. AWS 学习路线"
sidebar_position: 0
description: "从账号和 IAM 到 EC2、VPC、S3、RDS、EKS 与观测成本，理解 AWS 的控制面、数据面和恢复边界。"
tags: [AWS, 公有云, 平台工程]
---

# AWS 学习路线

AWS 学习要把资源坐标、调用身份与实际业务路径放在一起。一个 EC2 实例属于账号、Region、AZ、VPC 和 Subnet；一个 S3 Bucket 与一个 RDS 数据库不是同一种存储。控制台可见资源，不代表当前 CLI 使用同一角色和区域。

## 1. 阅读顺序

- [IAM 与 STS](./01-账号IAM-STS与授权评估.md)：先知道谁在操作什么。
- [EC2/EBS](./ec2/01-EC2启动EBS快照与恢复.md)：理解实例生命周期与数据持久化。
- [VPC/ELB](./vpc/01-VPC安全组ACL-NAT与ELB请求路径.md)：沿路由、规则和健康检查定位请求。
- [S3](./s3/01-S3对象权限版本生命周期与费用.md)：分清数据权限、版本、复制与备份。
- [RDS](./rds/01-RDS连接高可用PITR与维护.md)：理解托管数据库的责任边界。
- [EKS](./eks/01-EKS身份节点网络存储与升级.md)：连接 Kubernetes 与云资源身份。
- [观测、配额与费用](./02-CloudWatch-CloudTrail配额成本与故障.md)：用业务和账单证据反查资源。

已有 Linux、网络、数据库与 Kubernetes 原理继续复用。AWS CLI v2 与具体服务 API 分别版本化；以下命令只用于阅读，不调用真实账号，不创建资源。官方总入口：[AWS 文档](https://docs.aws.amazon.com/)、[CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/cli-chap-welcome.html)。

## 2. 四条路径

| 路径 | 关键对象 | 常见误判 |
| --- | --- | --- |
| 管理请求 | CLI/SDK → 签名 → IAM/策略 → 服务 API | API 成功等于业务已就绪 |
| 业务数据 | DNS → LB → 网络 → 实例/Pod → 数据库 | 所有错误都属于 EC2 |
| 身份 | 登录/联邦 → Role/STS → 临时凭证 | 当前人等于工作负载身份 |
| 恢复 | 基线备份 → 日志/版本 → 隔离目标 → 业务核验 | Multi-AZ 等于误删可恢复 |

先掌握一个 Region 中的最小请求链，再扩展多 AZ、多账号与跨区域恢复；不要一开始把所有服务名当作学习顺序。

### 2.1 思考与答案 {/* #思考与答案 */}

**问：同一个 CLI 命令在两台机器返回不同实例列表，先查什么？**

答：先查身份、Profile、Region、筛选和分页，再查资源是否改变，不能立即认定数据丢失。

**问：AWS 管理 API 正常，能否证明应用网络和数据库正常？**

答：不能。管理调用、业务数据面和应用依赖具有不同端点、权限及故障域。
