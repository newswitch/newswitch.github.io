---
title: "Azure SQL 连接、备份、PITR 与高可用"
sidebar_label: "01. Azure SQL 连接、备份、PITR 与高可用"
sidebar_position: 1
description: "区分 Azure SQL Database、Managed Instance 与 VM 自建 SQL Server，解释身份、连接和恢复目标。"
tags: [Azure, 公有云, 平台工程]
---

# Azure SQL 连接、备份、PITR 与高可用

## 1. 不同托管层次

Azure SQL Database、Managed Instance 和在 Azure VM 自建 SQL Server 的功能、实例管理与维护责任不同。自建 VM 中可运行的服务/作业/文件操作，不代表托管数据库允许直接使用；先根据兼容性、运维边界与成本选择产品。[Azure SQL 选择](https://learn.microsoft.com/en-us/azure/azure-sql/azure-sql-iaas-vs-paas-what-is-overview?view=azuresql)。

引擎原理复用 [SQL Server](../../../../data-systems/databases/sql-server/00-SQLServer学习路线.md)，本篇只补云产品层。

## 2. 连接链

客户端经过 DNS、公网/私网接入、网络规则、TLS、Entra 或 SQL 身份、数据库权限，再取得会话执行查询。Private Endpoint 解决访问路径，不自动创建数据库用户；Token 取得成功也不代表可以查询表。

```bash
az sql server list --resource-group rg-learning --output table
az sql db list --resource-group rg-learning --server sql-learning --output table
```

适用于相应 Azure SQL 资源形态的管理查询，不是对所有 Managed Instance/VM 通用的操作命令。真实 SQL 验证要使用相应客户端和目标数据库。

## 3. HA 与数据恢复

区域内冗余、可用区配置、主动地理复制或故障转移组等能力存在不同前提和承诺。客户端在切换时仍可能失去连接，在途事务结果也可能未知。复制会传播误删，不能替代备份。

备份保留、PITR、长期保留和删除后恢复按产品与配置核对，恢复通常产生新的数据库目标等受支持对象，不能把通用 SQL Server 的 RESTORE DISK 命令直接套到所有 PaaS。

## 4. PITR 步骤

确定源资源身份、目标时间/时区与可恢复窗口，准备目标资源与费用、密钥和网络，执行隔离恢复，再核对表/索引/关键事务、权限、连接与业务状态。逻辑服务器、密钥和其他控制面资源丢失可能改变恢复路径，不能只保留数据库名称。[Azure SQL 恢复](https://learn.microsoft.com/en-us/azure/azure-sql/database/recovery-using-backups?view=azuresql)。

## 5. 容量和维护

vCore/服务层级、存储、日志速率、连接和并发限制都可能成为瓶颈。CPU 不高但日志速率受限时，增加应用线程可能加重排队。产品扩缩容、维护和引擎兼容性变化需纳入驱动、连接池与业务回归。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Azure SQL Database 与 VM 上的 SQL Server 是否可以用完全相同的运维脚本？**

答：不能，托管层对文件、实例与系统管理的边界不同；只复用受支持的数据库接口和原理。

**问：数据库恢复好了，为何还要核对服务器身份与密钥？**

答：连接授权、加密与网络是恢复链的一部分，只有数据对象不保证应用能解密和访问。
