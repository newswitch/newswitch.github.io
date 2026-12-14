---
title: "ELK 与 EFK 日志平台学习路线"
sidebar_label: "00. ELK 与 EFK 日志平台学习路线"
sidebar_position: 0
description: "从采集、解析、缓冲、索引到检索建立日志链路，解释可靠性与数据核对。"
tags: ["日志", "ELK", "EFK", "Logstash"]
---

# ELK 与 EFK 日志平台学习路线

ELK 通常指 Elasticsearch、Logstash、Kibana；EFK 中的 F 常指 Fluentd，但实际环境也可能使用 Fluent Bit。应明确组件名称和职责，而不是看到 F 就默认它们配置通用。

## 1. 日志怎样到达查询页面

```mermaid
flowchart LR
  A["文件 / 容器 stdout"] --> B["采集器：发现、游标、多行"]
  B --> C["缓冲 / 传输"]
  C --> D["解析、规范化、错误流"]
  D --> E["Elasticsearch / OpenSearch"]
  E --> F["Kibana / Dashboards 查询"]
```

箭头是逻辑阶段，不要求部署六种独立服务。加入 Kafka 能提供持久化缓冲，但增加分区、保留期和消费位点的运维责任，不是每个系统都必须经过 Kafka。

## 2. 阅读顺序

1. [采集与轮转](./01-采集器文件身份轮转多行与背压.md)。
2. [Logstash Pipeline、PQ、DLQ](./02-Logstash处理链PQ-DLQ与配置边界.md)。
3. [索引、检索和权限](./03-索引数据流生命周期与检索权限.md)。
4. [容量、丢失与重复核对](./04-吞吐缓冲延迟丢失与重复核对.md)。

Vector 与 VRL 另见[独立模块](../vector/00-Vector与VRL学习路线.md)；Elasticsearch 与 OpenSearch 的底层原理分别见数据系统，不复制查询引擎全文。

## 3. 学习时持续追问三个 ACK

应用写入文件是否成功？采集器确认是否已持久化？查询引擎是否已经可见？它们是三个时刻，中间任意队列、重试或刷新都会形成延迟。HTTP 200 也可能只表示 Bulk 请求接收成功，单条仍失败。

版本按同一正式版本兼容矩阵组合，尤其区分 Elastic 与 OpenSearch 的安全插件、数据生命周期和客户端，不把旧 ELK 教程中的无认证监听直接搬到新环境。

参考：[Elastic 采集工具](https://www.elastic.co/docs/reference/ingestion-tools/)、[Fluent Bit 缓冲](https://docs.fluentbit.io/manual/data-pipeline/buffering)。

### 3.1 思考与答案 {/* #思考与答案 */}

**问：Kibana 没查到日志是否说明应用没有输出？**

答：不能，需要逐层核对文件、采集位点、队列、解析、写入结果、刷新与查询时间范围。

**问：Fluent Bit 能否直接读取 Fluentd 的全部配置？**

答：不能，两者是独立项目，插件、配置语法、缓冲与重试语义需要分别核对。
