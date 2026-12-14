---
title: "SLS 学习路线"
sidebar_label: "00. SLS 学习路线"
sidebar_position: 0
description: "从 Project、Logstore 与日志数据路径学习 SLS，串联采集、加工、索引、SQL、告警、消费、权限、保留与成本。"
tags: [阿里云, SLS, 日志, LoongCollector, 学习路线]
---

# SLS 学习路线

Simple Log Service（SLS，日志服务）提供托管的数据采集、存储、查询和分析能力。学习重点不是记控制台菜单，而是解释一条日志怎样到达目标、为什么能被查到，以及查询结果能否完整反映业务。

## 1. 范围与版本

本系列按 2026-12-14 核对的正式产品文档编写。SLS 是托管服务，没有一个能覆盖采集器、CLI、加工引擎和所有地域的统一版本号。实际使用要记录地域、Logstore 类型/计费模式、采集器与 SDK/CLI 版本及加工代际。

当前文档使用 LoongCollector 名称，部分安装路径、配置或旧文章仍保留 Logtail/ilogtail。名称变化不代表所有参数和插件都能互换。新版数据加工使用 SPL；旧 DSL 规则也不能只改文件名就变为新版任务。[SLS 产品文档](https://www.alibabacloud.com/help/en/sls/)、[新版数据加工](https://www.alibabacloud.com/help/en/sls/data-processing-new-edition-overview)。

## 2. 数据路径

```text
应用文件 / 容器 stdout / SDK / 云产品投递
→ 采集、解析与发送
→ 地域端点与身份校验
→ Project / Logstore / Shard
→ 索引与查询，或按消费位点读取
→ SQL、看板、告警与下游
```

采集、查询和消费是不同路径。一条日志写入成功，不等于字段索引正确，也不等于告警已经执行。

## 3. 阅读顺序

| 文章 | 首先回答的问题 |
| --- | --- |
| [资源模型与写入查询路径](./01-Project-Logstore-Shard与日志数据路径.md) | 数据归属、分片、时间、索引与消费各负责什么 |
| [采集与加工](./02-LoongCollector采集解析加工与可靠性.md) | 文件如何被读取，解析失败、重试和重复怎样处理 |
| [查询、SQL 与告警](./03-索引查询SQL告警与CLI.md) | 怎样定义字段、统计比例、处理空结果与完整性 |
| [保留、安全、容量与排障](./04-保留权限成本容量与故障排查.md) | 数据能保留多久，谁能读，瓶颈和费用在哪里 |

通用前置内容复用 [日志平台](../../../../sre/observability/logging-platforms/00-ELK与EFK日志平台学习路线.md)与 [RAM/STS](../03-RAM角色STS与云身份最小权限.md)，不将 SLS 的字段、端点和授权语法直接套到 Elasticsearch 或 Loki。

## 4. 先建立一份日志契约

业务日志应有明确的事件时间、服务/环境/版本、请求身份、结果与耗时单位。日志正文中的账号、令牌、Cookie 和个人信息应先控制采集范围，再做必要脱敏，不能依赖查询权限弥补上游过量采集。

系列中的 SQL、输出与缩小算例用于解释机制。查询可能产生费用并返回敏感数据；创建、加工、投递和删除则属于有状态操作，需要独立授权和回收计划。

## 5. 自检与解答

**问：Logstore 中看到了日志，是否表示告警和消费都正常？**

答：不是。字段索引、查询窗口、告警调度、消费位点和下游写入分别有状态与延迟，必须沿对应路径验证。

**问：SLS 与 Salt 的 SLS 文件是否是同一种技术？**

答：不是。同名缩写不代表相同产品，这里讨论的是阿里云日志服务，不是配置管理状态文件。

## 6. 参考资料

- [SLS 查询分析入门](https://www.alibabacloud.com/help/en/sls/quick-guide-to-query-and-analysis)
- [LoongCollector 诊断](https://www.alibabacloud.com/help/en/sls/automatic-diagnosis-and-monitoring-of-loongcollector-operation)
