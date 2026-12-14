---
title: "ARMS 学习路线"
sidebar_label: "00. ARMS 学习路线"
sidebar_position: 0
description: "学习 ARMS 的应用性能管理、Agent 与 OpenTelemetry 接入、调用链与指标、采样和故障诊断，区分云监控与业务成功。"
tags: [阿里云, ARMS, APM, OpenTelemetry, 学习路线]
---

# ARMS 学习路线

Application Real-Time Monitoring Service（ARMS）提供应用性能管理等可观测能力。它回答“请求在哪个应用、哪个调用阶段等待或失败”，而不是只统计服务器 CPU；但它也不能自动知道每笔订单是否满足业务规则。

## 1. 三类观测产品怎样分工

| 能力 | 常见观察对象 | 边界 |
| --- | --- | --- |
| 云监控/基础指标 | ECS、LB、数据库和配额 | 资源正常不证明应用请求正常 |
| SLS | 结构化日志、文本和查询分析 | 日志条数不天然等于请求数 |
| ARMS/APM | 应用、接口、调用链、运行时与依赖 | 插桩、采样和接入范围决定可见性 |

它们可以关联，不是三个互斥选择，也不表示所有功能已经自动开启。[ARMS 文档](https://www.alibabacloud.com/help/en/arms/)。

## 2. 版本约定

本系列按 2026-12-14 正式文档核对。托管控制台、Agent、ack-onepilot、OpenTelemetry SDK/Collector 和语言框架有各自版本与兼容范围。

Java 接入明确区分 ARMS Agent V4.0.0 及以上与较旧配置方式；这里只写该配置代际，不把它当作指定的最新补丁。实际制品以控制台提供的正式版与支持矩阵为准。[Java 手动接入](https://www.alibabacloud.com/help/en/arms/application-monitoring/user-guide/manually-install-arms-agent-for-java-applications)。

## 3. 阅读顺序

1. [Trace、指标、日志与采样](./01-Agent-Trace指标日志与采样原理.md)：建立请求与观测数据的关系。
2. [Java、Kubernetes 与 OTel 接入](./02-Java-Kubernetes与OpenTelemetry接入.md)：确定制品、身份、端点和实际生效位置。
3. [告警、性能、费用与排障](./03-告警性能费用与故障诊断.md)：从用户症状逐层取得证据。

通用 Trace/指标模型继续复用 [可观测性主线](../../../../sre/observability/00-可观测性学习路线.md)，日志存储与搜索看 [SLS](../sls/00-SLS学习路线.md)。

## 4. 需要建立的运行记录

应用名、环境、发布版本、实例、Agent/SDK 版本、资源属性、上报协议、端点、采样与数据保留应能够查到。License/Token 与个人数据不进入公开记录。

同一条 Trace 能穿过几个服务，取决于所有相关服务的上下文传播和插桩，并不取决于控制台是否画出了一条连线。

## 5. 自检与解答

**问：ARMS 能看到接口 200，是否就知道订单已经支付成功？**

答：不能。需要业务完成事件、状态与对应指标；HTTP 状态和业务事实不是同一个成功口径。

**问：装了一个 Agent，是否就有所有语言和所有异步任务的完整 Trace？**

答：没有自动保证。语言、框架、异步上下文、采样和未插桩依赖都可能形成观测缺口。

## 6. 参考资料

- [按语言与环境接入 ARMS](https://www.alibabacloud.com/help/en/arms/application-monitoring/user-guide/application-access/)
- [OpenTelemetry 与 ARMS](https://www.alibabacloud.com/help/en/arms/application-monitoring/user-guide/use-opentelemetry-to-import-trace-data-from-java-applications)
