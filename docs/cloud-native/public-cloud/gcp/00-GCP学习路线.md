---
title: "GCP 学习路线"
sidebar_label: "00. GCP 学习路线"
sidebar_position: 0
description: "从组织项目和 IAM 到 Compute Engine、VPC、Cloud Storage、Cloud SQL、GKE 与观测账单，系统理解 GCP。"
tags: [GCP, 公有云, 平台工程]
---

# GCP 学习路线

Google Cloud 的 Project（项目）同时参与资源归属、API 启用、配额、IAM 和计费关联，但它不是一台服务器，也不等于一个 VPC。学习时先明确组织/文件夹/项目，再进入具体数据路径。

## 1. 阅读路径

| 主题 | 正文 | 与通用知识的区别 |
| --- | --- | --- |
| 身份与坐标 | [组织、IAM 与服务账户](./01-组织项目IAM服务账户与gcloud身份.md) | 资源层级、策略继承和凭证类型 |
| 计算与块存储 | [Compute Engine](./compute/01-虚机镜像磁盘快照与恢复.md) | Zone/Region、实例模板和磁盘生命周期 |
| 网络入口 | [VPC 与负载均衡](./vpc/01-全局VPC区域子网防火墙NAT与负载均衡.md) | 全球 VPC 与区域子网、LB 产品形态 |
| 对象数据 | [Cloud Storage](./storage/01-CloudStorage权限Generation版本与生命周期.md) | Bucket 位置、IAM、Generation 与数据保护 |
| 数据库 | [Cloud SQL](./cloud-sql/01-连接身份高可用备份PITR与维护.md) | 连接通道、托管身份、HA/PITR |
| Kubernetes | [GKE](./gke/01-Standard-Autopilot身份地址存储与升级.md) | 节点管理模式和工作负载身份 |
| 运营证据 | [监控、审计与成本](./02-Logging-Monitoring审计配额与成本.md) | 采样、标签、项目配额和预算 |

服务/API、Region、产品版本和 SKU 是不同版本维度。文中采用正式文档接口，不使用 alpha/beta 命令作为生产默认；命令仅作阅读，不登录、创建资源或导出凭据。[官方文档](https://docs.cloud.google.com/docs)、[gcloud 命令](https://docs.cloud.google.com/sdk/gcloud/reference)。

## 2. 先理解两类身份

gcloud 使用的登录身份与应用的 Application Default Credentials（ADC）可能来自不同来源。gcloud 当前账号能访问，不证明容器里的 SDK 使用了同一主体；运维必须分别记录 CLI 身份、运行时服务账户与资源权限。

### 2.1 思考与答案 {/* #思考与答案 */}

**问：换了 gcloud 默认 Project，会把已有虚机迁移过去吗？**

答：不会，它改变相应请求的默认项目选择，不改变已有资源归属；资源坐标仍由项目、位置和名称决定。

**问：一个项目是否只能有一个区域和一个 VPC？**

答：不是，项目可以包含不同范围的资源；具体服务有全球、区域或可用区范围，不能统一套一个地理层级。
