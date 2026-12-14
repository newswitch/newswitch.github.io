---
title: "NAT、ICE、STUN、TURN、SRTP 与媒体锚定"
sidebar_label: "03. NAT、ICE、STUN、TURN、SRTP 与媒体锚定"
sidebar_position: 3
description: "区分 SIP 地址修正和媒体穿越，解释候选连通、代理转发、加密及媒体网关的独立故障域。"
tags: [SIP, SDP, RTP, 语音]
---

# NAT、ICE、STUN、TURN、SRTP 与媒体锚定

## 1. 信令可达不代表媒体可达

SIP Via/Contact/Route 与 SDP 媒体地址属于不同对象。NAT 后的注册续期可能维持了信令映射，媒体 UDP 仍可能指向错误私网地址或已过期映射。

修改 SDP 地址不能自动解决 Codec、SRTP、路由、过滤和双向映射；不把任何单通都归因于一个固定“公网 IP 参数”。

## 2. STUN、TURN、ICE

STUN 帮助发现相应映射/连通信息，不能保证所有 NAT 条件下直连；TURN 提供中继，增加带宽与故障依赖；ICE 组织候选、连接检查与选择过程，不只是获取一个公网地址。[ICE](https://www.rfc-editor.org/rfc/rfc8445.html)、[STUN](https://www.rfc-editor.org/rfc/rfc8489.html)、[TURN](https://www.rfc-editor.org/rfc/rfc8656.html)。

候选、凭据、过期、优先级与实际选中 Pair 都需关联。看到某个候选可用，不代表它最终被选中或媒体持续有包。

## 3. 媒体锚定

SIP Proxy 可以与 RTP 中继协作改写协商并锚定媒体；OpenSIPS 自己的 SIP 路由不等于自动处理全部 RTP。FreeSWITCH 等 B2BUA/媒体服务可以按模式处理两条腿，但不同媒体直通/旁路策略有不同能力与限制。

信令路由和 RTP 路由分别画图，检查双向目标 IP/端口与包计数，避免只看代理入口流量。

## 4. TLS 与 SRTP

SIP over TLS 保护相应信令段，SRTP 保护媒体；一项开启不推出另一项也开启。DTLS-SRTP、SDES 等密钥方式有独立协商与信任边界，不能靠“都有证书”视为相同机制。[SRTP](https://www.rfc-editor.org/rfc/rfc3711.html)。

密钥、录音和 PCAP 都可能包含敏感通信信息，本文不采集、解密或保存真实内容。

## 5. 保活与超时

SIP 注册、信令连接、NAT 映射、媒体超时和会话计时器各有周期。固定“30 秒掉话”是线索，不是唯一诊断；可能是 ACK/路由、计时器或媒体超时，应看是哪方发 BYE 与更早证据。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：SIP TLS 已开启，媒体是否必然加密？**

答：不是，还需正确协商和执行 SRTP/相应媒体保护，信令与媒体是不同通道。

**问：STUN 查到公网地址，为什么仍需 TURN？**

答：映射/过滤及网络条件可能不允许直接双向连通，TURN 中继用于相应无法直连情况。
