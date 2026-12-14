---
title: "SDP、编解码、RTP、RTCP 与带宽"
sidebar_label: "02. SDP、编解码、RTP、RTCP 与带宽"
sidebar_position: 2
description: "解释媒体地址端口、Payload Type、Codec、采样时钟、抖动和 RTCP，计算语音分包带宽而非只看码率。"
tags: [SIP, SDP, RTP, 语音]
---

# SDP、编解码、RTP、RTCP 与带宽

## 1. SDP 描述什么

SDP 的会话与媒体行表达地址、端口、传输、格式和属性。Offer/Answer 选择双方支持的媒体参数，不能把主叫提供的全部 Codec 都当成已协商结果。

教学片段：

```text
v=0
o=learning 1 1 IN IP4 192.0.2.10
s=learning
c=IN IP4 192.0.2.10
t=0 0
m=audio 40000 RTP/AVP 0
a=rtpmap:0 PCMU/8000
a=ptime:20
```

地址为文档保留网段，不发送。m 的端口、c 的地址和 rtpmap/方向共同决定媒体；媒体端口为 0 有特殊拒绝语义，不能当正常监听端口。[SDP](https://www.rfc-editor.org/rfc/rfc8866.html)。

## 2. Payload Type 与时钟

静态类型和动态映射不同。Opus 常见动态编号不是全网固定 111，必须看实际 SDP。RTP Timestamp 使用所选媒体时钟，不必等于墙钟毫秒；Sequence Number 用于排序/丢失等分析，SSRC 标识相应同步源。

RTP 到达不等于成功解码，Codec、参数、加密和播放设备仍要匹配。[RTP](https://www.rfc-editor.org/rfc/rfc3550.html)、[Offer/Answer](https://www.rfc-editor.org/rfc/rfc3264.html)。

## 3. 从 64 kbps 到真实带宽

以 PCMU 64 kbps、20 ms 一包为教学例：每包 160 字节载荷，每秒 50 包。只计 IPv4 20 + UDP 8 + RTP 基础头 12 字节，总计 200 × 50 × 8 = 80 kbps 单向 IP 层带宽。

双向约 160 kbps，还未计以太网、VLAN、隧道、SRTP 标签和额外头。1000 路并发不能只按 1000 × 64 kbps 规划全部链路。

## 4. 抖动与丢包

Jitter 表达相应到达间隔变化估计，不是 RTT；Jitter Buffer 以等待换取平滑，过大又增加口耳时延。平均丢包相同，连续突发丢失与均匀稀疏丢失对听感可能不同，不能只用一个百分比解释质量。

## 5. RTCP 与质量

RTCP 提供发送/接收统计等反馈，报告范围、时钟和采样与真实用户听感仍不同。MOS 等质量指标可能来自模型估计，不自动等于真实人工评分；一端报告也不代表双向质量相同。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：RTP Timestamp 增加 160，是否表示过了 160 毫秒？**

答：不是，要看媒体时钟；在 8 kHz 时钟下 160 个单位对应 20 ms。

**问：PCMU 是 64 kbps，为何网络预算更大？**

答：每包协议头和链路/隧道/加密也消耗字节，分包频率决定额外带宽。
