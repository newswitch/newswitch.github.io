---
title: "Zabbix Server、Proxy、Agent、Item 与数据路径"
sidebar_label: "01. Zabbix Server、Proxy、Agent、Item 与数据路径"
sidebar_position: 1
description: "解释主动被动采集、Proxy 缓冲、Item 类型和预处理，区分采集可达、数据新鲜和业务健康。"
tags: [Zabbix, 监控, 可观测性]
---

# Zabbix Server、Proxy、Agent、Item 与数据路径

## 1. 数据经过谁

Agent/HTTP/SNMP/其他检查 → Server 或 Proxy → 预处理/历史写入 → Trigger/事件 → 查询/通知。Proxy 可缓冲和汇聚相应数据，Server 与数据库负责更多全局状态；Web 前端可登录不代表采集链正常。

```mermaid
flowchart LR
  A["Agent / SNMP / HTTP"] --> P["Proxy：采集与缓冲"]
  P --> S["Server：预处理与评估"]
  S --> D["数据库：配置、历史、趋势、事件"]
  S --> N["动作与通知"]
```

[系统概览](https://www.zabbix.com/documentation/8.0/en/manual/introduction)。

## 2. 主动和被动

Agent Passive 由相应采集端请求，Agent Active 由 Agent 获取检查配置并发送数据；Proxy 的 Active/Passive 又是 Proxy 与 Server 的另一层关系。不能把两个“主动”合并成同一连接方向。

实际端口、TLS 和允许来源由部署配置决定，默认端口仅是起点，不据 ping 通推导 Agent 协议正常。

## 3. Item 是数据契约

Key、类型、值类型、单位、采集间隔、预处理、历史保留共同决定意义。同名 CPU 指标可能是 idle、user 或 total，不能把所有值都与 90 比较。

Dependent Item 可由主 Item 解析多个值，减少采集请求，却增加预处理与关联失败影响。采集失败、Unsupported 与数值 0 必须区分。[Item](https://www.zabbix.com/documentation/8.0/en/manual/config/items)。

## 4. 只读局部检查

```bash
zabbix_agent2 --version
zabbix_agent2 -t agent.ping
```

前者读版本，后者在本地执行指定 Item 测试；对内置 agent.ping 可理解为有限检查，但自定义 Key 可能执行命令并有副作用，不能普遍称为纯读取。教学结果 agent.ping 返回 1 表示该检查成功，不表示数据库和业务正常。

## 5. 缺数据和背压

Proxy 缓冲有容量与保留，Server/数据库变慢可能导致延迟与积压。图表有旧值不代表当前健康，应监控数据新鲜度、队列和错误。下游恢复后大量补发也会造成突发负载。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Agent Active 是否表示 Server 主动连 Agent？**

答：不是，这里的 Active 指 Agent 获取配置并发数据；不要与 Proxy 模式混淆。

**问：agent.ping=1 是否证明全部业务可用？**

答：不能，它只证明该 Agent 检查的相应路径成功，业务请求仍要独立验证。
