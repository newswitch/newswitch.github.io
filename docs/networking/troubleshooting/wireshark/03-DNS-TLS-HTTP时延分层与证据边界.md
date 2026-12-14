---
title: "Wireshark DNS、TLS、HTTP 时延分层与证据边界"
sidebar_label: "03. Wireshark DNS、TLS、HTTP 时延分层与证据边界"
sidebar_position: 3
description: "将解析、连接、握手、请求、首字节和结果读取分开，解释加密、复用和应用依赖对归因的影响。"
tags: [Wireshark, TShark, 网络排障]
---

# Wireshark DNS、TLS、HTTP 时延分层与证据边界

## 1. 不同阶段

DNS → TCP/相应传输 → TLS → HTTP 请求 → 服务处理/依赖 → 首字节 → 完整响应。缓存和连接复用会跳过部分阶段，HTTP/2 多路复用又使一个连接包含多个流，不能只用五元组区分每个业务请求。

同一连接的一个慢响应也不等于整个网络慢，应关联请求/流 ID 和应用 Trace。

## 2. 离线筛选

```bash
tshark -n -r learning.pcapng -Y 'dns || tls || http || http2' -T fields -e frame.number -e frame.time_relative -e _ws.col.Protocol
```

是否能正确解析取决于端口、协议识别、重组和加密，字段未出现不等于没有该业务。本文不读取实际文件。[TShark](https://www.wireshark.org/docs/man-pages/tshark.html)。

## 3. DNS

查询/响应、重试、缓存和不同解析路径都影响时延。客户端没发送 DNS 包可能因为缓存，不应立即判定 DNS 失败；解析返回地址也不证明目标服务可连接。DoH/DoT 加密时普通端口过滤看不到完整传统 DNS 问答。

## 4. TLS

握手的可见字段随协议版本变化，TLS 1.3 中部分握手内容也受加密保护。握手失败可能来自证书身份/信任、协议、时间、SNI 和网络；不能用“443 能通”排除 TLS 问题。

如果合法授权环境中使用会话密钥分析，密钥本身属于敏感材料，不进博客/工单。本文不获取、导出或使用真实密钥。[TLS 字段](https://www.wireshark.org/docs/dfref/t/tls.html)。

## 5. HTTP 与 TTFB

TTFB 包含相应排队、处理和网络，不是纯服务器计算。200 只说明协议响应状态，业务可能返回错误对象；大响应总时间还取决于客户端消费与带宽。

对加密流量，只能从连接/记录时序推断有限事实，不能声称已证明某条 SQL 卡住；需与网关、服务和数据库证据串联。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：没有 DNS 包，是否就说明应用直接绕过解析？**

答：不一定，可能是本地缓存、连接复用或加密 DNS，必须知道观测范围。

**问：TLS 成功、TTFB 很高，能否立刻判断数据库慢？**

答：只能把范围推进到后续请求路径，仍可能是队列、应用、依赖或网络，应结合服务端证据。
