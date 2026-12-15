---
title: "Temporal Timer、Child Workflow、Continue-As-New 与 Schedule"
sidebar_label: "05. 长流程与调度"
sidebar_position: 5
description: "使用持久 Timer、Child Workflow、Continue-As-New 和 Schedule 管理长时间、重复和大历史工作流。"
tags: [Temporal, Timer, Child Workflow, Continue-As-New, Schedule]
---

# Temporal Timer、Child Workflow、Continue-As-New 与 Schedule

## 1. 持久 Timer

Workflow 使用 SDK Timer 等待分钟、天或月；Worker 进程不需持续占用线程，Service 在到期时产生任务。不要用 Activity `sleep` 长期占用 Worker。

## 2. Child Workflow

Child 适合独立生命周期、并行分片、不同重试/可见性或可单独操作的子流程。父子关闭策略必须明确：父结束后 Child 是终止、取消还是继续。

大量细碎 Child 会增加 History 和服务负载；简单副作用仍用 Activity。

## 3. Continue-As-New

长 Workflow 的 Event History 持续增长。Continue-As-New 用新 Run 接续同一业务 Workflow ID/链路，并只携带必要状态：

```text
旧 Run 总结状态
→ Continue-As-New 输入
→ 新 Run 从小 History 开始
```

不要携带大列表和全部历史；业务数据放数据库/对象存储，传引用与版本。

## 4. 消息与切换

Continue-As-New 前处理正在进行的 Signal/Update Handler，并定义切换窗口。新旧 Run 的去重状态、Sequence 和外部幂等键要连续。

## 5. Schedule

Schedule 管理周期启动、暂停、重叠和补偿执行。定义时区、错过窗口、Overlap Policy 和业务幂等。周期触发不保证外部动作恰好一次。

## 6. Workflow ID 策略

例如 `daily-report/<tenant>/<date>` 防止同一业务窗口重复启动。启动冲突策略、完成后重用规则和手工重跑语义要统一，不能随机生成 ID 后失去去重。

## 7. 选择

- 等待时间：Timer；
- 独立子流程：Child；
- 历史过大：Continue-As-New；
- 周期创建：Schedule；
- 外部系统轮询：Activity + Timer/重试，而不是忙循环。

## 8. 同一业务身份下为什么仍有多个Run

设巡检Workflow每轮处理100台机器。处理1000轮时，保留全部事件会使重放和历史存储越来越重。Continue-As-New结束旧Run，以必要摘要启动新Run；业务Workflow ID连续，Run ID和History却变化。

```text
Workflow ID = inventory/site-a
Run A：保存cursor=500、规则版本R、去重水位W
→ Continue-As-New(cursor=500, rule_version=R, dedupe_watermark=W)
Run B：新History，从游标500之后继续
```

游标不是唯一状态：若已接收但未处理的消息、子流程或幂等窗口没有交接，缩小History可能同时丢失业务事实。携带最小恢复状态，外部大结果按不可变引用保存，并按SDK规则等待活跃Handler处理完。[Continue-As-New](https://docs.temporal.io/develop/python/workflows/continue-as-new)。

Timer到期后仍需要Service调度与Worker执行，所以到期不等于代码立即运行。Child提供独立执行与父子关系，不应仅为拆函数滥用；父关闭策略决定父结束如何影响子执行。

## 9. 理解检查与答案

**问题：新Run的History很小，能否删除所有旧外部去重记录？**

答案：不能。迟到、重试和跨Run操作可能仍依赖它们，保留窗口取决于业务重放要求，不是当前History大小。

**问题：每天触发一次Schedule，是否保证每天一次外部效果？**

答案：不能。重叠、补触发、失败重试和人工重跑需要明确策略，外部效果仍需业务身份与幂等约束。
