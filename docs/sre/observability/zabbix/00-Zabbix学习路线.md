---
title: "Zabbix 学习路线"
sidebar_label: "00. Zabbix 学习路线"
sidebar_position: 0
description: "从 Server、Proxy、Agent 与数据库到 Item、Trigger、LLD、容量和恢复，系统理解 Zabbix。"
tags: [Zabbix, 监控, 可观测性]
---

# Zabbix 学习路线

Zabbix 不只是另一个画图工具。采集方式、预处理、历史/趋势、触发器、事件和通知共同构成运行系统，与 Prometheus 的拉取/标签/规则模型可比较，但命令和数据模型不能互换。

以 8.0 LTS 正式系列为基线，8.2 devel 不作为默认；Agent、Proxy、Server、数据库和 Web 运行环境分别核对兼容性。[生命周期](https://www.zabbix.com/life_cycle_and_release_policy)、[8.0 手册](https://www.zabbix.com/documentation/8.0/en/manual)。

## 1. 阅读顺序

[采集与数据路径](./01-Server-Proxy-Agent-Item与数据路径.md) → [部署与安全](./02-部署TLS身份Proxy与HA边界.md) → [Trigger/LLD](./03-预处理Trigger事件LLD与告警.md) → [容量、备份与排障](./04-历史趋势容量备份升级与排障.md)。

命令只解释，不部署服务、不连接 Agent、不添加 Item 或发送通知。只读采集也可能执行受监控端的自定义检查，需明确实际契约。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：Zabbix 是否只要安装 Agent 就能监控全部业务？**

答：不是，还需 Server/Proxy、主机/Item、模板、身份、网络和业务检查，安装只是一个阶段。

**问：Proxy 是否就是数据库的完整备份副本？**

答：不是，它主要承担相应采集与缓存转发，不替代 Server 数据库和配置的可恢复备份。
