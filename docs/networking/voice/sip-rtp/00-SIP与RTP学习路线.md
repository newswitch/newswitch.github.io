---
title: "SIP 与 RTP 学习路线"
sidebar_label: "00. SIP 与 RTP 学习路线"
sidebar_position: 0
description: "从信令、事务、对话到媒体协商、RTP/RTCP、NAT 与安全，系统理解语音通信链路。"
tags: [SIP, SDP, RTP, 语音]
---

# SIP 与 RTP 学习路线

通话是信令与媒体两条关联路径。SIP 协商和控制会话，SDP 描述媒体，RTP/SRTP 传输实际音视频，RTCP 提供相应控制反馈。SIP 200 OK 不证明双方已经听见声音。

## 1. 阅读路线

[事务和对话](./01-SIP消息事务对话注册与呼叫.md) → [SDP/RTP/RTCP](./02-SDP编解码RTP-RTCP与带宽.md) → [NAT 与安全](./03-NAT-ICE-STUN-TURN-SRTP与媒体锚定.md) → [证据与排障](./04-单通无声掉话抖动与分层排障.md)。

产品分别阅读 [FreeSWITCH](../freeswitch/00-FreeSWITCH学习路线.md) 与 [OpenSIPS](../opensips/00-OpenSIPS学习路线.md)。不发送 SIP、不注册真实号码、不拨号或抓取真实录音；示例均为合成。

## 2. 协议基线

SIP 主干以 RFC 3261 及适用更新为准；SDP 采用已取代 RFC 4566 的 RFC 8866，不能把旧编号当唯一现行定义。[SIP](https://www.rfc-editor.org/rfc/rfc3261.html)、[SDP](https://www.rfc-editor.org/rfc/rfc8866.html)、[RTP](https://www.rfc-editor.org/rfc/rfc3550.html)。

### 2.1 思考与答案 {/* #思考与答案 */}

**问：SIP 建立成功但没声音，是矛盾吗？**

答：不矛盾，信令与媒体走不同路径，SDP、NAT、端口、Codec、SRTP 或设备都可能使媒体失败。

**问：OpenSIPS 与 FreeSWITCH 是否负责相同工作？**

答：典型定位不同，前者侧重 SIP 代理/路由，后者可终止呼叫腿和处理媒体，实际模式需按配置。
