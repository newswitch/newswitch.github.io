---
title: "CDN 的 DNS、TLS、回源、动态请求与故障分析"
sidebar_label: "02. CDN 的 DNS、TLS、回源、动态请求与故障分析"
sidebar_position: 2
description: "拆分边缘接入和回源路径，解释 Host、SNI、鉴权、动态加速及性能证据。"
tags: ["CDN", "HTTP缓存", "TLS"]
---

# CDN 的 DNS、TLS、回源、动态请求与故障分析

## 1. 两段连接、两次身份判断

客户端连接 CDN，CDN 再连接源站。客户端看到的证书有效，不代表回源证书有效；边缘 TLS 终止后还要决定回源使用 HTTP 还是 HTTPS、校验哪个名称。

回源地址、HTTP Host、TLS SNI 是不同字段。把回源 IP 改了但 Host/SNI 不匹配，会命中错误虚拟主机或证书。Host 的转发规则必须结合源站白名单和访问控制。

## 2. 动态加速不等于缓存

动态请求可通过连接复用、协议优化和回源路径选择降低部分网络开销，但仍需源站执行业务。POST、认证 API、实时流不能简单按静态内容缓存。

WebSocket、SSE 和大模型流式输出还涉及连接时长、空闲超时、缓冲与重连。首字节延迟降低不证明完整流输出变快，也不证明每个 Token 及时透传。

## 3. 观察头与时间

以下对合成示例域名的命令仅展示参数，没有访问真实站点：

```bash
curl --connect-timeout 3 --max-time 10 -sS -D - -o /dev/null https://cdn.example.com/assets/style-v3.css
```

-D - 将响应头写到标准输出，-o 丢弃正文；-sS 保留错误，超时分别约束连接与总时长。会产生网络请求，只有在目标授权后使用。

示意响应：

```http
HTTP/2 200
cache-control: public, max-age=60
age: 35
x-cache: HIT
```

x-cache 是产品自定义头，不是统一标准；一次 HIT 只说明该次请求所走路径和键的结果。HEAD 可能与 GET 走不同缓存策略，不应当作完全等价请求。

## 4. 从哪段变慢开始查

客户端 DNS、TCP/QUIC、TLS、边缘排队、回源连接、源站处理分别计时。curl 的 time_starttransfer 包含之前阶段，不是纯后端处理；边缘与源站日志用请求 ID 和时间关联。

返回 502/504 时查回源地址、SNI、证书链、网络策略、源站连接上限与处理时间；不要先跳过 TLS 验证。403 则区分 CDN 鉴权、WAF、源站授权和防盗链，不混为“网络不通”。

## 5. 源站保护与费用

限制源站入口能减少绕过 CDN，但地址白名单要随厂商发布范围维护；共享出口 IP 不一定能唯一证明来自自己的分发配置，必要时增加回源身份校验。费用拆分边缘流量、请求、跨区/跨网与回源，不用命中率直接替代成本账单。

参考：[curl write-out](https://curl.se/docs/manpage.html)、[TLS](https://www.rfc-editor.org/rfc/rfc8446)、[HTTP 语义](https://www.rfc-editor.org/rfc/rfc9110)。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：客户端证书正常，回源为何还可能 TLS 失败？**

答：两段连接使用的对端、名称、信任链和证书可能不同，需要独立验证回源握手。

**问：一次 X-Cache: HIT 能否证明整个服务不会回源？**

答：不能，键、节点、对象、有效期和请求条件不同，其余请求仍可能未命中。
