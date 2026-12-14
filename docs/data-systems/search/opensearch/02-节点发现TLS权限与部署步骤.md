---
title: "OpenSearch 节点发现、TLS、权限与部署步骤"
sidebar_label: "02. OpenSearch 节点发现、TLS、权限与部署步骤"
sidebar_position: 2
description: "给出单机学习与多节点部署阶段，解释发现引导、节点角色、HTTP/Transport TLS 和权限映射。"
tags: [OpenSearch, 搜索, 运维]
---

# OpenSearch 节点发现、TLS、权限与部署步骤

## 1. 部署形态

包安装、容器和 Kubernetes 都要固定正式版本、支持的运行时、持久数据、CPU/内存、文件描述符与宿主要求。单节点可学习 API，不验证多节点仲裁；多节点要规划 Cluster Manager、数据、协调与故障域。

OpenSearch Dashboards 和插件应使用明确兼容版本，不能复用任意 ES/Kibana 二进制。[安装](https://docs.opensearch.org/latest/install-and-configure/)。

## 2. 引导与发现

新集群初始引导、后续节点发现与已有集群身份不是同一过程。保留数据目录中的 Cluster UUID，不对已有集群反复套新建引导配置；名称相同不代表可以安全合并两份集群历史。

部署步骤：规划身份/地址/角色，准备证书和持久存储，按新集群引导配置启动，确认节点与 UUID，再创建最小用户/角色和隔离索引，最后验证备份与观测。

## 3. 两段 TLS

HTTP TLS 面向客户端，Transport TLS 面向节点通信。证书 SAN、CA、节点身份与管理身份的用途不同；客户端信任入口证书，不代表节点间信任链已正确。

不关闭 Security Plugin，不使用 curl -k 作为生产默认；Demo 证书与默认管理配置只适合明确隔离学习，不能对公网发布。[安全文档](https://docs.opensearch.org/latest/security/)。

## 4. 最小查询形态

```bash
curl --cacert /etc/pki/search/ca.pem --user learning-reader 'https://search.example.internal:9200/_cluster/health?pretty'
```

仅给用户名时由客户端交互取得口令，避免密码进入命令历史；目标和证书路径为示例，本文不连接。真实环境还需按当前认证方式选择受支持身份，不一定使用 Basic。

## 5. 权限和升级

Cluster、Index、文档/字段过滤与租户/界面能力可能是不同授权维度。能看 Dashboards 不代表能调用全部管理 API；监控和备份身份分别限权。

节点/插件/索引格式升级要查兼容矩阵，旧镜像不自动能读取新版数据；保留快照和独立恢复路径，不能仅复制容器配置。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：入口 HTTPS 正常，节点仍无法加入，可能是什么？**

答：Transport TLS、节点身份、发现配置、网络和集群历史都可能有问题，HTTP 成功不能排除它们。

**问：为何不反复修改初始引导节点列表来修复现有集群？**

答：初始引导只针对新历史，误用可能创建或混淆集群状态，应先核对 UUID、数据和仲裁。
