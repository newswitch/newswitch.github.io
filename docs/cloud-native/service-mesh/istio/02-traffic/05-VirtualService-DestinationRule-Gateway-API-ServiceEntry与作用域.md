---
title: "VirtualService、DestinationRule、Gateway API、ServiceEntry 与作用域"
sidebar_label: "05. 流量配置对象与作用域"
sidebar_position: 5
description: "解释 Istio 路由和目标策略对象如何组合，以及 Host、Namespace、exportTo 和 Gateway 作用域。"
tags: [Istio, VirtualService, DestinationRule, Gateway API, ServiceEntry]
---

# VirtualService、DestinationRule、Gateway API、ServiceEntry 与作用域

VirtualService 决定请求匹配后去哪个逻辑目标，DestinationRule 定义到达该目标后的 Subset、负载均衡、连接和 TLS 策略。二者职责不同，Host 与作用域不一致时 YAML 有效但不会按预期生效。

## 1. 对象关系

```text
配置变化：Istiod 观察 Service、端点、VirtualService 与 DestinationRule
       → 计算代理可见的路由、目标集群与地址，经 xDS 分发
请求到达：代理识别协议，按 Host、Path、Header 匹配路由
       → 选定 Cluster（服务 + 端口 + Subset）
       → 从可用 Endpoint 选地址，按连接策略复用连接或新建连接
```

这是两条时间线。代理不是每次请求都读取一遍 YAML；Istiod 暂时失联时，已经接收过配置的代理仍可能转发，只是看不到新规则或地址变化。

ServiceEntry 把网格外服务或非 Kubernetes 服务注册进服务模型，WorkloadEntry 可描述外部 Workload。

## 2. Host 与 Namespace

短 Host 名通常按资源所在 Namespace 解析，不一定按客户端 Namespace。生产跨 Namespace 使用 FQDN，明确 `exportTo` 和引用权限。Gateway API 还通过 ParentRefs、AllowedRoutes 和 ReferenceGrant 控制绑定。

### 2.1 同一个服务，在两个调用方眼里可以不同

假设 `shop/checkout` 要访问 `catalog/price`，另一个调用方在 `reports`。从外往里检查：

| 问题 | 生效位置 | 容易出现的误判 |
| --- | --- | --- |
| 控制面有没有发现资源 | Istiod 的 `discoverySelectors` 按命名空间筛选 | 以为所有 API 中的服务都被这套控制面处理 |
| 提供方愿意给谁看 | 资源的 `exportTo`，其中 `.` 表示本命名空间 | 以为写了全域名就能穿过可见范围 |
| 调用方导入了什么 | Sidecar 资源的 `egress.hosts`，如 `catalog/*` | 只检查服务端代理，没看发请求的那一端 |
| 可见的目标策略是否参与选择 | DestinationRule 的查找路径 | 以为随便放在哪个命名空间再导出就能生效 |

典型 Sidecar 模式下依次检查**客户端命名空间、服务命名空间、网格根命名空间**内适用的 DestinationRule。放在 `shop` 的规则即使导出给 `reports`，也不会因此进入 `reports → catalog` 的查找路径。共享策略通常放在服务命名空间，用客户端局部策略时要明确谁受影响。

