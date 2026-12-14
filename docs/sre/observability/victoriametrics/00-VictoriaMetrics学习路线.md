---
title: "VictoriaMetrics 学习路线"
sidebar_label: "00. VictoriaMetrics 学习路线"
sidebar_position: 0
description: "学习 VictoriaMetrics 单机与集群、vmagent、MetricsQL、租户隔离、去重、vmalert、备份和容量治理。"
tags: [VictoriaMetrics, vmagent, MetricsQL, 可观测性]
---

# VictoriaMetrics 学习路线

VictoriaMetrics 是时序指标存储与查询系统。围绕它的 vmagent、vmalert、vmauth 分别处理采集转发、规则计算和访问代理，不是同一个进程的不同名字。学习时应先理解一份指标样本如何入库，再学习集群和高可用。

## 1. 学习顺序

| 顺序 | 文章 | 核心问题 |
| --- | --- | --- |
| 1 | [数据模型与架构](./01-时序数据单机集群与读写路径.md) | 标签如何成为时序，单机和集群分别怎么读写 |
| 2 | [vmagent](./02-vmagent采集重标记持久队列与背压.md) | 抓取、过滤、发送和磁盘缓冲如何配合 |
| 3 | [单机部署与查询](./03-单机部署查询MetricsQL与Grafana.md) | 怎么接入、查到数据并解释查询结果 |
| 4 | [租户与高可用](./04-集群租户认证副本去重与扩缩容.md) | 租户为什么不等于权限，副本与去重有什么区别 |
| 5 | [规则与维护](./05-vmalert备份恢复容量与故障排查.md) | 如何告警、备份、恢复和定位缺口 |

Counter、Gauge、Histogram、PromQL 与 Alertmanager 的共通知识先读 [Prometheus 监控体系](../prometheus/00-Prometheus监控体系学习路线.md)。这里重点解释产品差异，不重复抄写指标类型教程。

## 2. 正式版本与版本分支

本文组与配套学习环境以 **VictoriaMetrics Community v1.158.0** 为基线，发布于 2026-12-07，复核于 2026-12-10。vmagent、vmalert、vmbackup 等工具应选择配套正式版本，部署进一步锁定镜像 Digest。[正式变更记录](https://docs.victoriametrics.com/victoriametrics/changelog/)

LTS 维护线主要面向 Enterprise，不应把一个带 LTS 编号的企业补丁默认当成免费社区镜像。社区用户应跟踪社区正式版的修复，并单独判断升级风险。[LTS 说明](https://docs.victoriametrics.com/lts-releases/)

## 3. 四个概念不要混在一起

采集双副本保护抓取可用性；存储复制保护部分存储节点故障；去重处理重复样本；独立备份解决误删、损坏和灾难恢复。四者覆盖不同故障，不能用“已经高可用”一句话代替设计。

配套 Compose 仅在环回地址提供无认证学习接口，不是生产模板。规则、身份、存储安全和恢复都需要按实际环境验收。
