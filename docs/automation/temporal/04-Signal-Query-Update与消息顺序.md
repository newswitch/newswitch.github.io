---
title: "Temporal Signal、Query、Update 与消息顺序"
sidebar_label: "04. Signal、Query 与 Update"
sidebar_position: 4
description: "使用 Signal、Query 和 Update 与运行中的 Workflow 交互，处理验证、顺序、重复、并发和关闭条件。"
tags: [Temporal, Signal, Query, Update, Message Passing]
---

# Temporal Signal、Query、Update 与消息顺序

## 1. 三种交互

| 能力 | 是否修改状态 | 调用方是否获得完成结果 | 适合 |
| --- | --- | --- | --- |
| Signal | 是 | 通常只确认送达服务 | 异步事件、审批、取消意图 |
| Query | 否 | 返回当前视图 | 查询进度、状态摘要 |
| Update | 是 | 有验证与执行结果 | 需要同步确认的状态变更 |

具体 SDK/服务版本支持和语义以官方文档为准。

## 2. 消息 Handler

Handler 修改 Workflow 内的确定性状态，不直接调用外部系统；需要副作用时由主流程或 Handler 安排 Activity。Handler 中的并发和等待使用 SDK 原语。

## 3. 验证

Update Validator 只做确定性、无副作用的快速检查，例如当前阶段是否允许变更、参数是否在范围。复杂外部授权应在入口和 Activity 中再次验证。

## 4. 顺序与重复

跨客户端消息到达顺序和重试需要显式设计。业务事件携带 Event ID/Sequence；Workflow 保存已处理 ID 或期望序列，重复消息返回已有结果，乱序则缓冲、拒绝或等待缺失事件。

## 5. Query 一致性

Query 读取 Workflow 当前重放状态，不等于下游系统已达到相同状态。返回 `desired_stage`、`last_completed_activity`、外部 Operation ID 和更新时间，避免只有一个模糊 `running`。

## 6. 关闭前处理

Workflow 完成或 Continue-As-New 前确认未处理 Handler/消息和正在执行的逻辑。定义晚到 Signal 的策略：拒绝、路由到新 Run 或启动补偿流程。

## 7. 安全

消息 Payload 经过 Schema、大小和身份授权；不把 Token/Secret 放入 History。调用方只可操作其业务范围内的 Workflow ID，防止枚举和跨租户 Signal。

## 8. 送达、接受和业务完成分别是什么

以等待审批的发布Workflow为例，Signal适合异步告知审批意图，Update适合调用者需要获知校验和执行结果，Query只读当前Workflow视图。消息被Service接受，不等于Worker已执行Handler，更不等于外部集群已发布。

```text
客户端提交审批消息 → Service记录/路由
→ Workflow Task处理Handler → approved
→ 调度部署Activity → 外部系统完成 → deployed
```

接口应区分两个完成点。网络超时后重发时携带同一业务事件身份，处理方保存已应用结果或按序号拒绝重复。Update服务端去重与业务事件去重也不能自动视为跨任意Run和外部系统的同一保证。[Python消息传递](https://docs.temporal.io/develop/python/workflows/message-passing)。

Handler包含SDK可等待操作时，主流程或其他Handler可能在等待间隙推进。它不是Python单进程就自动串行的业务事务；应定义并发修改策略，并在结束或Continue-As-New前等待必要Handler完成。Query不应借“查询进度”执行外部写入。

## 9. 理解检查与答案

**问题：Signal调用成功能否当作发布成功？**

答案：不能。送达、Handler应用、Activity完成、业务验收是不同阶段，接口应表达实际确认到哪一层。

**问题：两个Handler检查阶段后等待，再写状态，是否必然安全？**

答案：不必然。等待可能让状态变化，需要SDK支持的协调或重新校验不变量，不能假定首次检查一直有效。
