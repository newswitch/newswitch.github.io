---
title: "Rundeck Schedule、Webhook、API 与事件触发"
sidebar_label: "05. 调度、Webhook 与 API"
sidebar_position: 5
description: "使用定时、Webhook 和 API 安全触发 Job，处理时区、错过调度、签名、重放、限流和幂等。"
tags: [Rundeck, Schedule, Webhook, API, Event Driven]
---

# Rundeck Schedule、Webhook、API 与事件触发

## 1. 定时调度

明确时区、夏令时、错过执行、服务器停机恢复和重叠策略。Cron 只负责触发，不保证外部业务操作恰好一次；Job 仍需业务窗口和幂等键。

## 2. 重叠控制

巡检可禁止并发或取消旧运行；备份、发布和迁移通常禁止重叠但不能粗暴取消未知阶段。使用 Job 并发限制加外部资源锁，锁有超时、Owner 和恢复步骤。

## 3. Webhook 安全

```text
Event Source
→ TLS/Webhook Gateway
→ 签名、时间戳与重放校验
→ Schema/允许列表
→ 映射为固定 Job + 有限 Options
→ Execution ID
```

外部 Payload 不能直接指定命令、任意 Job、Node Filter、Key Path 或高权限身份。

## 4. API Token

为每个调用系统使用独立短期 Token/服务身份，只授权运行指定 Project/Job 和查看自身结果。Token 进入 Vault，不写在 URL、仓库或普通日志。

## 5. 异步状态

API 触发成功只表示创建 Execution。调用方保存 Execution ID，轮询或接收回调直到终态，处理 Succeeded、Failed、Aborted、Timed Out 和 Unknown。

## 6. 幂等与重放

使用事件 ID/业务键记录已处理请求。重复 Webhook 返回同一 Execution 或明确拒绝；网络超时后先查询，不直接再次创建。

## 7. 限流

对来源、Job 和目标设置速率/并发限制。告警风暴不能为每个事件创建一次重启 Job；先聚合、去重、抑制并由安全规则决定是否自动化。

## 8. 事件身份与执行身份分开

告警事件E触发Job J后得到Execution X。调用方在回执丢失后再次发送E时，若直接调用运行API，可能创建X2。入口去重需要保存E到X的映射，并处理“请求已发出、尚未拿到X”的未知窗口；它不是给每次请求生成一个新UUID就能解决。

```text
事件E → 验证来源与业务范围 → 受理账本
→ 固定Job与参数 → Rundeck Execution X
→ 查询X及远端业务结果 → 回填事件处理结果
```

账本和去重策略属于集成实现，不能仅因HTTP接口存在就宣称平台原生保证业务恰好一次。Execution API状态与调用方的Unknown也应分开：Unknown可表示无法确认，并不一定是Rundeck原生状态值。[API参考](https://docs.rundeck.com/docs/api/)。

## 9. 理解检查与答案

**问题：API返回Execution ID，是否可以停止跟踪任务？**

答案：不应，它确认受理身份，不证明终态或外部效果。应保存ID并查询到有证据支持的结果。

**问题：告警重复5次就重启5次，为什么危险？**

答案：同一故障被放大为多次变更，可能在恢复中再次中断服务；先聚合事件、核对状态与操作幂等。
