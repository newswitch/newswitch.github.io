---
title: "kagent 学习路线"
sidebar_label: "00. kagent 学习路线"
sidebar_position: 0
description: "按 kagent 1.0 正式版学习声明资源、运行架构、部署依赖、MCP工具、权限审批、会话持久化与故障定位。"
tags: [kagent, Kubernetes, Agent, MCP, 学习路线]
---

# kagent 学习路线

kagent 是在 Kubernetes 中定义、准备、运行和调用 Agent 的框架。它把模型、工具和运行环境连接起来，但不会因为“Agent 会分析日志”，就自动获得正确根因、生产授权或可靠修复能力。

理解它要追踪两条链：资源配置如何编译成可运行版本，以及一次提问如何变成模型调用、工具调用和持久记录。

## 1. 版本主线

本组按 **kagent v1.0.2 正式 tag** 与 **1.0.x release 文档**说明，不采用 1.1 的 alpha/beta。产品正式版不意味着每个 Kubernetes API 已进入 `v1`：本组资源使用 `api.kagent.dev/v1alpha3`。

0.x 的 `kagent.dev/v1alpha2` Agent 与 1.0 的 Agent 含义不同，不能只替换 apiVersion。1.0 引入 Harness、AgentTemplate、Agent、Session 与 Substrate 的分工，迁移需要重新核对模型、工具、身份与状态。[正式发布](https://github.com/kagent-dev/kagent/releases/tag/v1.0.2)、[固定 tag 架构](https://github.com/kagent-dev/kagent/blob/v1.0.2/docs/architecture/README.md)。

官方 `/latest/` 当前是 1.0.x release 页面，与网站 `main` 开发文档不是同一入口；阅读时仍要核对页眉和固定源码。

## 2. 阅读顺序

| 文章 | 核心问题 |
| --- | --- |
| [架构与请求链](./01-架构资源模型与一次请求.md) | 配置、编译版本、Session、Actor、模型和工具怎样协作 |
| [部署、依赖与身份](./02-部署依赖版本与身份网络.md) | 为什么 CRD、数据库、Substrate、WorkerPool 与网络都要就绪 |
| [Agent 配置与会话版本](./03-Harness模板Agent与会话版本.md) | 三类声明资源如何组合，编辑后为什么旧会话不变 |
| [MCP 工具发现与接入](./04-MCP工具发现传输与权限边界.md) | 工具目录、HTTP 传输、绑定、身份和执行授权如何分层 |
| [诊断、审批与审计](./05-只读诊断审批与工具审计.md) | 怎样限制读写、避免模型建议变成无边界变更 |
| [观测、恢复与排障](./06-观测快照恢复升级与故障定位.md) | 从状态和 Trace 找到编译、运行、模型或工具故障 |

## 3. 一个最小心智模型

```text
AgentTemplate：行为、模型、工具
Harness：运行时及运行基础设施约束
Agent：将前两者明确配对
  → Controller 编译准备 revision
  → Session 选择版本，Actor 运行对话
  → 模型提出工具调用
  → MCP服务与目标系统独立校验、执行
  → 结果返回，形成回答和持久证据
```

Session 不是 Kubernetes CRD，不能把 etcd 中的 Agent YAML 当作全部会话备份。反过来，保存了会话记录，也不等于保留了对象存储快照与全部运行依赖。

## 4. 与已有课程如何配合

[通用运维 Agent](../ops-agents/00-运维Agent技术学习路线.md)讲工具契约、不可信证据和评估；[运维平台](../operations-platform/00-运维平台学习路线.md)讲任务/Attempt、未知结果和执行边界。kagent 是这些原则的一种产品落点，不取代它们。

Kubernetes RBAC、MCP 服务的业务授权、模型网关权限和 kagent 自身会话权限需要分别设计。提示词不是其中任何一层的替代品。

## 5. 学习示例的范围

YAML 展示资源关系与局部权限；模型、镜像、WorkerPool、证书和服务地址需替换为实际受控对象。命令标注读写性质，但本组不在集群执行，也不把离线解析称为产品运行验证。

建议先建立有限只读工具、固定目标与证据输出，再考虑人工批准后的写动作；“读工具”也可能暴露日志和业务数据，仍需要租户与字段限制。

## 6. 自检与解答

**问：kagent 是否就是一个有 kubectl 权限的聊天窗口？**

答：不是。它有声明配置、编译版本、会话、运行环境、工具协议和持久状态。目标 Kubernetes 权限由实际调用方和工具服务身份决定，聊天提示不能代替授权。

**问：直接复制 0.x 的 Agent YAML 到 1.0 是否可行？**

答：不能当作兼容配置。两代 API group、资源语义和运行模型不同，应按 1.0 的模板、Harness、Agent 及会话模型重新设计和迁移。

## 7. 参考资料

- [kagent v1.0.2](https://github.com/kagent-dev/kagent/tree/v1.0.2)
- [1.0 核心概念](https://kagent.dev/docs/kagent/latest/about/core-concepts/)
