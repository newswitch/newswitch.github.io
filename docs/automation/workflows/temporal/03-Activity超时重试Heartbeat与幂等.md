---
title: "Temporal Activity 超时、重试、Heartbeat 与幂等"
sidebar_label: "03. Activity 可靠性与幂等"
sidebar_position: 3
description: "为外部副作用设计 Activity 边界、四类超时、重试分类、Heartbeat、取消和业务幂等。"
tags: [Temporal, Activity, Retry, Timeout, Idempotency]
---

# Temporal Activity 超时、重试、Heartbeat 与幂等

## 1. Activity 是副作用边界

网络请求、数据库操作、文件处理、Kubernetes 变更和通知都放入 Activity。Activity 可能因 Worker 崩溃或完成响应丢失而被再次执行，因此默认按 At-least-once 思考。

## 2. 超时类型

| 超时 | 限制什么 |
| --- | --- |
| Schedule-to-Start | Task 在队列等待 Worker |
| Start-to-Close | 单次 Activity 尝试 |
| Schedule-to-Close | 含重试的完整 Activity 生命周期 |
| Heartbeat | 长任务多久必须报告进度 |

根据真实外部 SLA 设置；一个巨大超时会让容量问题长时间隐藏。

## 3. 重试分类

- 429/短时 5xx/连接失败：有限指数退避和抖动；
- 参数、权限、Schema、业务拒绝：标记不可重试；
- 响应超时但外部结果未知：用幂等键查询；
- 下游长时间故障：让 Workflow 等待/人工处理，不无限重试压垮服务。

## 4. 幂等键

使用 `Workflow ID + Activity 业务目的 + 资源 ID` 生成稳定键，由下游唯一约束或幂等 API 保证。不能只在 Worker 内存保存“执行过”。

## 5. Heartbeat

长任务定期上报进度和可恢复 Checkpoint。取消请求通常在 Heartbeat 时被感知；Heartbeat 过慢会延迟取消，过快会增加服务压力。Checkpoint 必须小且不含大文件/Secret。

## 6. Activity 粒度

过大 Activity 难以从中间恢复；过小则增加 History、调度和网络开销。按独立重试、超时、幂等和可观测边界拆分，而不是每行代码一个 Activity。

## 7. 补偿

跨系统操作无法获得全局 ACID 时，Workflow 记录已完成步骤并执行语义补偿。补偿本身是 Activity，也需要幂等、重试和人工失败处理。补偿不保证恢复所有现实影响。

## 8. 四种时钟放在同一条时间线上

教学配置：Schedule-to-Start为3秒，Start-to-Close为5秒，Schedule-to-Close为12秒，第一次失败后的退避为1秒。本例不配置Heartbeat，时间按简化连续秒推演，不代表真实调度保证。

| 时刻 | 发生什么 | 生效边界 |
| --- | --- | --- |
| 0 | Activity进入调度 | 总生命周期预算开始 |
| 2 | Worker开始第一次尝试 | 排队2秒未超3秒；单次5秒预算开始 |
| 5 | 外部资源已创建，完成回执未送达 | 业务效果与Temporal完成事实分离 |
| 7 | 单次尝试超时 | Start-to-Close到期，总预算尚未用尽 |
| 8 | 允许重试且Worker可用，第二次开始 | 先按稳定幂等键查询已创建资源 |
| 9 | 返回已有资源身份并完成 | 没再次创建；总耗时小于12秒 |

若一直没有Worker，Schedule-to-Start识别的是路由/执行容量问题，不是业务函数运行5秒；若第二次执行仍很慢，总Schedule-to-Close也不会因为重试而重新获得12秒。[失败检测](https://docs.temporal.io/encyclopedia/detecting-activity-failures)。

Heartbeat是另一条故障发现时钟。长任务定期报告可恢复位置，超时可能使系统允许重试，但不构成对旧Worker或外部操作的物理停止证明。稳定幂等键、下游条件写或适用的Fencing机制才能限制重复效果。Checkpoint记录“可从哪里继续”，不是把外部状态回滚到过去。[Activity执行](https://docs.temporal.io/activity-execution)。

## 9. 外部唯一约束与取消

操作键可取`Workflow业务身份 + 创建用途 + 目标资源身份`。下游在同一原子边界登记键和结果，重复尝试返回原资源；若只在Worker内存里登记，重启后记录就丢失。若先写不相关存储的去重键、再创建资源，两个动作之间失败仍会留下缺口。

停止等待不是撤销已创建资源。需要撤销时另外调度有业务语义的补偿，区分“请求取消”“已确认停止”“效果已补偿”。实现与测试继续阅读[时间跳跃与故障注入](./08-测试时间跳跃与故障注入.md)。

## 10. 理解检查与答案

**问题：Start-to-Close超时是否证明外部操作未发生？**

答案：不是。完成回执可能丢失，旧尝试也可能仍在执行；后续尝试应按稳定操作键查询或复用结果。

**问题：为什么设置单次5秒还需要总12秒预算？**

答案：前者限制一次尝试，不能独自限制排队、退避和多次尝试的总耗时；总预算给整个Activity生命周期设边界。
