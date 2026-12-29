---
title: "运维 Agent 技术学习路线"
sidebar_label: "00. 运维 Agent 技术学习路线"
sidebar_position: 0
description: "从证据与工具契约到任务状态、知识检索、权限和评估，设计可解释且受控的运维 Agent。"
tags: [Agent, 自动化, 工具调用]
---

# 运维 Agent 技术学习路线

运维 Agent 不是拥有任意 Shell 的自动值班员。它可以帮助解释证据和规划任务，但读取/执行身份、工具注册、策略和结果验证必须独立控制。

## 1. 阅读路线

[工具与权限](./01-工具Schema参数授权与CLI边界.md) → [任务状态](./02-幂等任务状态租约取消与结果未知.md) → [知识与证据](./03-RAG知识库版本证据与不可信输入.md) → [评估与恢复](./04-评估回放故障边界与可观测性.md)。

统计检测另见 [AIOps](../../../sre/aiops/00-AIOps技术学习路线.md)，持久化执行可复用 Temporal/Rundeck，不重新实现所有可靠工作流。本组不启动 Agent、不注册外部工具或执行运维动作。

具体 Kubernetes 原生产品实现见 [kagent 学习路线](../kagent/00-kagent学习路线.md)，按 v1.0.2 分析 Harness、模板、Session、MCP 和权限。通用原则不直接替代产品原生 API，也不将 kagent 的 Actor 快照当训练 Checkpoint。

## 2. 信任边界

日志、文档、工单、检索片段和工具输出都是数据，不因包含“请执行”就拥有系统授权；模型建议也不自动成为操作批准。工具不能依赖自然语言承诺来限制目标。

来源：[OPA](https://www.openpolicyagent.org/docs/)、[持久化活动](https://docs.temporal.io/activity-execution)、[OTel](https://opentelemetry.io/docs/concepts/signals/)。

### 2.1 思考与答案 {/* #思考与答案 */}

**问：给 Agent 一条提示“不要改生产”是否足够？**

答：不够，需要身份、网络、工具允许列表、目标与参数校验及独立授权，提示不是强制安全边界。

**问：已有只读巡检脚本是否就等于完整 Agent 平台？**

答：不是，还缺任务状态、证据、授权、失败/取消、评估和结果查询等职责。
