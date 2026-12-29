---
title: "Temporal Worker、Task Queue、路由与并发容量"
sidebar_label: "06. Worker、路由与容量"
sidebar_position: 6
description: "设计 Worker 进程、Task Queue、Build 路由、Poller、并发、限流、Backpressure 和多租户容量。"
tags: [Temporal, Worker, Task Queue, Concurrency, Capacity Planning]
---

# Temporal Worker、Task Queue、路由与并发容量

## 1. Worker 是无状态执行容量

Worker 轮询 Task Queue，注册 Workflow/Activity 类型并执行代码。Workflow 持久状态在 Service History 中，但 Worker 仍有缓存、并发、连接池和下游资源限制。

## 2. Task Queue 设计

按信任域、资源类型、延迟和团队划分，而不是每个 Workflow 一个队列。CPU 任务、GPU 任务和高权限发布 Activity 应分开队列/Worker 身份。

Task Queue 名称是路由契约；重命名前要迁移仍在运行的 Workflow。

## 3. 两类任务容量

Workflow Task 主要 Replay/决策，需低延迟；Activity Task 可能长时 I/O/CPU。分别配置 Poller 和并发，防止慢 Activity 挤占 Workflow Task。

## 4. Backpressure

```text
到达率 > Worker 处理率
→ Task Queue Schedule-to-Start 增长
→ Workflow 延迟增长
```

扩 Worker 前检查下游数据库/API/GPU 是否可承受。使用 Worker/Activity 限流、应用级 Semaphore 和下游配额共同保护。

## 5. Worker 部署

- 镜像按 Digest，包含 SDK/代码版本；
- Readiness 仅在完成注册并可轮询后通过；
- 优雅关闭停止新任务，并给 Activity 完成/Heartbeat 时间；
- 网络只允许 Temporal、下游和观测系统；
- 使用短期 mTLS/身份，不在镜像内置 Secret；
- 按故障域多副本并保留容量余量。

## 6. 多租户

Namespace提供逻辑隔离，Worker身份和部署进一步限制执行。Task Queue名称主要用于路由，不能仅凭不同队列名就假定存在强授权隔离；应按所选平台能力实施权限和网络边界。高噪租户可以使用独立队列、限流和容量，减少相互干扰。

## 7. 指标

观察 Schedule-to-Start、Task 执行时间、Poller、并发槽、Sticky Cache 命中/驱逐、Worker CPU/内存、Activity 失败和下游限流。队列长度必须结合到达率和处理率。

## 8. 任务流量不等于占槽工作量

假设Activity每秒到达20次，平均占用0.4秒，稳态平均忙碌槽需求为8。若每秒到达10次但每次等待下游4秒，需求反而是40槽。I/O等待可能不占很多CPU，却持续占用应用并发和数据库连接。

Workflow Task负责短决策与重放，Activity Task负责外部工作，两者容量和执行器限制应分开看。增加Poller让Worker更积极取任务，不会使数据库变快；增加并发还可能放大限流和超时。[Worker模型](https://docs.temporal.io/workers)。

```text
Schedule-to-Start增长 + 积压
├─ 没有匹配Worker：类型/Task Queue/版本路由/连接
├─ Worker无空槽：长Activity、CPU、连接池或执行器限制
└─ 服务/网络异常：取任务和确认路径
```

Sticky Cache保存可复用执行状态，降低重放开销，但不是权威业务存储。驱逐或Worker重启后应能从History重建，不能把只存在全局变量里的状态当成可靠进度。

## 9. 理解检查与答案

**问题：CPU低、Activity排队高，为什么扩CPU可能无效？**

答案：可能是执行并发、下游连接或等待限制，应先确认槽位与等待来源，而不是把所有积压都当计算饱和。

**问题：两个租户使用不同Task Queue，是否证明互相不可访问？**

答案：没有。队列名是路由标识，安全隔离需核对实际授权、Worker身份和部署边界。
