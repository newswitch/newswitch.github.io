---
title: "Nginx 从零到精通学习路线"
sidebar_label: "00. Nginx 从零到精通学习路线"
sidebar_position: 0
description: "从配置与 HTTP/Stream 数据路径，深入事件循环、Upstream、TLS、缓存、动态服务发现、Kubernetes、性能容量、扩展模块和源码。"
tags: [Nginx, HTTP, Stream, 反向代理, 负载均衡, Kubernetes, 源码, 学习路线]
---

# Nginx 从零到精通学习路线

本路线从请求路径出发，依次讲解部署、配置解析、HTTP/1.1/2/3、反向代理、负载均衡、缓存、HTTPS、WebSocket/SSE/gRPC、TCP/UDP Stream、安全、动态服务发现、Kubernetes、性能分析、生产运维与故障排查，并把脚本扩展和源码数据结构放回完整请求链路中理解。

截至 2026-12-03，官方 Stable 为 1.30.8，Mainline 为 1.31.10；Mainline 是正式发行分支，
不等于 Alpha/Beta，但也不能与 Stable 的维护节奏混为一谈。生产选择分支后固定批准补丁和模块构建清单，
不能只记录 `nginx/1.x`。[官方发行分支](https://nginx.org/en/download.html)。

OpenResty 当前正式包为 1.31.9.1，是另一组经过组合的 Nginx/LuaJIT/模块制品，
不能因普通 Nginx 出了更新，就直接替换其内部组件。扩展能力和兼容边界见
[模块与 OpenResty](./01-core/21-Nginx模块动态模块njs-Lua-OpenResty与扩展边界.md)，发行依据见
[OpenResty 官方下载](https://openresty.org/en/download.html)。

## 1. 一次请求

```text
Client TCP/TLS
  → listen socket / accept
  → Worker event loop(epoll/kqueue)
  → connection / HTTP parser
  → server_name + location match
  → rewrite/access/content/filter phases
  → upstream selection / connection pool
  → proxy response / filter / log
```

## 2. 课程结构

| 编号 | 文章 | 优先级 |
| --- | --- | --- |
| G00 | Nginx 从零到精通学习路线 | P0 |
| G01 | [Nginx 解决什么问题与一次请求完整路径](./01-core/01-Nginx解决什么问题与一次请求完整路径.md) | P0 |
| G02 | [Package、源码、Docker 与 Kubernetes 多种部署](./02-proxy-content/02-Nginx-Package源码Docker与Kubernetes部署.md) | P0 |
| G03 | [配置上下文、指令继承、变量、Location 与 Reload](./01-core/03-Nginx配置上下文指令继承变量Location与Reload.md) | P0 |
| G04 | [Reverse Proxy、Upstream、负载均衡、健康与重试](./02-proxy-content/04-Nginx反向代理Upstream负载均衡健康与重试.md) | P0 |
| G05 | [Nginx HTTPS、TLS 握手、证书与性能](./02-proxy-content/05-一文搞懂-Nginx如何配置HTTPS.md) | P0 |
| G06 | [静态文件、Sendfile、Buffer、Compression 与 Cache](./02-proxy-content/06-Nginx静态文件Sendfile-Buffer压缩与Cache.md) | P0 |
| G07 | [Master/Worker、Event Loop、Accept、连接与定时器](./01-core/07-Nginx-Master-Worker事件循环连接与定时器.md) | P0 |
| G08 | [HTTP Phase、Module、Subrequest、Filter 与变量源码](./01-core/08-Nginx-HTTP-Phase-Module-Subrequest与Filter源码.md) | P2 |
| G09 | [限流、限连、鉴权、WAF 边界与安全加固](./04-production/09-Nginx限流限连鉴权WAF与安全加固.md) | P1 |
| G10 | [Nginx 大模型网关日志配置与请求观测](./04-production/10-Nginx大模型网关日志配置实践.md) | P1 |
| G11 | [Worker、连接、CPU、内存、带宽与容量压测](./04-production/11-Nginx-Worker连接CPU内存带宽与容量压测.md) | P1 |
| G12 | [高可用、Keepalived/LB、热升级、灰度与故障 Runbook](./04-production/12-Nginx高可用Keepalived热升级灰度与Runbook.md) | P1 |
| G13 | [Nginx 源码架构与基础数据结构](./01-core/13-nginx源码分析-基础数据结构.md) | P2 |
| G14 | [Nginx 内存池与基础数据结构实现](./01-core/14-nginx源码解析-基础数据结构（一）.md) | P2 |
| G15 | [HTTP/1.1、HTTP/2、HTTP/3 请求解析、连接与流控](./03-protocols/15-Nginx-HTTP1-HTTP2-HTTP3请求解析连接与流控.md) | P0 |
| G16 | [WebSocket、SSE、gRPC、FastCGI 与流式代理](./03-protocols/16-Nginx-WebSocket-SSE-gRPC-FastCGI与流式代理.md) | P0 |
| G17 | [DNS、Resolver、动态 Upstream 与服务发现](./03-protocols/17-Nginx-DNS-Resolver动态Upstream与服务发现.md) | P1 |
| G18 | [Stream、TCP/UDP、TLS Preread 与 PROXY Protocol](./03-protocols/18-Nginx-Stream-TCP-UDP-TLS-Preread与PROXY-Protocol.md) | P1 |
| G19 | [日志、指标、Tracing、调试与故障排查](./04-production/19-Nginx日志指标Tracing调试与故障排查.md) | P0 |
| G20 | [Kubernetes Ingress、Gateway API 与生产运维](./04-production/20-Nginx-Kubernetes-Ingress-Gateway与生产运维.md) | P1 |
| G21 | [模块、动态模块、njs、Lua/OpenResty 与扩展边界](./01-core/21-Nginx模块动态模块njs-Lua-OpenResty与扩展边界.md) | P2 |
| G22 | [核心监控指标采集与告警](./04-production/22-Nginx核心监控指标采集与告警.md) | P1 |

## 3. 学习阶段

### 3.1 配置和数据路径 {/* #配置和数据路径 */}

完成 G01～G06、G15～G18。要能通过 `nginx -T` 还原最终配置，解释 server/location 选择、HTTP 版本差异、请求头改写、Upstream 重试、DNS 更新、流式 Buffer 和 Stream 四层代理，而不是只会粘贴 Location 片段。

### 3.2 内核与源码 {/* #内核与源码 */}

完成 G07～G08、G13～G14、G21。重点理解一个 Worker 通过事件循环服务大量连接，HTTP Phase/Filter 怎样执行，以及 CPU 密集模块或阻塞脚本为何仍会卡住该 Worker。

### 3.3 生产治理 {/* #生产治理 */}

完成 G09～G12、G19～G20。建立并发连接、请求率、响应大小、上下行带宽、TLS CPU、Upstream 延迟、Buffer/Cache、日志量和 Kubernetes 滚动排空的容量模型。

## 4. P0 验收题

- Master 与 Worker 分别做什么，Reload 时旧连接怎样排空？
- `location` 匹配顺序为什么容易产生安全绕过？
- `proxy_pass` 是否带 URI 时转发路径有什么差异？
- Upstream 返回 500、连接超时、读超时是否都应重试？
- Buffering 为什么既能保护慢客户端，也可能增加磁盘和延迟？
- `proxy_cache_bypass` 与 `proxy_no_cache` 分别控制什么？
- HTTP/2 Connection 与 Stream 为什么要分别限额？
- SSE、WebSocket、gRPC 的 Buffer 和超时边界有什么不同？
- DNS 已更新，Nginx 为什么仍可能访问旧 Pod？
- TLS Preread 为什么能按 SNI 路由，却不能按 HTTP Path 路由？
- Keepalive 是客户端连接、Upstream 连接还是两者？
- CPU 低但请求排队，应看 Worker connection、accept、upstream 还是网络？
- Nginx Active 很低但业务 P99 高，怎样分离网关时间与上游时间？
- Ingress 对象存在，为什么数据面可能仍未生成对应路由？
- Lua 使用协程后，哪些调用仍可能阻塞 Worker？

### 4.1 参考答案

以下与上面的题目逐项对应；完整配置和例外条件应回到对应章节阅读。

1. Master 读取配置、管理 Worker；Worker 执行请求。Reload 成功后新 Worker 接新连接，旧 Worker 停止接收并处理已有连接；长连接和排空期限仍会影响退出时间。
2. 精确、最长前缀与正则匹配并非按视觉顺序统一执行；内部重定向还可能重新选 Location。鉴权只配在一个看似覆盖全站的块里，其他匹配路径可能没有同样保护。见 [Location 与继承](./01-core/03-Nginx配置上下文指令继承变量Location与Reload.md)。
3. 普通前缀 Location 中，`proxy_pass` 带 URI 时用该 URI 替换匹配的规范化路径部分；不带 URI 时通常传递原请求 URI，已发生 Rewrite 等情形需单独分析。正则 Location、变量和命名 Location 不能机械套用这条简化规则。[官方 URI 规则](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass)。
4. 不能全部重试。要同时判断失败阶段、配置允许的状态、尝试次数、剩余时间，以及请求是否可能已产生副作用；已向客户端发送响应后也不能任意切换。见 [Upstream 与重试](./02-proxy-content/04-Nginx反向代理Upstream负载均衡健康与重试.md)。
5. 响应 Buffer 可以先从上游读取，再逐步发送给慢客户端，减少上游连接占用；代价是内存、临时磁盘与可能的流式等待。它不是整份响应必须读完才能发送，也不是开启后必定更快。
6. `proxy_cache_bypass` 控制本次是否从缓存读取；`proxy_no_cache` 控制本次上游响应是否写入缓存。保护个性化响应时往往要分别考虑这两个方向。[缓存指令](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_cache_bypass)。
7. 一条 HTTP/2 连接能承载多个并发 Stream。只限连接数，仍可能产生大量请求、内存和上游工作；需结合协议并发流与业务并发一起限制。
8. SSE 要及时刷新并处理心跳；WebSocket 需要正确升级并维持隧道；gRPC 按 HTTP/2 与对应代理模块工作。连接、读写间隔和业务总时长不是一个超时，不能复制同一份 Buffer/超时配置。见 [流式协议](./03-protocols/16-Nginx-WebSocket-SSE-gRPC-FastCGI与流式代理.md)。
9. 名称可能只在加载配置时解析，也可能受 Resolver 缓存或连接复用影响。先查实际解析模式、TTL、支持的动态 Upstream 能力与存量连接，不把修改 DNS 等同于即时换后端。见 [动态发现](./03-protocols/17-Nginx-DNS-Resolver动态Upstream与服务发现.md)。
10. TLS Preread 在未解密的握手阶段读取可见信息；HTTP Path 在加密的应用数据中，不能直接读取。SNI 也不是在所有客户端和加密握手方案下都可见。
11. 两边都有：客户端到 Nginx、Nginx 到 Upstream 是独立连接与复用配置。一边启用 Keepalive，不会自动保证另一边建立连接池。
12. 先按时间线查看 accept/连接槽、文件描述符、Worker 事件循环、Upstream 连接与响应等待，再关联网络重传、队列和限流。CPU 低只能排除一部分计算瓶颈，不能证明没有排队。
13. 关联 `$request_time`、上游连接/首响应/响应时间与应用 Trace；多次重试的字段可能包含多个值。注意请求体接收、客户端慢读和流式持续时间，不把两个时间简单相减就当成网关纯 CPU 时间。见 [日志与排障](./04-production/19-Nginx日志指标Tracing调试与故障排查.md)。
14. Ingress 只是声明。还要查是否有负责它的 Controller、IngressClass、事件、后端 Endpoint、配置生成/Reload 结果以及实际数据面。对象存在不能证明已被协调。
15. 普通同步文件 I/O、阻塞 SDK/C 库、长 CPU 循环、大 JSON/正则计算仍可能卡住 Worker。协程只对支持让出执行权的路径有效，不能自动改造任意函数。见 [脚本扩展边界](./01-core/21-Nginx模块动态模块njs-Lua-OpenResty与扩展边界.md)。

## 5. 与 Higress/Envoy 的边界

```text
Nginx：成熟 Web Server / Reverse Proxy / 静态配置与模块生态
Envoy：面向动态服务发现、xDS、L4/L7 Filter 和可观测性的通用数据面
Higress：基于 Istio/Envoy 的云原生 API/AI 网关产品层
```

选型要看动态配置、协议、Kubernetes/Gateway API、插件、AI 流式、运维模型和团队经验，不只比较单次压测 QPS。

## 6. 官方资料

- [Nginx Documentation](https://nginx.org/en/docs/)
- [Nginx Source](https://github.com/nginx/nginx)

配置指令需要映射到对应的请求阶段和源码模块，才能把“会配置”与“懂执行过程”连接起来。
