---
title: "SkyWalking 学习路线"
sidebar_label: "00. SkyWalking 学习路线"
sidebar_position: 0
description: "从请求上下文与 Java Agent，到 OAP、存储、查询、采样、容量和故障定位的 SkyWalking 学习路线。"
tags: [SkyWalking, APM, Java, Trace, 可观测性]
---

# SkyWalking 学习路线

SkyWalking 是应用可观测性平台。它把服务调用、应用指标和运行时证据联系起来，帮助解释“哪个接口慢、慢在哪个依赖、影响哪些实例”。它不能仅凭一条调用链证明磁盘、网络或数据库的根因，也不替代完整的业务账目。

## 1. 学习顺序

| 顺序 | 文章 | 学习重点 |
| --- | --- | --- |
| 1 | [请求路径与组件分工](./01-Agent-OAP-UI与请求数据路径.md) | Service、Instance、Endpoint、Span 和 Segment 是什么 |
| 2 | [Java Agent 与上下文](./02-Java-Agent插件上下文传播与异步边界.md) | 插件如何埋点，跨进程、线程与消息如何关联 |
| 3 | [部署与安全](./03-部署端口存储版本与安全配置.md) | 版本组合、端口、存储选择、隔离部署与验收 |
| 4 | [查询与采样](./04-调用链拓扑采样与慢请求分析.md) | 如何读瀑布图，如何解释 Trace 与指标不一致 |
| 5 | [生产维护](./05-容量保留高可用升级与故障排查.md) | 容量、TTL、集群、升级和遥测丢失定位 |

先理解 [Trace 与 Span](../telemetry/03-tracing/09-Trace-Span-Status-Event-Link-Head-Tail-Sampling与错误归因.md)，再理解 SkyWalking 的具体数据模型。Prometheus 负责的指标告警与 SkyWalking 的请求分析可以互补，不需要把所有信号重复采集两遍。

## 2. 正式版本基线

本组以 2026-12-10 可查的 **OAP 11.1.0、Java Agent 9.8.0、Horizon UI 1.1.0** 正式发布说明为基线。三者独立发布，版本号不必相等。新版 Horizon UI 不沿用旧版 UI 的环境变量和端口配置。插件、JDK、协议、存储 API 和查询接口共同决定兼容性，不能只比较版本号大小。[正式下载页](https://skywalking.apache.org/downloads/)

部署篇提供仅用于隔离学习的 H2 Compose 配置。生产选择持久后端时，应继续完成兼容矩阵、身份认证、容量与恢复验证，不应把学习配置扩容成生产架构。

## 3. 学习结果如何检验

给定一个订单接口，能够画出请求的业务路径和遥测上报路径；能够解释一个慢 Span 的覆盖范围，指出未埋点、采样、队列积压和保留时间造成的证据缺口；能够定位“应用正常但 Trace 查询不到”发生在哪一跳。

SkyWalking 拓扑是观测模型，不是资产台账。未接入或未产生可观测流量的组件可能不出现，拓扑没有边不等于系统没有依赖。
