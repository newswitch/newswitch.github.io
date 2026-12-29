---
title: "工程能力学习地图"
sidebar_label: "00. 工程能力学习地图"
sidebar_position: 0
description: "AI Infra 可观测性、可靠性、性能、自动化与事故复盘学习入口。"
tags: [SRE, 可观测性, 性能, 自动化, RCA]
---

# 工程能力学习地图

技术组件决定系统“能不能工作”，工程能力决定系统能否长期稳定、可解释地运行。

| 模块 | 要建立的能力 |
| --- | --- |
| [可观测性](./observability/00-可观测性学习路线.md) | 将用户请求、模型服务、GPU、网络、存储和调度指标关联起来 |
| 可靠性 | 用 SLI/SLO、Error Budget、告警和应急流程管理风险 |
| [异步业务 SLI](./reliability/business-sli/00-异步业务SLI学习路线.md) | 从逻辑操作、成熟窗口、迟到证据与对账测量真正的业务完成 |
| [混沌工程与 Chaos Mesh](./reliability/chaos-engineering/00-混沌工程与ChaosMesh学习路线.md) | 用受控故障验证业务稳态、冗余、容量与恢复假设 |
| [性能工程](./performance/00-性能工程学习路线.md) | 通过基线、剖析工具和容量模型定位瓶颈 |
| [跨服务容量](./performance/capacity/00-跨服务容量工程学习路线.md) | 联立调用放大、共享依赖、队列、重试、扩容滞后和故障域 |
| [AI 平台安全](./security/00-AI平台安全从零到生产学习路线.md) | 保护身份、模型制品、GPU/NPU、RDMA、容器和推理接口 |
| [漏洞与安全运维](./security/operations/00-漏洞与安全运维学习路线.md) | 连接资产、版本回补、运行状态、安全日志与有效控制证据 |
| [AIOps 技术](./aiops/00-AIOps技术学习路线.md) | 理解时间对齐、异常检测、聚类、根因假设、误报与安全动作边界 |
| [自动化工程](../automation/00-自动化工程学习路线.md) | 用 Python、Go、Kubernetes API 和 Prometheus API 消除重复操作 |
| [故障案例与复盘](./incidents/00-故障案例索引.md) | 从时间线、证据和反例学习验证根因；也可[按故障现象查找](../learning/06-按故障现象查找.md) |

推荐按“可观测 → 定位 → 修复 → 自动化 → 复盘”的闭环学习，而不是孤立地背监控指标或命令。
