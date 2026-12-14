---
title: "Alertmanager Webhook、分组状态与通知链路"
sidebar_label: "01. Alertmanager Webhook、分组状态与通知链路"
sidebar_position: 1
description: "解析 Alertmanager v4 Webhook，区分分组与单告警状态、标签身份、截断、恢复和逐跳送达确认。"
tags: [Alertmanager, Webhook, 告警, JSON]
---

# Alertmanager Webhook、分组状态与通知链路

Alertmanager 的通用 Webhook 不是任意机器人消息模板。它向接收端 POST 一份结构化的告警组快照，接收端再转换成平台支持的格式。直接把机器人 URL 填入 `webhook_configs`，通常会因为消息结构和认证方式不同而失败。

## 1. 路由之后发生了什么

```mermaid
flowchart LR
  R[规则引擎] --> A[Alertmanager 分组与路由]
  A --> W[Webhook 接收端]
  W --> Q[持久 Outbox]
  Q --> S[发送 Worker]
  S --> P[机器人 API]
  P --> H[群内消息]
```

这里的 Outbox 是接收端把待发送任务可靠保存的机制。Alertmanager 得到成功响应，只能说明接收端按约定接受了通知；机器人返回成功，只说明平台接受请求；群中可见和有人确认是更后面的状态。应给各阶段记录独立时间和结果。

## 2. 关键字段怎么读

| 字段 | 含义 | 不应推导出的结论 |
| --- | --- | --- |
| `version` | Webhook 载荷协议版本，当前示例为 `4` | 不是 Alertmanager 软件主版本 |
| `receiver` | 命中的接收配置 | 不是用户可任意指定的外部地址 |
| `groupKey` | 当前告警组的标识 | 不是永不变化的业务故障 ID |
| `status` | 组内存在 firing 则为 firing，否则 resolved | 不是每条告警的状态都相同 |
| `commonLabels` | 该组共有的标签 | 不包含所有实例各自不同标签 |
| `alerts[]` | 本次包含的各条告警 | 不一定包含系统全部告警 |
| `truncatedAlerts` | 因 `max_alerts` 等被截断的数量 | 不能把当前数组长度当成完整规模 |

每条告警还有自己的 `status`、`labels`、`annotations`、`startsAt`、`endsAt` 和 `fingerprint`。组快照可以同时包含仍触发和已恢复的告警；模板必须逐条使用状态，不能用组状态覆盖全部行。[Webhook 格式](https://prometheus.io/docs/alerting/latest/configuration/#webhook_config)、[通知数据结构](https://prometheus.io/docs/alerting/latest/notifications/)

## 3. 一个混合状态例子

假设同一服务中 A 实例仍异常、B 实例已经恢复。示例载荷保存在 `notification-contract/alertmanager-payload.json`，它的预期摘要为：

```text
group=firing firing=1 resolved=1 truncated=2
[firing] MetricsTargetDown service=order instance=order-a
[resolved] MetricsTargetDown service=order instance=order-b
```

当前数组有 2 条，其中 1 条触发、1 条恢复，另有 2 条被截断。不能写“总共只有一个实例异常”，因为被截断的内容未知；也不能写“全部恢复”，因为组仍有 firing。

若需要完整清单，应跳转到经授权的告警查询页面。URL 应来自受控模板，不能把载荷里的任意 URL 直接当成可信链接或发送目标。

## 4. 接收配置与确认语义

以下是一个指向**自建接收端**的配置片段；URL 和 Token 文件必须在目标环境提供，示例不包含可直接运行的接收服务。

```yaml
receivers:
  - name: ops-webhook
    webhook_configs:
      - url: https://notify.example.com/alertmanager
        send_resolved: true
        max_alerts: 100
        http_config:
          authorization:
            type: Bearer
            credentials_file: /etc/alertmanager/secrets/notify-token
```

接收端应校验认证、载荷大小和字段，持久接受任务后才按契约返回成功。如果先返回 200 再把任务留在进程内存，进程崩溃会留下“Alertmanager 认为送达、实际未发送”的缺口。

若选择同步发送，成功响应应以机器人明确业务成功为依据，并设置总超时；这会把平台抖动直接传回上游。异步持久化更易隔离抖动，但必须自建重试、死信和发送延迟监控，不能两边都假定对方负责。

## 5. 告警身份与恢复

Label 参与告警身份，Annotation 通常承载描述。把当前延迟数值或随机 ID 填进身份标签，会让同一个问题不停变成新告警。恢复通知还受 `send_resolved`、路由、分组周期和告警生命周期影响，不是每次阈值下降都立即生成群消息。

Webhook 是通知快照，不是全局严格有序的事件日志。接收时间晚不代表事件更新，重试可能晚于恢复通知到达；要保存开始时间和单条状态，不能只按 HTTP 到达顺序覆盖业务状态。

## 6. 理解检查与答案

**问题：顶层 `status=firing`，是否应该把每条消息都标成触发？**

答案：不应该。数组中可能同时有 resolved，逐条状态才是该条告警的状态，顶层只描述整组。

**问题：适配器返回 200，是否代表值班人员已看到？**

答案：不代表。它只表示约定的接受或发送阶段成功，平台接受、群内可见和人工确认需要各自证据。

**问题：`truncatedAlerts=2` 时，只展示数组中的两条为什么要注明截断？**

答案：否则读者会把部分清单当成完整影响范围。应显示截断数量，并提供受控的完整查询入口。
