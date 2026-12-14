---
title: "vmagent 采集、重标记、持久队列与背压"
sidebar_label: "02. vmagent 采集、重标记、持久队列与背压"
sidebar_position: 2
description: "理解 vmagent 样本处理顺序、Relabel、Remote Write、磁盘队列、队列满丢弃与恢复追赶预算。"
tags: [VictoriaMetrics, vmagent, Remote Write, 背压]
---

# vmagent 采集、重标记、持久队列与背压

vmagent 负责发现和抓取目标，也能接收部分推送协议，再把样本转发到远端。它不是用来长期查询历史数据的数据库，也不是 Alertmanager 或规则计算引擎。[vmagent](https://docs.victoriametrics.com/victoriametrics/vmagent/)

## 1. 一份样本经过哪些处理

抓取模式下，先发现目标并进行目标重标记，再访问 `/metrics`，解析样本，进行指标级过滤和标签处理，最后进入各个 Remote Write 目标的发送路径。不同阶段能看到的元数据不同，规则不能随意换位置。

| 位置 | 能解决的问题 | 注意 |
| --- | --- | --- |
| `relabel_configs` | 选择目标、设置抓取地址和目标标签 | 某些发现元数据只在此阶段存在 |
| `metric_relabel_configs` | 过滤已抓取样本、整理指标标签 | 不能减少已经发生的抓取网络流量 |
| Remote Write 重标记 | 不同目的地发送不同指标或标签 | 可能让两个后端看到不同数据 |

示例抓取配置在 `examples/observability/victoriametrics-lab/prometheus.yml`。文件名沿用抓取配置习惯，不表示进程是 Prometheus。

```yaml
global:
  scrape_interval: 15s
scrape_configs:
  - job_name: victoriametrics
    static_configs:
      - targets: ["victoriametrics:8428"]
  - job_name: vmagent
    static_configs:
      - targets: ["vmagent:8429"]
```

这里采集两个进程自身，适合先验证管道。接生产目标时，再明确抓取凭据、网络、样本数量、超时和标签规范，不能把所有 Pod 的任意端口都当作指标端点。

## 2. 磁盘队列解决什么

远端短暂不可用时，vmagent 可以把待发送数据写到 `-remoteWrite.tmpDataPath` 指定目录，恢复后继续发送。持久目录保护进程重启期间的积压，但如果目录放在临时容器层，重建容器仍可能丢失队列。

| 参数 | 本组示例 | 含义 |
| --- | --- | --- |
| `-promscrape.config` | `/etc/vmagent/prometheus.yml` | 抓取配置文件 |
| `-remoteWrite.url` | `http://victoriametrics:8428/api/v1/write` | 发送目标 |
| `-remoteWrite.tmpDataPath` | `/vmagent-queue` | 磁盘缓冲目录 |
| `-remoteWrite.maxDiskUsagePerURL` | `1GB` | 每个目的地队列的磁盘上限 |

达到队列磁盘上限时，vmagent 会丢弃最旧的数据，为新数据腾出空间；它不是无限阻塞等待。部分不可重试响应也会丢弃发送块。因此，“有队列”不等于“绝不丢指标”。[持久队列与排障](https://docs.victoriametrics.com/victoriametrics/vmagent/#on-disk-persistence)

## 3. 用流量和故障时间计算缓冲

假设压缩后的待发送流量稳定为 2 MiB/s，要求容忍 30 分钟下游中断：

```text
队列基本预算 = 2 MiB/s × 1800 s = 3600 MiB ≈ 3.52 GiB
若预留 50% = 5400 MiB ≈ 5.27 GiB
```

还要考虑队列格式开销、多目标分别积压、流量峰值、临时文件和机器磁盘安全水位。不能直接用数据库压缩后的日增长量，代替发送队列的写入速率。

恢复时如果远端可处理 6 MiB/s，新数据仍以 2 MiB/s 到达，净排空速度为 4 MiB/s；3600 MiB 积压至少约需 900 秒，即 15 分钟。远端吞吐只等于当前入流时，队列不会变小。

## 4. 多目标、双副本与发送语义

同时写两个 URL 默认用于把数据发送到不同目标，不能想当然解释为“一个成功就删除另一个队列”或自动分片。启用分片或复制相关选项后，应按对应模式计算每个目的地的流量和容错。

发送超时可能发生在服务端已接受后，客户端重试会产生重复；两个 vmagent 抓取同一目标也会重复。数据完整性和重复控制应由采集标签、后端去重及窗口共同设计，不应承诺端到端 Exactly Once。

## 5. 排查有抓取却没曲线

按顺序核对目标发现、抓取错误、样本过滤、Remote Write 地址与租户、发送错误、队列积压、后端写入和查询时间窗口。`up=1` 是抓取成功信号，不证明远端已经存好该次所有样本。

在 vmagent 的 `/metrics` 中观察发送字节、积压字节、重试与丢弃，结合磁盘和远端响应判断。原始计数器不能只看一个时间点，要看是否增长。示例只绑定数据库环回端口，vmagent 的自监控由同网络抓取，不对公网开放。

## 6. 理解检查与答案

**问题：磁盘队列设为 1 GB，就能容忍一天断网吗？**

答案：不能仅凭容量判断。可容忍时长约等于可用队列字节除以实际流入字节率，还要扣除开销和余量。

**问题：队列满后为什么旧时间段出现缺口，但当前数据仍更新？**

答案：达到上限会丢弃最旧积压来保存新数据。应检查丢弃与队列指标，不能把当前曲线正常视为历史完整。

**问题：恢复发送吞吐与入流都为 2 MiB/s，会怎样？**

答案：理论上净排空速度为零，旧积压不能消除；需要增加有效发送和后端接收能力，或有选择地降低新流量。
