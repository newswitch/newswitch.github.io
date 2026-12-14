---
title: "Zabbix 预处理、Trigger、事件、LLD 与告警"
sidebar_label: "03. Zabbix 预处理、Trigger、事件、LLD 与告警"
sidebar_position: 3
description: "区分数据值、条件状态、事件和动作，解释依赖项、缺数据、恢复表达式、发现和基数控制。"
tags: [Zabbix, 监控, 可观测性]
---

# Zabbix 预处理、Trigger、事件、LLD 与告警

## 1. 预处理不是简单改显示

JSONPath、正则、转换、Delta/Rate 和丢弃规则会改变值及其进入历史的方式。原数据包含毫秒却按秒存，Trigger 可以稳定错误；预处理失败也不能补成正常值。

先保存有限原始样本、类型/单位和错误分支，用合成输入核对规则，不对真实流量无限调试。[预处理](https://www.zabbix.com/documentation/8.0/en/manual/config/items/preprocessing)。

## 2. Trigger、Problem 与 Action

Trigger 表达式把数据变成相应状态，事件记录变化，Action 决定通知/执行。指标超阈值不是“已经通知到人”，通知成功也不等于故障恢复。

缺数据可用受支持的 nodata 等机制表达，教学形态：

```text
nodata(/learning-node/agent.ping,5m)=1
```

它关注这段窗口内没有数据，不代表 Item 返回了 0；维护、时钟、Proxy 延迟等仍需按目标版本语义判断。[Trigger](https://www.zabbix.com/documentation/8.0/en/manual/config/triggers)。

## 3. 恢复、抖动与依赖

问题表达式、恢复条件、迟滞与持续时间共同影响事件。依赖可以抑制部分连锁噪声，但错误依赖可能隐藏真实故障；不要因为机房断网就永远屏蔽所有数据库告警。

以业务成功率/时延和采集健康区分问题，避免只监控阈值却漏掉整个采集链失联。

## 4. LLD 是对象生成器

Low-Level Discovery 根据发现数据创建主机/Item/Trigger 等对象，宏与过滤规则决定实例化范围。自动发现临时 Pod、每请求 ID 或无限路径会制造高基数和频繁配置变化，不是“发现越多越完整”。

设置稳定标识、排除规则、失联资源保留与删除边界，避免发现规则错误导致批量对象被清除。[LLD](https://www.zabbix.com/documentation/8.0/en/manual/discovery/low_level_discovery)。

## 5. 告警验证

分别验证采集、预处理、条件评估、事件、路由、消息接口和人工确认。重试、限流与恢复消息应可追踪，不把 Webhook HTTP 200 直接等同于人已收到并处理。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：No data 能否当作 CPU 为零？**

答：不能，缺数据是采集状态，数值零是业务观测，两者混同会把失联显示成健康。

**问：LLD 发现每个请求 ID 是否能更精细监控？**

答：通常会制造无界对象与存储负担，应使用稳定实体和有限维度，请求级分析交给日志/Trace。
