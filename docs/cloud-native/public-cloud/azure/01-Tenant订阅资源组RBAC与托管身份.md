---
title: "Azure Tenant、订阅、资源组、RBAC 与托管身份"
sidebar_label: "01. Azure Tenant、订阅、资源组、RBAC 与托管身份"
sidebar_position: 1
description: "区分 Entra 身份与 Azure 资源授权，解释托管身份、控制数据平面、作用域和当前 CLI 上下文。"
tags: [Azure, 公有云, 平台工程]
---

# Azure Tenant、订阅、资源组、RBAC 与托管身份

## 1. 四个坐标

Tenant 是 Entra 身份目录边界，Subscription 是资源/计费等管理坐标，Resource Group 组织资源，Resource ID 唯一定位相应资源。资源组位于某 Region，并不意味着组内全部资源只能位于同一区域。

Role Definition 定义动作集合，Role Assignment 把主体、角色与 Scope 关联。授权可以在管理组、订阅、资源组或资源范围继承；Deny、Policy 与具体服务数据面还可能施加额外约束。[Azure RBAC](https://learn.microsoft.com/en-us/azure/role-based-access-control/overview)。

## 2. 查看上下文，不导出令牌

```bash
az version
az account show --query '{subscription:id,tenant:tenantId,name:name}' --output json
az account list --query '[].{name:name,id:id,isDefault:isDefault}' --output table
```

这些读取工具/已登录上下文，不把访问令牌输出到终端或日志。登录、切换订阅和保存配置会改变本地状态，自动化应固定目标参数和身份来源。[az account](https://learn.microsoft.com/en-us/cli/azure/account?view=azure-cli-latest)。

## 3. Managed Identity

System-assigned 身份与对应资源生命周期关联，User-assigned 身份独立管理并可按支持范围复用。它们减少长期密钥管理，但不是自动获得 Owner：仍需为目标资源分配恰当角色。

应用使用的身份、部署流水线身份和运维人员身份应分开。选择哪个身份以及 SDK 最终使用哪个凭据，必须通过非秘密的主体信息和审计确认。[托管身份](https://learn.microsoft.com/en-us/entra/identity/managed-identities-azure-resources/overview)。

## 4. 管理面与数据面

例如控制平面的资源 Reader 可查看存储账号属性，却不一定有 Blob 数据读取能力；数据读取还涉及对应 DataActions、网络与服务配置。不要为了数据读取故障直接赋予订阅级 Owner。

排查按：当前主体/租户 → 资源 ID 与作用域 → 角色/继承/条件 → 数据面动作 → 网络/端点 → 实际请求错误。权限变更传播也可能存在延迟，重试不应无限循环。

## 5. 最小授权与秘密

CI 优先联邦身份或托管身份等受支持机制，避免把客户端秘密复制到每个仓库。日志记录 Request ID、主体、动作和结果，不记录完整 Token。角色移除和凭据轮换是两个步骤，删除一个 Secret 不代表撤销全部已签发会话和其他身份。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：User-assigned 身份挂到虚机上后就能访问 Key Vault 吗？**

答：不一定，目标 Vault 的适用授权模型、角色和网络仍需允许；附加身份只是建立可用身份来源。

**问：账号显示正确，为什么仍操作了错误订阅？**

答：同一主体可能有多个订阅，默认上下文或参数可能选错；每次变更前核对完整资源坐标。
