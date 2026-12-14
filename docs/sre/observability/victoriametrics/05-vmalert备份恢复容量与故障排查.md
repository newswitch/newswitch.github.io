---
title: "vmalert、备份恢复、容量与故障排查"
sidebar_label: "05. vmalert、备份恢复、容量与故障排查"
sidebar_position: 5
description: "学习 vmalert 规则链路、vmbackup 与 vmrestore 边界，计算样本与队列预算，定位写入缺口、慢查询和告警异常。"
tags: [VictoriaMetrics, vmalert, 备份, 容量规划]
---

# vmalert、备份恢复、容量与故障排查

指标能存能查只是第一步。维护时还要解释规则使用了哪份数据，断流时是否误判恢复，存储丢失后能恢复到哪里，以及升级后能否继续查询历史数据。

## 1. vmalert 在链路中的位置

vmalert 从数据源查询表达式，计算 Recording Rule 和 Alerting Rule，把结果或状态写到远端，并将告警发送给 Alertmanager。它不替代通知路由、静默与抑制。[vmalert](https://docs.victoriametrics.com/victoriametrics/vmalert/)

```text
vmagent → VictoriaMetrics ← vmalert 查询
                  ↑              ├→ 记录规则与状态写回
                  └──────────────┘
                                 └→ Alertmanager → 通知适配器 → 群机器人
```

单机配置中，`-datasource.url` 可指向 `http://victoriametrics:8428`；`-remoteWrite.url`、`-remoteRead.url` 分别用于写入结果/状态和恢复读取；`-notifier.url` 指向 Alertmanager。不同参数的路径拼接语义要按帮助确认，不能把 vmagent 的完整写入 URL 原样复制到所有参数。

## 2. 一条规则不等于完整故障检测

```yaml
groups:
  - name: collection-health
    interval: 30s
    rules:
      - alert: MetricsTargetDown
        expr: up{job="victoriametrics"} == 0
        for: 2m
        labels:
          severity: warning
        annotations:
          summary: "指标目标连续抓取失败"
```

这个规则检测已有时序的值为 0，不能覆盖目标完全消失或整个查询数据源不可用。需要分别检测预期目标缺失、队列积压、规则评估错误和通知链路。不能把表达式没返回结果误认为业务恢复。

HA vmalert 应考虑规则状态、重复结果和告警标签身份。Alertmanager 的去重依赖相同告警身份；若每副本加不同告警标签，它们可能成为不同告警。规则重启后的 `for` 状态恢复也需要正确的持久化与读取配置。

## 3. 快照、备份与恢复

快照是在存储数据基础上取得的一致视图，通常仍依赖本机数据和故障域。独立备份把所需数据保存到其他可靠位置；vmbackup 读取真实 `storageDataPath` 并结合快照备份，vmrestore 在恢复目标写回数据。[vmbackup](https://docs.victoriametrics.com/victoriametrics/vmbackup/)、[vmrestore](https://docs.victoriametrics.com/victoriametrics/vmrestore/)

| 场景 | 关键约束 |
| --- | --- |
| 单机备份 | 备份工具需能读取真实存储目录，快照 API 只负责创建视图 |
| 集群备份 | 每个 vmstorage 独立备份到明确节点前缀，记录时间和版本 |
| 整机损坏 | 本机快照不够，需要独立故障域中的备份 |
| 隔离恢复 | 使用独立空目录与匹配版本，停止使用该目录的服务后恢复 |
| 验证 | 校验关键租户、时间窗口、样本、规则和查询结果 |

集群各节点备份时刻可能不同，不应称为全局原子快照。备份覆盖到的时间与恢复时间之间可能有缺口，RPO 应以可验证数据为准。不要在正运行的存储目录直接恢复，也不要把示例目录替换成生产目录后盲目执行。

v1.158.0 的快照管理等变更状态接口已要求 POST，配套 vmbackup 也应使用兼容正式版本。备份成功退出不等于已经验证历史查询，必须在独立环境恢复后读取。[版本说明](https://docs.victoriametrics.com/victoriametrics/changelog/#v11580)

## 4. 容量计算分开看样本、索引和查询

假设稳定活跃时序为 100 万，15 秒抓取一次：

```text
样本速率 ≈ 1,000,000 / 15 ≈ 66,667 samples/s
每日样本 = 1,000,000 × 86,400 / 15 = 5,760,000,000
```

再用实测的每样本有效存储、标签索引、Churn、保留天数、副本和余量估算磁盘。不能直接套用厂商压缩比：稳定 Counter 与高基数短命时序的成本不同。查询容量还取决于并发、范围和聚合，不能只按写入速率采购。

队列预算另算。例如前文 2 MiB/s 中断 30 分钟需约 3.52 GiB 基本缓冲，不能拿数据库“每样本几字节”代替队列编码后的实际字节流。

## 5. 常见故障的证据顺序

| 现象 | 先查 | 再查 |
| --- | --- | --- |
| 目标抓取正常但曲线断流 | vmagent 队列、重标记、发送响应 | 写入租户、后端失败、时间戳 |
| 某租户完全没数据 | 写读租户映射和授权 | 标签、保留期、数据是否实际到达 |
| 聚合值突然翻倍 | 重复采集、Replica 标签、去重 | 规则是否同时写出重复时序 |
| 查询变慢 | 范围、Step、基数、扫描量 | 查询并发、存储延迟、缓存与合并 |
| 磁盘接近满 | 保留时间、基数、快照与积压 | 合并余量、扩容和生命周期策略 |
| 告警不触发 | 数据新鲜度、表达式、评估错误 | `for` 状态、通知发送和路由 |

不能直接删除存储目录中的“看起来旧”的文件来释放空间。使用产品支持的保留、快照清理和迁移机制，并保存明确目标与恢复点。

## 6. 理解检查与答案

**问题：`up == 0` 能发现所有指标采集故障吗？**

答案：不能。时序完全消失、vmalert 无法查询或规则评估失败时，表达式可能没有正常结果，应有独立的数据缺失和规则健康检测。

**问题：本机快照为什么不是独立备份？**

答案：它可能共享同一磁盘和主机故障域，整机或磁盘丢失会一起丢失；还需可读取的独立副本和恢复验证。

**问题：100 万时序、15 秒采样，改成 5 秒会怎样？**

答案：样本速率和每日样本约增至三倍，约 20 万 samples/s、172.8 亿 samples/日；标签基数不因采样频率直接变三倍，但网络、队列、存储和查询成本会变化。
