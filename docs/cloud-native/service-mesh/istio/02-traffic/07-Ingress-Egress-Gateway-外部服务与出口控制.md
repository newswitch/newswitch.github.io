---
title: "Ingress/Egress Gateway、外部服务与出口控制"
sidebar_label: "07. 入口、出口与 Gateway"
sidebar_position: 7
description: "沿外部请求进入和网格访问外部服务的路径，设计 Gateway、TLS、SNI、DNS 和出口审计。"
tags: [Istio, Ingress Gateway, Egress Gateway, TLS, ServiceEntry]
---

# Ingress/Egress Gateway、外部服务与出口控制

入口或出口网关代理是独立的数据平面工作负载。Istio API 的 Gateway 描述监听配置，Kubernetes Gateway API 的同名对象由相应控制器处理；实际转发由代理完成，Istiod 不经手业务请求。入口故障与应用 Sidecar 故障要分别扩容和排查；出口 Gateway 也不能天然阻止工作负载绕过网络策略。

## 1. Ingress 路径

```text
Client → DNS → LB → Ingress Gateway Listener
→ TLS终止/透传 → Route → Service Cluster
→ mTLS到Workload → Application
```

证书 SAN、SNI、Gateway Listener、Route Host 和 LB 健康检查必须一致。TLS Passthrough 与 Termination 使用不同的路由信息和证书位置。

### 1.1 入口能连上，为什么只有 gRPC 调用失败

假设入口要把 `/quote.Price/Get` 转给 `catalog/price-rpc`，并允许灰度版本。客户端与网关协商成功，只证明了下游一段连接。网关建立的上游连接还要满足后端协议。

| 连接 | 分别看什么 | 特别容易漏掉的点 |
| --- | --- | --- |
| 客户端到入口 | 外部端口、TLS 的 SNI、证书与 ALPN；明文则确认双方支持明文 HTTP/2 | 四层 LB 上配置 TCP，不代表后面的七层网关也只能看见 TCP |
| 网关解析路由 | HTTP/2 的 `:authority`、`:path`，或 GRPCRoute 上的服务名和方法名 | TLS 透传时只能按可见的连接信息选路，不能按加密的方法名切流 |
| 网关到应用 | 目标 Service 的协议、上游 Cluster 是否用 HTTP/2、后端实际监听端口 | HTTP/2 在网关终止后，不能推断下一段也会自动使用 HTTP/2 |
| 应用返回 | 上游地址、版本、`grpc-status`、Deadline 与客户端取消 | HTTP 200 仍可能伴随非零 gRPC 状态 |

Istio 网关代理转发到明文 gRPC 后端时，可以在 Service 的端口上明确协议。以下是 `spec.ports` 的一项；协议名不是 Kubernetes 的传输层 `protocol` 值。

```yaml
- name: grpc-price
  protocol: TCP
  port: 50051
  targetPort: 9090
```

```bash
kubectl -n catalog get svc price-rpc -o yaml
kubectl -n catalog get endpointslice -l kubernetes.io/service-name=price-rpc
istioctl proxy-config clusters ingress-pod -n edge --fqdn price-rpc.catalog.svc.cluster.local -o json
```

把 `ingress-pod` 换为实际入口代理。若普通 HTTP 健康检查成功，却没看见后端 RPC，先在入口的目标 Cluster 查询 HTTP/2 协议选项，再对照后端是否还要求应用层 TLS。若后端已经执行且 `grpc-status=4`，则优先核对截止时间；它不说明任何一侧可以安全重复提交写操作。

[ACK 的 gRPC 入口示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-an-ingress-gateway-to-access-a-grpc-service-in-an-asm-instance)使用明文测试入口，不能把示例监听端口和安全边界照搬到公网。迁移时对照 [Istio 网关协议选择](https://istio.io/latest/docs/ops/configuration/traffic-management/protocol-selection/)、[gRPC HTTP/2 帧与状态](https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-HTTP2.md)及[状态码含义](https://grpc.io/docs/guides/status-codes/)。

## 2. Gateway 部署

Gateway 与控制平面解耦部署，设置 HPA、PDB、拓扑分散、连接排空、最大连接和资源限制。LB 探针应识别 Ready，避免把正在终止的 Pod 继续接流量。

## 3. Egress 路径

以 Sidecar 模式下的 [Istio Egress Gateway](https://istio.io/latest/docs/tasks/traffic-management/egress/egress-gateway/) 为例。应用请求外部 API，先分清哪一段由谁建立连接：

```text
应用 → 本地 Sidecar → Egress Gateway → 外部 API
          第一次选路          第二次选路
```

`ServiceEntry` 描述外部服务与端口，`Gateway` 配置网关监听，`VirtualService` 分别让网格内请求指向出口网关、让网关上的匹配流量转向外部服务。再核对 `DestinationRule` 与实际 TLS 设置。只注册服务不会自动产生这两段路由。Ambient 的转发组件和策略生效点不同，不能把 Sidecar 换成 ztunnel 就照搬。

**连接在哪里结束？** 假设每段都用 TCP 代理、没有连接复用，按应用到 Sidecar、Sidecar 到网关、网关到对端分别看三段 TCP；它们各自握手和超时，并不要求三段源端口相同。HTTPS 透传时，内层 TLS 握手仍可由应用与外部服务完成，代理可按可见的 SNI 选路，不能直接读取加密的 HTTP 路径。若约定由网关对外发起 TLS，则检查网关的证书信任、SNI 与目标端口。网格内部的 mTLS 是另一层，不能证明外部证书校验成功。

**哪一段失败？** Sidecar 选中网关却没有可用端点，先查网关 Service 与就绪状态；网关收到请求却连不上外部，再从网关所在网络检查 DNS、策略和[出口 SNAT](../../../../networking/kubernetes/cni/06-Pod出站网络与固定出口排障.md)。核对两侧代理实际加载的路由、集群和访问日志，区分代理自己生成的错误与上游响应。

要强制经过出口网关，还需要相应的网络策略和边界防火墙约束直接出站。仅有路由不是授权边界，网关副本也不天然共享一个公网地址。

## 4. DNS 与动态地址

外部服务通过 DNS 变化时，理解 Sidecar/Gateway 的 DNS 解析模式、TTL 和连接复用。把巨大公网域名集合注册为 ServiceEntry 会扩大配置；通配 SNI 也会扩大出口权限。

## 5. 出口安全

- 默认拒绝还是默认允许要有迁移计划；
- 按 Service Account、Namespace、Host、端口授权；
- TLS 校验 CA/SAN，禁止长期跳过；
- 记录源身份、目标 Host/SNI、Bytes、状态和延迟；
- 保护代理免受任意目标和 SSRF；
- 外部 Secret/Token 不由网格明文记录。

## 6. 排障

入口按 DNS/LB → Listener → Filter Chain/SNI → Route → Cluster → Endpoint；出口按 DNS → ServiceEntry → Route → Egress Gateway → Firewall/NAT → 外部 TLS。使用同一请求 ID 对齐 LB、Envoy 与应用日志。

参考：[Istio Ingress](https://istio.io/latest/docs/tasks/traffic-management/ingress/)、[Egress](https://istio.io/latest/docs/tasks/traffic-management/egress/)。
