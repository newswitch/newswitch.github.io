---
title: "SLB 产品族、ALB、NLB、CLB 与请求路径"
sidebar_label: "01. 产品族与请求路径"
sidebar_position: 1
description: "区分阿里云 ALB、NLB、CLB 的处理层次，沿监听、转发规则、后端组、TLS 和源地址解释数据路径。"
tags: [阿里云, SLB, ALB, NLB, CLB]
---

# SLB 产品族、ALB、NLB、CLB 与请求路径

“SLB”可能指负载均衡产品族，也可能在旧资料中指后来称为 CLB 的产品。先确认具体资源类型，再讨论监听、协议、功能和性能，不能把不同 API 的参数混在一份配置中。

## 1. 三类产品如何理解

| 产品 | 主要关注 | 典型阅读重点 |
| --- | --- | --- |
| ALB | 应用层 HTTP/HTTPS 等流量处理 | Host/Path 等规则、TLS、应用可观测性 |
| NLB | 网络层连接与传输，及适用 TLS 卸载 | TCP/UDP/TCPSSL、连接规模、源地址和排空 |
| CLB | 传统四层与基础七层能力 | 现有监听、规格与迁移兼容 |

这是定位表，不是所有协议、版本与地域的完整功能矩阵。NLB 并不等于“永远不能终止 TLS”；应按监听协议确认。性能数字也受规格与实际路径约束，不能把官网上限当作当前实例保底。参见 [SLB 产品族](https://www.alibabacloud.com/help/en/slb/product-overview/slb-overview)。

## 2. 监听、规则、后端组分别是什么

监听定义对外协议和端口；七层规则在适用产品中选择路由；后端组定义可转发的目标及相关策略；健康检查决定目标是否满足接纳流量的条件。

```mermaid
flowchart LR
    A[客户端与 DNS] --> B[监听端口与 TLS]
    B --> C[适用转发规则]
    C --> D[后端组与健康状态]
    D --> E[ECS 或 Pod 后端]
    E --> F[应用与依赖]
```

这个图按七层入口解释职责，四层产品不会因此自动理解所有 HTTP 路径。后端类型、地址注册和跨网络能力以目标产品为准。

## 3. TLS 终止在哪里

TLS 可在负载均衡终止，也可按支持模式透传到后端。前端 HTTPS 不代表后端连接自动也加密；前端到入口和入口到后端是两个可能不同的安全链路。

需要分别确认客户端证书信任、SNI/域名、证书到期、TLS 参数、后端协议和后端证书验证。只上传证书、没有选择正确监听和域名，不会自动修复所有 TLS 问题。

## 4. 源地址与身份不能混用

应用看到的连接源地址可能是客户端、入口或经转换后的地址，取决于产品、协议和配置。七层代理可使用请求头传递客户端地址，但只有经过可信入口处理的头才可用于受控判断，不能直接信任互联网上任意提供的 `X-Forwarded-For`。

四层场景可能涉及源地址保持或 PROXY Protocol 等机制，必须同时检查两端支持与实际配置。不要在后端不支持时单方面启用额外协议头，也不要因主机抓包看到入口地址就直接认定来源追踪失效。

### 4.1 后端只看到入口 IP，先按监听类型选证据

四层、七层描述的是负载均衡器理解什么协议，不直接回答“服务器看到谁”。先按具体产品的监听、服务器组和地址族确定来源如何传递，再看中间是否还有第二次代理。

| 场景 | 第一个接收进程要检查什么 |
|---|---|
| [ALB HTTP/HTTPS](https://help.aliyun.com/zh/slb/application-load-balancer/preserve-client-ip-addresses) | 回源连接的直接对端通常是 ALB。核对监听怎样处理 XFF，再看接收端实际采用了哪个值 |
| [NLB 四层入口](https://help.aliyun.com/zh/slb/network-load-balancer/use-cases/obtain-client-ip-addresses) | 核对服务器组的客户端地址保持。IPv6 访问 IPv4 后端、TCPSSL 监听、IP 类型服务器组等场景，按产品说明核对 PROXY Protocol v2 支持 |
| [CLB 四层入口](https://help.aliyun.com/zh/slb/classic-load-balancer/use-cases/enable-proxy-protocol-for-a-layer-4-listener-to-retrieve-client-ip-addresses/) | 常规保源路径可直接观察来源；跨族如 IPv6 到 IPv4 需另核对连接前缀，不能把普通 IPv4 结论照搬过来 |

**反例：IPv6 用户，回源连接只有 IPv4。** 在该 IPv4 连接的网络层源地址字段中放不下原来的 IPv6 地址。若需保留完整来源，就需要上层元数据。对本文所列 NLB 路径，接收方只支持文本 v1 不够。若它再把请求转给应用，还要确认下一段如何传递。对 ALB，后端有 XFF 也不表示客户端已通过身份认证。

对照[接收与发送前缀](../../../../networking/load-balancing-proxy/nginx/03-protocols/18-Nginx-Stream-TCP-UDP-TLS-Preread与PROXY-Protocol.md)和[可信代理链](../../../../networking/kubernetes/service-routing/13-客户端真实IP与多级代理信任边界.md)。由 Kubernetes 协调入口时，先核对目标控制器和版本能表达哪些配置，不要只按产品支持清单假定对应注解存在。

## 5. 与 Kubernetes Service/Ingress 的关系

云入口和 Kubernetes 内部转发是不同层。具体控制器可能把 ECS、节点端口或 Pod 地址注册成后端，路径不同会影响源地址、健康检查、端口和网络策略。

Ingress 对象创建成功不等于云负载均衡已完成配置，也不等于证书与后端均健康。需要看控制器事件、云资源状态和真实请求，避免云控制台手工修改被控制器下一轮覆盖。

## 6. 自检与解答

**问题：资料都写 SLB，是否可以照抄相同监听参数？**

不能。先确认 ALB/NLB/CLB 和对应 API/规格，不同产品处理层次与参数不同。

**问题：客户端使用 HTTPS，后端是否必然也是 HTTPS？**

不必然。TLS 可能在入口终止，后端协议需要独立配置和验证。

**问题：应用收到客户端 IP 请求头，是否就能用于身份授权？**

不能直接这样使用。先建立可信代理边界，处理可伪造头和实际来源链；网络地址也不是完整业务身份。
