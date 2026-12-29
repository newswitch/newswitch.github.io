---
title: "AIOps 技术学习路线"
sidebar_label: "00. AIOps 技术学习路线"
sidebar_position: 0
description: "从观测数据和事件模型到异常检测、聚类、拓扑关联、评估和受控处置，系统学习 AIOps。"
tags: [AIOps, 异常检测, 根因分析]
---

# AIOps 技术学习路线

AIOps 不等于把所有告警交给一个语言模型，也不等于动态阈值自动重启。它包含数据契约、统计/学习方法、关联证据、可检验结论与安全执行，每层都可能产生误报和漏报。

## 1. 阅读路径

[数据与时间](./01-指标日志事件拓扑与时间对齐.md) → [异常算法](./02-阈值MAD-EWMA季节性与变化检测.md) → [聚类与根因](./03-告警聚类拓扑变更关联与根因验证.md) → [评估](./04-时间切分标注精确率召回率与漂移.md) → [处置边界](./05-异常证据策略动作与安全闭环.md)。

执行工具深入 [运维 Agent](../../automation/platform/ops-agents/00-运维Agent技术学习路线.md)，可靠性和告警基础复用既有 SRE/Prometheus。本组不连接监控后端、不训练模型、不故障注入或自动处置。

## 2. 判定分层

数值异常不等于业务故障；同一时间异常不等于同一原因；排在第一的候选不等于已证实根因；建议动作也不等于获得执行授权。

来源：[OTel 信号](https://opentelemetry.io/docs/concepts/signals/)、[Prometheus 告警实践](https://prometheus.io/docs/practices/alerting/)、[OpenSearch 异常检测](https://docs.opensearch.org/latest/observing-your-data/ad/index/)。

### 2.1 思考与答案 {/* #思考与答案 */}

**问：模型置信度 0.99 是否就能直接自动重启数据库？**

答：不能，它不等于故障因果和执行授权，还需证据、新鲜度、风险、保护和结果验证。

**问：告警减少 90% 是否足以证明 AIOps 成功？**

答：不够，还要检查漏报、延迟、事件召回、业务影响和处置安全，否则只是隐藏问题。