限制配置范围能减小代理内存和更新压力，但不是禁止网络访问的防线。网络是否通、连接是否加密、身份是否获准，是另外三个问题。见 [配置作用域](https://istio.io/latest/docs/ops/configuration/mesh/configuration-scoping/)与[目标策略查找路径](https://istio.io/latest/docs/ops/best-practices/traffic-management/)。

## 3. Subset

```yaml
subsets:
  - name: v2
    labels:
      version: v2
```

Subset Label 必须匹配真实 Endpoint Pod。Subset 没有成员时，路由会生成但请求失败。发布前查询 Endpoint，而不是只核对 Deployment Label 模板。

### 3.1 YAML 接受后，还要走完数据面配置链

假设路由写 `reviews.default.svc.cluster.local` 的 Subset `v2`，DestinationRule 却为另一个 Namespace 的短名定义了 `v2`。两个对象都能通过 API 校验，不代表它们指向同一目标。控制面要解析 Host、作用域和标签，再生成实际代理的 Route/Cluster/Endpoint；最终请求还必须经过那台代理。

检查顺序是资源引用→目标代理的 Route→对应 Cluster→Endpoint→实际请求。Route 存在但 Endpoint 为空，与请求根本没命中 Route 是不同故障。Gateway API 的 HTTPRoute 也不是换名的 VirtualService，后端引用、权重和跨 Namespace 授权要按自身 API 解释，不能机械照抄 Subset 字段。

### 3.2 把灰度条件与版本成员分开写

假设网格根配置没有额外限制，`catalog/price` 是一个选择 `app=price` 的 HTTP Service，端口 `80` 指向 `8080`。以下两份对象分别回答“哪类请求走 v2”和“哪些实例算 v2”。它们只用于网格内调用，入口路由另配。

```yaml
apiVersion: networking.istio.io/v1
kind: DestinationRule
metadata:
  name: price
  namespace: catalog
spec:
  host: price.catalog.svc.cluster.local
  exportTo: [".", "shop"]
  subsets:
    - name: v1
      labels:
        version: v1
    - name: v2
      labels:
        version: v2
---
apiVersion: networking.istio.io/v1
kind: VirtualService
metadata:
  name: price
  namespace: catalog
spec:
  hosts: [price.catalog.svc.cluster.local]
  gateways: [mesh]
  exportTo: [".", "shop"]
  http:
    - name: preview
      match:
        - headers:
            x-release:
              exact: v2
      route:
        - destination:
            host: price.catalog.svc.cluster.local
            port:
              number: 80
            subset: v2
    - name: stable
      route:
        - destination:
            host: price.catalog.svc.cluster.local
            port:
              number: 80
            subset: v1
```

HTTP 条目按顺序取首个匹配。把无条件的 `stable` 放到开头，灰度头就失效；反过来，已经命中 `preview` 但 v2 没有可用端点，并不会退回下一条规则。`reports` 看不到这里的分流规则也不等于只能访问 v1；如果它仍能发现原 Service，默认集合可能同时包含两版。

这还要求代理能读到 HTTP。Service 可以用 `name: http-price` 或 `appProtocol: http` 声明协议；二者冲突时 Istio 优先采用 `appProtocol`。若应用发出的是代理未终止的 HTTPS，改端口名不能让代理读到加密的 Header。见 [Istio 协议选择](https://istio.io/latest/docs/ops/configuration/traffic-management/protocol-selection/)和 [VirtualService 匹配规则](https://istio.io/latest/docs/reference/config/networking/virtual-service/)。

## 4. Gateway API 与 Istio API

两套 API 可在同一平台存在，但团队应规定入口、网格内路由和迁移标准。不要为同一 Host 同时配置重叠规则，避免优先级和所有权不清。新功能支持度按固定 Istio/Gateway API 版本验证。

## 5. ServiceEntry 风险

`REGISTRY_ONLY`/`ALLOW_ANY` 等出口策略决定未知外部流量行为。ServiceEntry 只描述服务，不自动保证 DNS、TLS 身份和授权安全。访问公网还要限制 Host、端口、协议、SNI 和 Egress 路径。

## 6. 排障

1. `istioctl analyze -A` 查引用和冲突；
2. 确定请求实际经过的 Gateway/Proxy；
3. 查 Route 是否出现目标 Host/规则；
4. 查 Cluster 是否带预期 Subset/TLS；
5. 查 Endpoint 是否非空；
6. 发请求验证命中比例和响应版本。

## 7. 验收

**自测：** 为什么普通请求正常，携带灰度头的请求却失败？先确认出站请求是否仍带该头，再检查命中的 Cluster 和实际端点。若日志表明选中了 v2 而服务只有 `release=v2`，对照本节配置可知缺少 `version=v2`。完整输出见[跨命名空间请求逐跳排障](../04-production/15-跨命名空间请求逐跳排障.md)。

参考：[Istio Traffic Management](https://istio.io/latest/docs/concepts/traffic-management/)、[Kubernetes Gateway API](https://gateway-api.sigs.k8s.io/)。
