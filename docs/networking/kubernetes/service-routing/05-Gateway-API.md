---
title: "Gateway API"
sidebar_label: "05. Gateway API"
sidebar_position: 5
description: "以 Gateway API v1.7.0 区分资源、发布通道与控制器能力，解释路由绑定、匹配、跨命名空间授权、TLS 和重试边界。"
tags: [Kubernetes, 服务发现, 学习路线]
---

# Gateway API

Gateway API 定义流量配置契约，Controller 和代理才实际编程、转发。本文以 **v1.7.0 正式发行包**为当前入口；
项目正式发布不表示包中全部 API、字段和实现都具有相同成熟度。

## 1. 概述 {/* #概述 */}

Gateway API 是由 Kubernetes SIG-NETWORK 管理的开源项目，旨在为 Kubernetes 生态系统提供现代化的服务网络 API。自 2023 年 GA 以来，Gateway API 已支持多协议路由、角色分离和灵活策略配置，成为 Ingress 的下一代替代方案。

Gateway API 作为替代 [Ingress](./04-Ingress.md) 的下一代资源，既可以处理南北向流量，还可以处理东西向流量。关于 Gateway API 的详细介绍和发展趋势，请参考 [Gateway API：Kubernetes 和服务网格入口中网关的未来](https://jimmysong.io/zh/blog/why-gateway-api-is-the-future-of-ingress-and-mesh/)。

目前已有大量网关和服务网格项目支持 Gateway API，详细的[支持状况](https://gateway-api.sigs.k8s.io/implementations/)可在官方文档中查看。

### 1.1 四个版本维度

| 维度 | 需要确认的内容 |
| --- | --- |
| 项目发布 | 如 v1.7.0，固定 CRD 包及发布说明 |
| 发布通道 | Standard 与 Experimental，不能因项目正式就混装实验资源 |
| 对象版本 | 如 HTTPRoute 的 `gateway.networking.k8s.io/v1`，与项目号不是一回事 |
| Controller 一致性 | 支持哪些 Core/Extended 特性、协议、策略与状态条件 |

v1.7.0 将 HTTPRoute 的重试配置纳入 Standard，但具体 Backoff 行为仍有实现差异。
已有 `v1` 对象也不能证明某个 Controller 实现该对象所有可选能力。
[v1.7.0 发布说明](https://github.com/kubernetes-sigs/gateway-api/releases/tag/v1.7.0)。

## 2. 设计理念 {/* #设计理念 */}

Gateway API 通过分层架构和面向角色的接口设计，提升了网络配置的表现力和可扩展性。

### 2.1 分层架构 {/* #分层架构 */}

Gateway API 将网络配置分解为不同关注点，实现配置解耦和角色分离。

![Gateway API 的分层架构](/images/k8s/service-discovery/gateway/gateway-api.svg)

### 2.2 面向角色的设计 {/* #面向角色的设计 */}

为不同场景定义了四类角色：

- 基础设施提供方：提供 GatewayClass 实现
- 集群运维人员：管理 Gateway 实例
- 应用开发者：定义路由需求
- 应用管理员：配置应用级策略

![Gateway API 管理时的角色划分](/images/k8s/service-discovery/gateway/gateway-roles.webp)

## 3. 相比 Ingress 的优势 {/* #相比-ingress-的优势 */}

Gateway API 在表现力、扩展性、角色分离、通用性、基础设施共享和类型化后端引用等方面均有显著提升，并支持跨命名空间路由绑定。

## 4. 资源模型详解 {/* #资源模型详解 */}

Gateway API 由多种资源组成，分别承担不同的网络管理职责。

下面是资源形状示例，不是一组可独立部署的清单：`example.com/gateway-controller` 必须换成实际 Controller；
Namespace、Service、证书和命名地址也必须存在。HTTP Listener 允许的 Namespace 需要带
`environment: production` 标签；HTTPS Listener 也要显式设置相应 allowedRoutes，不能假定自动继承另一个 Listener。

### 4.1 GatewayClass {/* #gatewayclass */}

定义网关类，由基础设施提供方创建，支持参数化配置。

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: GatewayClass
metadata:
  name: cloud-gateway
spec:
  controllerName: "example.com/gateway-controller"
  description: "云服务提供商的网关实现"
```

### 4.2 Gateway {/* #gateway */}

描述外部流量如何路由到集群服务，支持多监听器和灵活的 TLS 配置。

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: production-gateway
  namespace: gateway-system
spec:
  gatewayClassName: cloud-gateway
  listeners:
  - name: http
    port: 80
    protocol: HTTP
    allowedRoutes:
      namespaces:
        from: Selector
        selector:
          matchLabels:
            environment: production
  - name: https
    port: 443
    protocol: HTTPS
    hostname: "*.example.com"
    allowedRoutes:
      namespaces:
        from: Selector
        selector:
          matchLabels:
            environment: production
    tls:
      mode: Terminate
      certificateRefs:
      - kind: Secret
        name: wildcard-tls-cert
  addresses:
  - type: NamedAddress
    value: "production-lb"
```

### 4.3 Route 资源 {/* #route-资源 */}

#### 4.3.1 HTTPRoute {/* #httproute */}

用于 HTTP/HTTPS 流量的路由和流量分割。

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: api-route
  namespace: production
spec:
  parentRefs:
  - name: production-gateway
    namespace: gateway-system
  hostnames:
  - api.example.com
  rules:
  - matches:
    - path:
        type: PathPrefix
        value: /v1/
      headers:
      - name: X-API-Version
        value: v1
    filters:
    - type: RequestHeaderModifier
      requestHeaderModifier:
        add:
        - name: X-Forwarded-Host
          value: api.example.com
    backendRefs:
    - name: api-v1-service
      port: 8080
      weight: 90
    - name: api-v1-canary-service
      port: 8080
      weight: 10
  - matches:
    - path:
        type: PathPrefix
        value: /v2/
    backendRefs:
    - name: api-v2-service
      port: 8080
```

![流量经过网关和 HTTPRoute 发送到服务中的过程](/images/k8s/service-discovery/gateway/httproute-basic-example.svg)

同一个 `matches` 条目中的路径和 Header 条件取 AND，不同条目取 OR。上例 `/v1/` 与 `X-API-Version: v1`
放在同一条目，避免误写成“路径满足或只有 Header 满足都能进入”。权重只在已匹配规则内分配，不是全网关流量比例。

#### 4.3.2 其他路由类型 {/* #其他路由类型 */}

- **GRPCRoute**：支持基于 gRPC 方法的匹配
- **TLSRoute**：基于 SNI 的 TLS 路由
- **TCPRoute/UDPRoute**：四层流量路由

| 路由类型      | OSI 层     | 路由鉴别器              | TLS 支持   | 主要用途                    |
|:-------------|:-----------|:-----------------------|:-----------|:---------------------------|
| HTTPRoute    | 第 7 层    | HTTP 协议内容           | 仅终止     | HTTP/HTTPS 应用路由        |
| GRPCRoute    | 第 7 层    | gRPC 方法和服务         | 仅终止     | gRPC 应用路由              |
| TLSRoute     | TLS 层     | SNI 和 Listener 约束    | 按模式与实现支持 | 基于 SNI 的 TLS 路由 |
| TCPRoute     | 第 4 层    | Listener/端口          | 透传不等于自动终止 | TCP 字节流转发 |
| UDPRoute     | 第 4 层    | 目的端口               | 不支持     | UDP 流量转发               |

### 4.4 ReferenceGrant {/* #referencegrant */}

用于启用跨命名空间引用，细粒度控制资源访问。

Route 绑定其他 Namespace 的 Gateway，主要由 `parentRefs` 与 Gateway 的 `allowedRoutes` 共同授权；
Route 引用其他 Namespace 的 Service 等后端，则需在目标 Namespace 创建对应 ReferenceGrant。
两种许可不能互相替代，也不等于授予修改对方资源的 RBAC 权限。

```yaml
apiVersion: gateway.networking.k8s.io/v1beta1
kind: ReferenceGrant
metadata:
  name: allow-gateway-access
  namespace: production
spec:
  from:
  - group: gateway.networking.k8s.io
    kind: HTTPRoute
    namespace: app-team
  to:
  - group: ""
    kind: Service
    name: production-api
```

## 5. 路由绑定与限制机制 {/* #路由绑定与限制机制 */}

路由绑定需满足 parentRefs、监听器允许、命名空间策略和主机名匹配等条件。可通过监听器配置主机名、命名空间和路由类型限制。

## 6. 策略附件系统 {/* #策略附件系统 */}

策略附件（Policy Attachment）允许将自定义策略（如超时、重试、限流等）附加到 Gateway API 资源上，支持 default/override 层级继承。

下例 `networking.example.com` 是自定义 CRD 的示意命名空间，不是安装 Gateway API 后天然存在的限流 API。
策略 Schema、作用域与覆盖关系均需由实际 Controller 定义；不要直接把此示意对象用于生产。

```yaml
apiVersion: networking.example.com/v1alpha1
kind: RateLimitPolicy
metadata:
  name: api-rate-limit
spec:
  default:
    requestsPerSecond: 100
  override:
    requestsPerSecond: 1000
  targetRef:
    group: gateway.networking.k8s.io
    kind: HTTPRoute
    name: api-route
```

## 7. TLS 配置 {/* #tls-配置 */}

Gateway API 支持下游（客户端到网关）和上游（网关到后端服务）的 TLS 配置，支持终止、透传、通配符证书和跨命名空间证书引用。

下游 HTTPS 终止与上游 TLS 是两条连接。Gateway 的证书配置不会自动让后端连接变成 HTTPS；
上游还需按所选实现配置 BackendTLSPolicy、信任根与服务端名称校验。终止 TLS 也不等于具备双向认证。

## 8. 流量管理与高级功能 {/* #流量管理与高级功能 */}

支持流量分割、请求过滤、重定向等高级流量管理能力，并可通过自定义后端、过滤器和路由类型实现扩展。

重试要同时受请求语义、总超时和尝试次数约束。非幂等写操作、模型生成和流式响应不能仅凭 5xx 就任意重放；
已经输出部分 SSE 后再次生成，还可能重复收费或产生不同输出。标准化字段不能替代应用的幂等与取消设计。

排查时先看 `Accepted`、`ResolvedRefs`、`Programmed` 等适用状态与 `observedGeneration`，再检查真实请求。
API 对象创建成功，不代表监听器、引用和数据面都已就绪。

## 9. 最佳实践 {/* #最佳实践 */}

- 网关分层部署，区分外部与内部流量
- 安全配置，限制路由访问和命名空间
- 启用可观测性，集成监控与日志
- 迁移建议：并行部署、逐步迁移、验证切换

## 10. 总结 {/* #总结 */}

Gateway API 作为 Kubernetes 网络的下一代标准，提供了比 Ingress 更强大、更灵活的流量管理能力。通过其面向角色的设计、丰富的路由类型和强大的扩展机制，Gateway API 能满足从简单 Web 应用到复杂微服务架构的各种网络需求。建议新项目直接采用 Gateway API，现有项目可逐步迁移以获得更好功能和扩展性。

## 11. 参考资料 {/* #参考文献 */}

- [Gateway API v1.7.0](https://github.com/kubernetes-sigs/gateway-api/releases/tag/v1.7.0)
- [v1.7.0 Standard HTTPRoute Schema](https://github.com/kubernetes-sigs/gateway-api/blob/v1.7.0/config/crd/standard/gateway.networking.k8s.io_httproutes.yaml)
- [Gateway API 官方文档 - gateway-api.sigs.k8s.io](https://gateway-api.sigs.k8s.io/)
- [Gateway API GitHub 仓库 - github.com](https://github.com/kubernetes-sigs/gateway-api)
- [Gateway API 实现列表 - gateway-api.sigs.k8s.io](https://gateway-api.sigs.k8s.io/implementations/)
- [Kubernetes Gateway API 博客 - kubernetes.io](https://kubernetes.io/blog/2023/10/31/gateway-api-ga/)
