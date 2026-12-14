---
title: "MQTT 会话、QoS、设备身份与边缘重连"
sidebar_label: "03. MQTT 会话、QoS、设备身份与边缘重连"
sidebar_position: 3
description: "分析发布订阅、会话、保留消息、遗嘱和离线重放，解释可靠交付与业务幂等边界。"
tags: ["音视频", "WebRTC", "MQTT"]
---

# MQTT 会话、QoS、设备身份与边缘重连

## 1. 发布订阅怎样解耦设备与消费者

Publisher 向 Broker 的 Topic 发布消息，Subscriber 按过滤器订阅。Topic 是路由名称，不是自动授权；设备应有独立身份和受限 Topic 权限，不能仅凭 Client ID 就被当成可信设备。

Client ID 也关联会话，重复使用会影响连接与状态。TLS 校验 Broker，双向 TLS 可提供客户端证书身份，但证书到具体设备和 Topic 的授权仍需定义。

## 2. QoS 的准确边界

QoS 0 是尽力交付；QoS 1 允许协议级重复；QoS 2 使用协议交换避免在相应发送方与接收方流程中重复交付。它不自动保证数据库扣款、告警处理或两个独立订阅者之间端到端 Exactly-once。

稳定 event_id、设备序号和业务幂等仍然必要。MQTT Packet Identifier 可复用，不应直接当成永久业务 ID。[MQTT 5.0 标准](https://docs.oasis-open.org/mqtt/mqtt/v5.0/os/mqtt-v5.0-os.html)。

## 3. 三种容易混淆的状态

| 机制 | 保存什么 | 不等于 |
| --- | --- | --- |
| Retained Message | Topic 的保留状态值 | 全部历史消息 |
| Session | 订阅及适用的在途/离线状态 | 无限持久化存储 |
| Last Will | 异常断开后的约定消息 | 立刻发现设备故障 |

MQTT 5 的 Clean Start 与 Session Expiry 控制不同阶段，不能照搬 MQTT 3 的一个布尔量理解全部行为。Will Delay、Keep Alive、网络故障与 Broker 实现共同影响离线可见时间。

## 4. 边缘断线恢复

设备本地有界持久队列记录事件 ID、采样时间、序号和有效期；恢复后限速重放，避免全设备同时冲击 Broker。云端按设备/会话 epoch 与序号去重，命令也要有 deadline，过期“开门”指令不能在第二天自动执行。

时钟可能漂移；同时保存接收时间和设备时间，对不可信时钟标记质量。LWT 只说明连接层状态，不说明传感器工作正常。

## 5. 教学事件

```json
{"device_id":"learning-sensor-01","boot_id":"boot-7","seq":125,"event_id":"boot-7:125","measured_at":"2026-12-10T01:00:00Z","temperature_c":24.5}
```

该 JSON 不发往任何设备。boot_id 防止重启后序号从零被误判为旧事件；真实系统应有足够唯一的设备/启动身份，单位、范围、Schema 版本和签名需求另行定义。

## 6. 容量与安全

计算连接数、Keep Alive、平均/峰值消息、离线积压、保留数与订阅扇出。消息 1KB、每秒 1 万条，不代表总出口只有约 10MB/s；每条转发给多个订阅者会放大流量。

凭据不写入命令行、固件公共仓库或日志。边缘升级与云端 ACL 应能分别轮换，不使用全设备共享管理员证书。

### 6.1 思考与答案 {/* #思考与答案 */}

**问：QoS 2 是否保证业务订单只处理一次？**

答：不保证，它的协议保证有明确链路范围，业务处理仍需稳定事件身份、事务和幂等。

**问：Retained Message 是否能替代历史数据库？**

答：不能，它保存 Topic 的保留消息语义，不是通用事件历史和查询系统。
