---
title: "Open-Falcon Agent、Transfer、Judge、Graph 与指标路径"
sidebar_label: "01. Open-Falcon Agent、Transfer、Judge、Graph 与指标路径"
sidebar_position: 1
description: "从存量组件和源码入口理解推送监控、规则判断、时序归档与查询的不同路径。"
tags: ["Open-Falcon", "监控", "存量维护"]
---

# Open-Falcon Agent、Transfer、Judge、Graph 与指标路径

## 1. 三条逻辑路径

采集端 Agent/自定义上报形成指标；Transfer 将数据送向下游。Judge 负责规则计算，Graph 负责时序数据存储；查询 API/界面读取数据，告警组件处理事件与通知。HBS、模板及相关数据库提供主机、策略等控制信息。

```text
Agent / 自定义采集 → Transfer → Graph → 查询 / 展示
                              → Judge → 告警事件 / 通知
主机、模板、策略信息 → HBS 等控制组件 → 对应执行组件
```

不同版本/Fork 的组件组合与职责边界可能变化，实际以部署配置和源码为准。Transfer 接收成功，不证明 Graph 已持久化，也不证明通知发出。

源码阅读可从 [modules](https://github.com/open-falcon/falcon-plus/tree/master/modules)按 transfer、judge、graph、agent 进入，不以旧网页端口表推断当前部署。

## 2. 指标身份与语义

endpoint、metric、tags 组合描述一个时间序列，timestamp、step、counterType 与 value 描述样本。标签序列化和规范化影响去重与路由；随机请求 ID 放入 tags 会制造大量短命序列。

GAUGE 表示时刻值；COUNTER/DERIVE 涉及差分或速率语义。迁移时应先确定旧 Graph/查询链是否已经转换，避免新端再次 rate 造成二次求导。

## 3. RRD 归档意味着精度会变

Graph 的 rrdtool 实现定义了不同归档分辨率和 AVERAGE/MAX/MIN 聚合。较远时间窗可能读取粗粒度归档，短时尖峰与平均值会不同，不能把一年图上的一个点当作当时的原始一分钟值。[Graph 源码](https://github.com/open-falcon/falcon-plus/blob/master/modules/graph/rrdtool/rrdtool.go)。

不硬记源码中的保留天数作为所有 Fork 默认，应读取实际版本、RRD 创建策略与 Step。已有文件也不因改配置就自动全部重建。

## 4. 断点定位

无数据：检查采集样本、时钟、上报错误、Transfer 路由与 Graph 写入；有图无告警：检查策略作用域、Judge 输入、事件状态与通知；有告警无图：判断与规则链是否使用不同路径。

推送链路与 Prometheus 拉取有差异，但推送/拉取不是可靠性好坏的全部判断标准；缓冲、确认、时序语义和覆盖才是关键。

### 4.1 思考与答案 {/* #思考与答案 */}

**问：图表正常是否能证明告警链路正常？**

答：不能，存储查询和规则通知可能走不同下游，需要独立证据。

**问：旧系统输出已是每秒速率，新系统再做 rate 会怎样？**

答：可能变成对速率再次求变化，语义错误，应先确认源指标类型和转换位置。
