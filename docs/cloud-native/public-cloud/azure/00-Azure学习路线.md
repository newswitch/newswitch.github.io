---
title: "Azure 学习路线"
sidebar_label: "00. Azure 学习路线"
sidebar_position: 0
description: "从 Tenant、Subscription、Resource Group 与 Entra ID 到 VM、VNet、Blob、Azure SQL、AKS 及成本，理解 Azure 运行路径。"
tags: [Azure, 公有云, 平台工程]
---

# Azure 学习路线

Azure 的租户、订阅、资源组与网络不是同一层对象。Microsoft Entra ID 提供身份基础，Subscription 参与资源和计费边界，Resource Group 组织资源生命周期，VNet 承载相应网络；不能把一个资源组理解成物理机房。

## 1. 学习顺序

先读 [身份与授权](./01-Tenant订阅资源组RBAC与托管身份.md)，再进入 [VM/磁盘](./vm/01-虚机磁盘镜像快照与启动诊断.md)、[VNet/入口](./network/01-VNet-NSG路由私有端点与负载均衡.md)、[Blob](./storage/01-Blob权限SAS版本软删除与恢复.md)、[Azure SQL](./sql/01-AzureSQL连接备份PITR与高可用.md) 和 [AKS](./aks/01-AKS身份节点地址存储与升级.md)，最后串联 [监控和成本](./02-Monitor日志审计配额与成本.md)。

Azure 公有云与其他云环境/区域的端点和产品可用性可能不同，实际操作前确认 Cloud、Tenant、Subscription 和 Region。正式 API 与 CLI 扩展也要单独核对，不以 Preview 功能作为默认生产步骤。[Azure 文档](https://learn.microsoft.com/en-us/azure/)、[CLI](https://learn.microsoft.com/en-us/cli/azure/)。

## 2. 控制面与数据面

创建存储账号是控制面操作，读取 Blob 是数据面访问。管理角色能修改资源配置，不代表一定拥有读对象数据的权限；Managed Identity 获得令牌也不代表目标资源允许该动作。

同理，AKS 管理 API、Kubernetes API 和 Pod 调用 Azure API 是不同授权链。先识别调用端和目标端，再查权限。

## 3. 命令阅读范围

本组只给步骤和命令语义，不执行登录、云 API、创建、恢复或切换。登录和获取 kubeconfig 会写本地状态；它们不是与 list/show 等价的纯查询。示例资源名为合成。

### 3.1 思考与答案 {/* #思考与答案 */}

**问：资源组是否天然隔离所有网络流量？**

答：不是。网络隔离由 VNet、路由、NSG、端点与服务配置决定，资源组主要是管理与生命周期边界。

**问：为什么 Azure 管理员仍可能读不到 Blob？**

答：管理面与数据面权限不同，还可能受存储防火墙、私有端点、密钥或组织策略影响。
