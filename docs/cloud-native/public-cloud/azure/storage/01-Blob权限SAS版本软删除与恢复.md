---
title: "Azure Blob 权限、SAS、版本、软删除与恢复"
sidebar_label: "01. Azure Blob 权限、SAS、版本、软删除与恢复"
sidebar_position: 1
description: "解释存储账号、Container、Blob、数据 RBAC 与 SAS，区分版本、软删除、保留和恢复能力。"
tags: [Azure, 公有云, 平台工程]
---

# Azure Blob 权限、SAS、版本、软删除与恢复

## 1. 三层对象

Storage Account 管理存储服务与配置，Container 组织 Blob，Blob 承载内容。块、页、追加等 Blob 类型以及是否启用层级命名空间，会影响操作、快照和保护能力；不能将全部接口统一看成 POSIX 文件系统。

基础对象存储语义复用 [对象存储路线](../../../../storage/object-storage/00-对象存储学习路线.md)，Azure 的身份、版本与保护设置另行理解。

## 2. 数据身份与 SAS

Microsoft Entra 数据角色、共享密钥和 SAS 是不同访问方式。SAS 带有范围、动作、时间和签名等授权条件，是秘密，不能贴到博客、工单或日志。优先按受支持方式使用工作负载身份，不为方便分发长期账号密钥。

```bash
az storage account show --name stlearningexample --resource-group rg-learning
az storage container list --account-name stlearningexample --auth-mode login --output table
```

前者读取管理面，后者以登录身份请求数据面，所需权限不同；名称为示例，本文不调用。[Blob 授权](https://learn.microsoft.com/en-us/azure/storage/blobs/authorize-access-azure-active-directory)。

## 3. 软删除不是所有恢复的同义词

Blob Soft Delete、Container Soft Delete、Versioning、PITR 与不可变保留保护不同对象和故障。启用其中一项不保证删除整个 Storage Account 后仍可按相同方式恢复；具体类型、HNS 和功能组合需查当前支持矩阵。

恢复时先确定对象是否仍有保留版本/软删除记录和相应权限，再对隔离路径校验。不要把“Undelete 调用成功”当成业务已经切换到正确版本。[软删除](https://learn.microsoft.com/en-us/azure/storage/blobs/soft-delete-blob-overview)、[数据保护](https://learn.microsoft.com/en-us/azure/storage/blobs/data-protection-overview)。

## 4. 生命周期和保留冲突

生命周期清理可能影响历史恢复材料，不可变策略又可能阻止清理和缩短保留。设置前确认业务保留、法律要求、容量与费用；不要以“测试完删掉”理解锁定后的保留约束。

多对象发布仍用版本化 Manifest 和内容校验，云端内容一致性不自动提供跨多对象应用事务。

## 5. 成本与性能

存储类别、请求、取回、复制、流量与日志可能分别计费。小对象高频访问可能请求费主导，冷存储低容量费也可能带来取回时间和费用。性能预算同时看请求量、对象大小、并发和账号限制。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Reader 管理角色能列存储账号，为什么列 Blob 失败？**

答：它们位于不同授权平面，需检查相应 Blob 数据权限、网络和身份，而不是直接分发账号密钥。

**问：URL 带 SAS 只是链接，是否可以写进排障日志？**

答：不可以默认记录，它是可授予访问的凭据，应脱敏并限制传播、有效期和权限。
