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
apiVersion: gateway.networking.k8s.io/v1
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

上例按[当前 ReferenceGrant 定义](https://gateway-api.sigs.k8s.io/reference/api-types/referencegrant/)书写。用 `kubectl get crd referencegrants.gateway.networking.k8s.io -o json | jq '.spec.versions[] | {name,served,storage}'` 查集群提供的版本，旧包可能只提供 v1beta1。`from` 允许的是来源命名空间中这一类资源，不能靠它只授权一条指定名称的路由。`to.name` 则把目标收窄到这一个 Service。

## 5. 路由绑定与限制机制 {/* #路由绑定与限制机制 */}

路由绑定需满足 parentRefs、监听器允许、命名空间策略和主机名匹配等条件。可通过监听器配置主机名、命名空间和路由类型限制。

### 5.1 Gateway 有地址，为什么一条路由仍然不可用

假设 `infra/public` 的 HTTPS Listener 允许 `shop` 附加路由，`shop/orders` 的后端却是 `data/orders-api`。这里有两次独立授权：Listener 接受哪个命名空间的路由；后端命名空间是否允许这类跨空间引用。第一道通过不会自动通过第二道。

```bash
kubectl get gateway public -n infra -o json | jq '{addr:.status.addresses,conditions:.status.conditions,listeners:.status.listeners}'
kubectl get httproute orders -n shop -o json |
  jq '{generation:.metadata.generation,parents:[.status.parents[]? | {parentRef,controllerName,conditions}]}'
kubectl get referencegrant -n data
kubectl get endpointslice -n data -l kubernetes.io/service-name=orders-api
```

假设匹配该 parent 和控制器的状态如下，且 observedGeneration 与当前代次一致：

```text
Gateway    Programmed=True
HTTPRoute  Accepted=True  ResolvedRefs=False  Reason=RefNotPermitted
```

先在 data 核对是否有 ReferenceGrant 允许来自 shop 的 HTTPRoute 引用对应 Service。不要先重启 Pod，也不要放宽所有命名空间。若引用已解析而网关仍返回错误，再检查目标 Service 端口、就绪端点、协议及真实请求的 SNI 和 Host。

**问题：** 用 LoadBalancer 或 Ingress 能不能跳过这一步？

**答案：** 三者分工不同。LoadBalancer Service 对接外部入口与端口转发，本身不表达 HTTP 路径。标准 Ingress 的 Service 后端在同一命名空间，路由生效依赖相应控制器。Gateway API 把监听器、路由和引用授权拆开，不应拿一个入口 IP 当成全部配置已生效的证据。按所安装的 [Gateway API 状态定义](https://gateway-api.sigs.k8s.io/reference/api-spec/)和控制器支持范围核实。

### 5.2 用三份配置判断究竟缺哪一方的许可

沿用 `infra/public → shop/orders → data/orders-api`，仅展示决定引用关系的字段。假定已有可用的 GatewayClass、控制器及 Service。为排除证书变量，这里只列 HTTP 监听器，HTTPS 的附加授权规则相同。

```yaml
# infra/public 的 spec.listeners 中的一项
- name: web
  protocol: HTTP
  port: 80
  hostname: orders.example.com
  allowedRoutes:
    namespaces:
      from: Selector
      selector:
        matchLabels:
          kubernetes.io/metadata.name: shop
```

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: orders
  namespace: shop
spec:
  parentRefs:
  - name: public
    namespace: infra
    sectionName: web
  hostnames: [orders.example.com]
  rules:
  - backendRefs:
    - name: orders-api
      namespace: data
      port: 80
---
apiVersion: gateway.networking.k8s.io/v1
kind: ReferenceGrant
metadata:
  name: shop-orders
  namespace: data
spec:
  from:
  - group: gateway.networking.k8s.io
    kind: HTTPRoute
    namespace: shop
  to:
  - group: ""
    kind: Service
    name: orders-api
```

| 只改变一处 | 应检查哪一个对象 | 故障位置 |
|---|---|---|
| 将命名空间选择器改成只允许 `infra` | Gateway 的 `web` 监听器、路由对应的 parent | 路由不能附加；把标签贴到 HTTPRoute 上无效 |
| 把授权对象放到 `shop` | 在 `data` 查授权 | 目标方没有批准引用；附加成功也可能 `ResolvedRefs=False` |
| 把后端端口改为容器的 8080，Service 只暴露 80 | Service 的 `spec.ports[].port` | 授权正确但找不到该服务端口，不需要扩大权限 |
| 保留所有配置，撤下最后一个健康副本 | EndpointSlice 和数据面 | 引用仍能解析，实际请求却可能失败 |

**自测：** 如果 `orders` 还有另一个 parent 的 `Accepted=True`，能证明 `public/web` 已接收吗？

不能。按控制器、parent 的命名空间与名称、`sectionName` 找到匹配项，再看条件中的 `observedGeneration` 是否跟得上这条路由。附加成功、引用能解析、代理已配置、后端能响应要逐层确认。参见[跨命名空间路由](https://gateway-api.sigs.k8s.io/guides/multiple-ns/)与[Kubernetes Gateway API 概念](https://kubernetes.io/docs/concepts/services-networking/gateway/)。

### 5.3 引用失败与无可用端点，响应有什么区别

沿用上面的订单服务。假设一条普通 HTTP 规则没有过滤器，两个后端权重分别是 90 和 10，只有后者跨命名空间。下面的比例描述大量请求下的分配语义，不是每十次一定有一次失败。

| 故障 | 控制面看到什么 | 匹配这条规则的请求 |
| --- | --- | --- |
| 第二个引用缺少许可 | 对应 parent 可能仍接受附加，但 `ResolvedRefs=False`，检查 `RefNotPermitted` | 按规范，原本分给无效后端的份额应返回 500，不应把 90 份静默改成 100 份 |
| 有许可，但第二个 Service 不存在 | 引用未解析，查 `BackendNotFound` | 同属无效后端，先纠正引用 |
| 两个引用都能解析，第二个 Service 没有就绪端点 | 不必出现引用错误 | 规范建议给分到该后端的请求返回 503，实际行为看实现 |
| 两个后端都能接流量，应用自己返回 503 | 资源条件可能全正常 | 对比网关访问日志中的上游地址、响应来源与应用日志 |

这套判断针对 [Gateway API 的 HTTPBackendRef](https://gateway-api.sigs.k8s.io/reference/api-spec/main/spec/#httprouterule)，不应倒推所有代理的错误码。若应用接到请求后又去调用别的服务，入口看到的 503 可能来自下一跳，见[跨命名空间请求逐跳排障](../../../cloud-native/service-mesh/istio/04-production/15-跨命名空间请求逐跳排障.md)。

### 5.4 同是引用 Service，放在父对象和后端有什么区别

在支持 Gateway API Mesh 的实现中，HTTPRoute 还可以直接附着到 Service。下面只是 `spec` 中的父对象片段，**不是**把 Service 当成一个监听网关。

```yaml
parentRefs:
  - group: ""
    kind: Service
    name: price
    namespace: catalog
    port: 80
```

- `parentRefs` 表示规则作用于“对谁发起的请求”。这里写核心 API 组和 Service 端口。路由也放在 `catalog` 时属于提供方路由，给访问该服务的客户端定义默认规则。
- 若实现支持消费者路由，把它放在 `shop`，则只影响来自 `shop`、原目标为该服务的调用，不能替其他命名空间制定规则。跨空间的 Service 父引用不靠 ReferenceGrant 扩成全局规则。
- `backendRefs` 表示命中后实际送往哪里，例如 `price-v2`。跨空间引用该后端仍要单独验证授权。引用许可也不会放开 NetworkPolicy 或授予调用者业务权限。

先查实现对 Mesh、消费者路由和端口绑定的支持。只安装了入口控制器，即使能提交这种 HTTPRoute，也不表示应用出站流量经过它。参见 [ParentRefs 定义](https://gateway-api.sigs.k8s.io/reference/api-spec/main/spec/#commonroutespec)与[网格绑定设计](https://gateway-api.sigs.k8s.io/geps/gep-1294/)。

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

### 8.1 给 HTTPRoute 加一个请求头，就能传真实来源吗

[请求头修改过滤器](https://gateway-api.sigs.k8s.io/guides/http-header-modifier/)能给匹配请求添加、设置或删除指定字段。下面仅为一条 `HTTPRoute` 规则内的片段：

```yaml
filters:
  - type: RequestHeaderModifier
    requestHeaderModifier:
      set:
        - name: X-Entry-Class
          value: public
```

它表达的是一个固定入口标记。标准过滤器没有在这里定义从套接字读取对端地址、递归解析可信代理或展开 Nginx 变量的行为。把 `value` 写成 `$remote_addr`，不能跨控制器地取得真实 IP。

迁移时分别查监听器如何接收连接、网关如何处理已有转发头、路由有无再覆盖、应用最终信谁。即使路由已经 Accepted，也要对照[两段连接的日志](./13-客户端真实IP与多级代理信任边界.md)。云实现示例见[ALB Gateway 的监听字段](../../../cloud-native/public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md)，不要把这些字段直接当成 HTTPRoute 的标准字段。

### 8.2 明明每秒都返回数据，为什么十秒就结束

按 [HTTPRoute 超时定义](https://gateway-api.sigs.k8s.io/reference/api-types/httproute/#timeouts-optional)，以下是规则片段。先核对控制器支持情况；字段已进入标准发布渠道，不表示所有控制器都实现它。省略字段的行为也取决于实现。

```yaml
rules:
  - matches:
      - path:
          type: PathPrefix
          value: /reports
    timeouts:
      request: 25s
      backendRequest: 10s
    backendRefs:
      - name: reports
        port: 8080
```

- `request` 尽可能覆盖网关处理整次下游请求和响应的时间；实现也可以从请求体接收完开始计时。
- `backendRequest` 从网关开始向某个后端发送请求，计到收完该次后端响应。不是相邻两次读取的最大间隔。
- 例中后端第 1 秒开始持续输出，预计第 18 秒才结束。单次后端预算仍会在第 10 秒耗尽。若已向下游发送部分内容，不能指望收到一份新的完整 504 响应。

两个有限值同时设置时，单次后端预算不得超过请求总预算。这两个字段本身不启用重试。假设对可安全重放的读取另有重试策略，首轮等待和退避已花 17 秒，整次请求只剩约 8 秒，第二轮不会重新得到完整的 25 秒。

为长流路由单独考虑总时限、静默、取消与最大并发；将这些字段与[Nginx 相邻读取间隔](../../load-balancing-proxy/nginx/03-protocols/16-Nginx-WebSocket-SSE-gRPC-FastCGI与流式代理.md)及[Envoy 单流空闲](../../load-balancing-proxy/envoy/07-HTTP-gRPC-WebSocket与TCP-UDP协议代理.md)逐项比较。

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
