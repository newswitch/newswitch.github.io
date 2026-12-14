---
title: "Wireshark 学习路线"
sidebar_label: "00. Wireshark 学习路线"
sidebar_position: 0
description: "从抓包视角、过滤与流到 TCP 时序、DNS/TLS 和双端证据，学习可复核的报文分析。"
tags: [Wireshark, TShark, 网络排障]
---

# Wireshark 学习路线

Wireshark 将观察到的报文解析为协议字段和时序，不直接知道应用所有内部状态。抓包位置、丢包、卸载、加密与时钟决定可以支持什么结论，不能把红色标记等同于根因。

## 1. 阅读路线

[采集和过滤](./01-PCAP视角抓包过滤显示过滤与流.md) → [TCP 时序](./02-TCP握手重传窗口RTT与双端证据.md) → [DNS/TLS/HTTP](./03-DNS-TLS-HTTP时延分层与证据边界.md)。

语音另读 [SIP/RTP](../../voice/sip-rtp/00-SIP与RTP学习路线.md)。采用当前正式 Wireshark/TShark 的字段文档，不因在线手册可能显示开发构建就以开发版为默认。[用户指南](https://www.wireshark.org/docs/wsug_html/index)、[字段参考](https://www.wireshark.org/docs/dfref/)。

本组只解释命令，不启动抓包、不读取真实 PCAP、不解密流量。只在授权范围采集，限制时间/对象/大小，保护内容与身份。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：Wireshark 标记 TCP Retransmission 是否足以证明交换机丢包？**

答：不能，它是基于所见报文的分析，采集缺失、乱序、卸载和端点行为都需核对。

**问：没有看到 TLS 明文是否说明抓包失败？**

答：不一定，加密协议本就不应在普通抓包里直接展示全部应用明文。
