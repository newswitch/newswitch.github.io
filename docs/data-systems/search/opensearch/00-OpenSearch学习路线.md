---
title: "OpenSearch 学习路线"
sidebar_label: "00. OpenSearch 学习路线"
sidebar_position: 0
description: "从索引分片和查询到安全部署、生命周期、快照与排障，理解 OpenSearch 与 Elasticsearch 的复用和差异。"
tags: [OpenSearch, 搜索, 运维]
---

# OpenSearch 学习路线

OpenSearch 是独立演进的搜索与分析引擎，不能把 Elasticsearch 当前版本的插件、配置和授权直接替换产品名。倒排索引、分片和检索基础可复用，产品版本与 API 支持要重新确认。

本组以 3.10.1 正式版为文档阅读基线，不使用 RC/Experimental 功能作为默认方案。[正式发布记录](https://opensearch.org/releases/)、[版本历史](https://docs.opensearch.org/latest/version-history/)。

## 1. 阅读路径

[索引与请求](./01-索引分片写入刷新与查询路径.md) → [安全部署](./02-节点发现TLS权限与部署步骤.md) → [查询与生命周期](./03-DSL聚合映射ISM与写入别名.md) → [快照、升级和故障](./04-快照恢复升级容量与分层排障.md)。

已有 [Elasticsearch](../elasticsearch/00-Elasticsearch从零到精通学习路线.md) 用于比较基础，不作为 OpenSearch 全部高级配置的替代。

## 2. 操作范围

命令只解释，未启动节点、建立连接、创建索引、执行快照或恢复。REST 示例对受控学习索引，写操作会改变数据；真实访问使用最小身份与有效证书，不禁用安全插件换取启动成功。

### 2.1 思考与答案 {/* #思考与答案 */}

**问：OpenSearch 支持类似 ES 的 REST API，是否可混装当前 ES 插件？**

答：不能，二进制、版本和安全/插件接口独立，需使用明确支持的 OpenSearch 版本。

**问：搜索结果没有新文档，是否就等于写入丢失？**

答：不一定，还要区分写确认、刷新可搜索、索引/别名、权限和查询条件。
