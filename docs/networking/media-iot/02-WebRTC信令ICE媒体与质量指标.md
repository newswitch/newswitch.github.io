---
title: "WebRTC 信令、ICE、媒体与质量指标"
sidebar_label: "02. WebRTC 信令、ICE、媒体与质量指标"
sidebar_position: 2
description: "解释浏览器实时通信的协商、连接、保护和质量证据，区分 RTT 与端到端时延。"
tags: ["音视频", "WebRTC", "MQTT"]
---

# WebRTC 信令、ICE、媒体与质量指标

## 1. 建立连接经历哪些阶段

应用交换信令与 SDP，收集并交换 ICE Candidate，进行连接检查，建立所需传输与 DTLS-SRTP 等保护，再发送媒体。候选可能涉及本地地址、STUN 发现或 TURN 中继；是否直连以实际选中的 Candidate Pair 判断。

应用使用 WebSocket 或 HTTP 交换信令不代表媒体也走同一连接。WebRTC API 与协议概览分别见 [W3C Recommendation](https://www.w3.org/TR/webrtc/)、[RFC 8825](https://www.rfc-editor.org/rfc/rfc8825)。

## 2. P2P、SFU、MCU

P2P 适合部分点对点场景；SFU 选择转发接收到的流，可能配合多层编码；MCU 解码、混合与再编码。实际产品可混合多种模式，不能把“服务器参与”就等同于必然转码。

TURN 是连通性中继，不自动等于 SFU；中继增加出口、路径与容量责任，却可能是复杂 NAT 下建立连接的必要条件。

## 3. 质量不是一个 RTT

- RTT 描述往返路径估计。
- jitter 描述到达时间变化，不是总延迟。
- packetsLost 和重传需要看统计窗口、方向和 SSRC。
- framesDropped、freeze、解码耗时反映接收/播放问题。
- 可用码率和编码目标码率需要结合实际发送与拥塞控制。

浏览器 getStats 的对象与字段有规范，单位并非全部毫秒；应根据 [WebRTC Stats](https://www.w3.org/TR/webrtc-stats/)逐字段解释。不要把累计计数当成每秒速率。

## 4. 一个差分算例

两个快照相隔 10 秒，bytesReceived 从 1,000,000 增至 3,500,000，则接收有效字节速率约 2 Mbit/s。这个值不含所有链路开销，也不证明每一秒稳定。

若窗口内解码帧增加 250，对应平均 25 fps；但仍可能有短暂停顿被平均掩盖，应查看帧间隔与冻结指标。

## 5. 排障分层

信令成功无媒体：看 ICE Pair、DTLS 状态、选中地址、方向与 Codec；有包无画面：看解码、关键帧、帧丢弃和渲染；卡顿：看拥塞、丢包、Jitter Buffer、CPU/硬件解码与码率变化。

不要先扩大缓冲：它可减少抖动感知，也会提高端到端时延。缺少双方证据时，应保留结论范围。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：TURN 连接成功是否说明音视频质量足够？**

答：不说明，还需看媒体收发、带宽、丢包、编解码与播放质量。

**问：RTT 20ms 是否意味着采集到播放就是 20ms？**

答：不是，编码、缓冲、解码和渲染另有时延，RTT 也不是单向传输时间。
