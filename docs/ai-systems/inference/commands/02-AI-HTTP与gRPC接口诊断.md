---
title: "AI HTTP 与 gRPC 接口诊断"
sidebar_label: "02. AI HTTP 与 gRPC 接口诊断"
sidebar_position: 2
description: "使用 curl、jq、openssl s_client 与 grpcurl 验证健康检查、模型元数据、流式推理、TLS、超时和网关链路。"
tags: [HTTP, gRPC, curl, grpcurl, SSE, TLS, 推理服务]
---

# AI HTTP 与 gRPC 接口诊断

接口返回HTTP 200不代表一次生成成功：SSE可能在首Token后中断，网关可能返回缓存结果，客户端超时可能发生在服务仍计算时，gRPC health通过也不代表模型已加载。

## 1. 分层探测

```text
DNS/TCP/TLS
→ Gateway/Ingress认证与路由
→ 进程存活
→ 模型就绪与身份
→ 非流式最小请求
→ 流式首Token与结束标记
→ 取消/超时传播
→ 负载下SLO
```

基础网络、TLS命令详见网络命令库；这里聚焦AI协议语义。

## 2. curl请求计时 `[R/A]`

```bash
curl --silent --show-error --output response.json \
  --write-out 'code=%{http_code} dns=%{time_namelookup} connect=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}\n' \
  --connect-timeout 3 --max-time 30 \
  http://service:8000/v1/models
```

关键参数：`-sS`、`-o`、`-w`、`--connect-timeout`、`--max-time`、`--retry`、`--retry-all-errors`、`--resolve`、`--noproxy`、`--http1.1`、`--http2`、`--trace-time`、`--trace-ascii`。请求重试可能导致重复推理和成本，应只对幂等探测使用。

## 3. OpenAI兼容请求 `[A]`

```bash
curl -sS http://service:8000/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $AI_API_TOKEN" \
  -H 'X-Request-ID: probe-001' \
  --data @request.json | jq .
```

令牌从环境/Secret注入，不在日志中展开。固定请求应包含model、messages、temperature=0、max_tokens和stream值；保存响应中的模型名、usage、finish reason和请求ID。

## 4. SSE流式完整性 `[A]`

```bash
curl -N -sS \
  --max-time 60 \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $AI_API_TOKEN" \
  --data @stream-request.json \
  http://service:8000/v1/chat/completions
```

客户端要记录：请求发出、响应头、首个非空data事件、每个chunk、结束标记、连接关闭和退出码。TTFB不一定等于TTFT；代理缓冲可能把多个事件合并。用 `-N` 禁用curl输出缓冲，同时检查Ingress的响应缓冲设置。

### 4.1 curl 自己会不会先把正常的流切断

上例的 `-N` 等价于 `--no-buffer`。更重要的是 [`--max-time 60`](https://everything.curl.dev/usingcurl/timeouts.html)：它限制这次传输的总时间，包含连接准备和读取响应，不是“允许 60 秒没有 Token”。

```text
t=0.000    请求开始
t=0.250    收到 HTTP 200
t=0.400    收到只包含角色的事件
t=2.100    首段非空正文
t=59.950   仍在收到正文
t=60.000   curl 退出码 28，未见接口终止事件
```

退出码 28 表示 curl 遇到超时，单独看它不能确定是哪一个计时器。若实际参数与上例相同、持续有正文且总时间正好触顶，优先核实客户端总上限。首个非空事件也可能只有角色或元数据；本例客户端首正文用时 2.1 秒。没有逐 Token 标记时，不能把它当作引擎内部首 Token 时间。

反例：curl 正常退出，但终止事件缺失。传输正常结束不证明业务完整。对照[按协议判断正常结束](../../../networking/kubernetes/service-routing/14-长连接与流式请求的超时摘流和重试.md)。

## 5. TLS和路由隔离

```bash
openssl s_client -connect gateway.example:443 -servername ai.example </dev/null
curl --resolve ai.example:443:<ip> https://ai.example/health
```

`--resolve` 可绕过DNS但保留Host/SNI，用于区分DNS和网关；不要使用 `-k/--insecure` 作为生产修复，只可在受控诊断中证明证书校验是变量。

## 6. grpcurl `[R/A]`

```bash
grpcurl -plaintext service:8001 list
grpcurl -plaintext service:8001 describe grpc.health.v1.Health
grpcurl -plaintext -d '{"service":""}' service:8001 grpc.health.v1.Health/Check
```

TLS场景：

```bash
grpcurl -cacert ca.pem \
  -authority ai.example \
  -H "authorization: Bearer $AI_API_TOKEN" \
  service:443 package.Service/Method
```

重要参数：`-plaintext`、`-insecure`、`-cacert`、`-cert`、`-key`、`-authority`、`-H`、`-d`、`-import-path`、`-proto`、`-protoset`、`-max-time`、`-connect-timeout`、`-v`。服务关闭reflection时必须提供proto/protoset；这是正常安全配置，不等于gRPC不可用。

### 6.1 Health/Check 成功，为什么流式 RPC 仍会失败

对照 [gRPC over HTTP/2](https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-HTTP2.md)，下面是简化后的观测，不是 grpcurl 的固定格式：

```text
RPC A   HTTP 200   messages=8    grpc-status=0
RPC B   HTTP 200   messages=8    grpc-status=4
RPC C   HTTP 200   messages=8    transport_reset=true   trailers=missing
```

A 的 RPC 状态成功，仍应按业务协议核对返回内容。B 已收到八条消息，但最终状态为 [DEADLINE_EXCEEDED](https://grpc.io/docs/guides/status-codes/)。C 缺少服务端结束状态，客户端可能根据传输错误合成状态，不能当作服务端明确返回了某个错误码。反过来，立即失败还可能只返回 Trailers-Only，不保证一定先有业务消息。

健康 RPC 和模型流式 RPC 的方法、路由、运行时间与消息大小都不同。比较时至少记录方法、截止时间、消息数、最终状态来自哪里。参见[HTTP/2 流与连接排空](../../../networking/load-balancing-proxy/envoy/07-HTTP-gRPC-WebSocket与TCP-UDP协议代理.md)。

## 7. 网关和服务对照

对同一请求依次测试：Pod localhost、Service、Ingress/Gateway、外部域名。保持请求体、模型、Token和超时一致，分别记录请求ID。只有这样才能判断延迟或错误在哪一层引入。

## 8. 常见故障

| 现象 | 判断 |
|---|---|
| health 200、模型请求404 | 路由前缀、模型名、API版本或服务尚未加载 |
| 非流式成功、流式超时 | 代理缓冲、idle timeout、SSE结束语义、客户端解析 |
| 首Token快、总耗时长 | Decode慢、输出过长、客户端背压或网络吞吐 |
| 499/取消后GPU仍忙 | 对齐该请求的取消、调度和结束记录；整卡忙也可能来自其他任务 |
| gRPC UNAVAILABLE | DNS/TCP/TLS/HTTP2、Service端口和连接池 |
| gRPC UNIMPLEMENTED | 方法/协议版本错误或reflection关闭，提供proto验证 |
| 401只发生在网关 | Header转发、Token受众/范围、网关策略 |

## 9. 掌握标准 {/* #掌握标准 */}

能分开DNS、TLS、路由、模型就绪和推理语义；能验证SSE完整结束；能使用proto诊断关闭reflection的gRPC；能通过同请求逐层对照定位网关问题。

## 10. 官方资料 {/* #官方资料 */}

- [curl manual](https://curl.se/docs/manpage.html)
- [grpcurl](https://github.com/fullstorydev/grpcurl)
