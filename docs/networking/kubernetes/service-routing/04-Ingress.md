---
title: "Ingress"
sidebar_label: "04. Ingress"
sidebar_position: 4
description: "Ingress 是 Kubernetes 中管理集群外部访问服务的资源对象，提供 HTTP 和 HTTPS 路由功能。本文介绍 Ingress 的工作原理、配置方法、IngressClass 概念以及各种使用场景。"
tags: [Kubernetes, 服务发现, 学习路线]
---

# Ingress

> Ingress 是 Kubernetes 集群中实现 HTTP/HTTPS 流量智能路由和安全暴露的核心机制，合理配置可实现灵活的服务访问与流量管理。

## 1. 概述 {/* #概述 */}

Ingress 是 Kubernetes 中描述外部 HTTP、HTTPS 请求如何匹配主机名、路径与后端服务的资源对象。真正处理连接的是入口代理或负载均衡器。

[Ingress API](https://kubernetes.io/docs/concepts/services-networking/ingress/) 已冻结，仍能承载现有规则。需要共享入口、分离监听器与路由归属时，再评估 [Gateway API](./05-Gateway-API.md) 和控制器支持范围。

## 2. Ingress 架构与核心功能 {/* #ingress-架构与核心功能 */}

实线表示一条常见的实际转发路径，虚线表示配置来源。Ingress 对象本身不会监听端口。

```mermaid
flowchart TD
    I["Ingress：域名与路径"] -.-> C["Ingress 控制器"]
    S["Service 与 EndpointSlice"] -.-> C
    C -.->|"配置监听器、规则与后端"| P["入口代理或负载均衡器"]
    U["客户端"] -->|"HTTP 或 HTTPS"| P
    P -->|"选择后端"| A["Pod A"]
    P -->|"选择后端"| B["Pod B"]
```

有些实现直接使用端点地址，有些先把流量交给 Service 的虚拟地址或节点端口。要核对实际的后端类型。控制器与代理即使打包在同一进程里，更新配置和处理请求仍是两件事。

Ingress 提供以下核心功能：

- 外部 URL 访问：为集群内服务提供外部可访问的 URL
- 负载均衡：在多个 Pod 实例之间分发流量
- SSL/TLS 终结：处理 HTTPS 证书和加密
- 基于名称的虚拟主机：根据主机名路由到不同服务
- 路径路由：根据 URL 路径将请求路由到不同服务

## 3. 前置条件 {/* #前置条件 */}

在使用 Ingress 前，需要满足以下条件：

- 部署 Ingress 控制器（如 NGINX、Traefik、HAProxy 等）
- 配置 IngressClass，指定使用的控制器
- 准备好后端 Service 和 Pod

仅创建 Ingress 资源本身不会产生任何效果，必须配合 [Ingress 控制器](../../../cloud-native/kubernetes/controllers/08-Ingress控制器.md) 一起使用。

## 4. 基本配置与路径类型 {/* #基本配置与路径类型 */}

Ingress 支持多种路径类型和灵活的路由规则，适用于不同访问场景。

### 4.1 最简单的 Ingress 配置 {/* #最简单的-ingress-配置 */}

以下为典型的 Ingress 配置示例：

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: simple-ingress
  annotations:
    nginx.ingress.kubernetes.io/rewrite-target: /
spec:
  ingressClassName: nginx
  rules:
  - host: example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: web-service
            port:
              number: 80
```

### 4.2 路径类型说明 {/* #路径类型说明 */}

Kubernetes 支持三种路径类型：

- `Exact`：精确匹配 URL 路径（区分大小写）
- `Prefix`：基于 URL 路径前缀匹配，按 `/` 分隔
- `ImplementationSpecific`：匹配方法由 IngressClass 决定

## 5. IngressClass 详解 {/* #ingressclass-详解 */}

IngressClass 用于定义 Ingress 的实现类别，支持集群范围和命名空间范围参数配置。

### 5.1 基本 IngressClass 配置 {/* #基本-ingressclass-配置 */}

下面的 `k8s.io/ingress-nginx` 只用于帮助读懂已有集群，它对应已经退役的社区 ingress-nginx Controller。新集群应填写所选且仍受支持的 Controller 标识，不能把示例值当成 Kubernetes 通用默认值。

```yaml
apiVersion: networking.k8s.io/v1
kind: IngressClass
metadata:
  name: nginx
spec:
  controller: k8s.io/ingress-nginx
```

### 5.2 设置默认 IngressClass {/* #设置默认-ingressclass */}

```yaml
apiVersion: networking.k8s.io/v1
kind: IngressClass
metadata:
  name: nginx
  annotations:
    ingressclass.kubernetes.io/is-default-class: "true"
spec:
  controller: k8s.io/ingress-nginx
```

#### 5.2.1 改了默认类，老域名会自动切到新入口吗

不会。默认类解决的是创建时未声明 `spec.ingressClassName` 的选择问题，不是批量改写已有对象的迁移工具。启用相应准入时，多个类同时标成默认会导致新建的无类 Ingress 被拒绝。已有对象如果仍未指定类，还要查每个控制器是否监听无类对象。

```bash
kubectl get ingressclass -o json |
  jq '.items[] | {name:.metadata.name,controller:.spec.controller,params:.spec.parameters,
    defaultClass:.metadata.annotations["ingressclass.kubernetes.io/is-default-class"]}'
kubectl -n shop get ingress orders -o json |
  jq '{class:.spec.ingressClassName,legacy:.metadata.annotations["kubernetes.io/ingress.class"],
       hosts:[.spec.rules[]?.host],status:.status.loadBalancer}'
```

若对象仍写着 `edge-old`，应先沿这个名字读 [IngressClass](https://kubernetes.io/docs/reference/kubernetes-api/service-resources/ingress-class-v1/) 的 `spec.controller` 与配置引用，再查控制器的监听范围、事件及 DNS 当前目标。旧注解与字段不是同一个概念，冲突时不能假设所有实现采用相同优先级。切换前另建明确归属的新入口，按[迁移验证](./07-迁移到Gateway-API.md)逐条比较。

### 5.3 参数化配置示例 {/* #参数化配置示例 */}

#### 5.3.1 集群范围参数 {/* #集群范围参数 */}

```yaml
apiVersion: networking.k8s.io/v1
kind: IngressClass
metadata:
  name: external-lb
spec:
  controller: example.com/ingress-controller
  parameters:
    scope: Cluster
    apiGroup: k8s.example.net
    kind: ClusterIngressParameter
    name: external-config
```

#### 5.3.2 命名空间范围参数 {/* #命名空间范围参数 */}

```yaml
apiVersion: networking.k8s.io/v1
kind: IngressClass
metadata:
  name: internal-lb
spec:
  controller: example.com/ingress-controller
  parameters:
    scope: Namespace
    apiGroup: k8s.example.com
    kind: IngressParameter
    namespace: ingress-config
    name: internal-config
```

#### 5.3.3 ACK 上名称都叫 alb，分别指什么

在 [ALB Ingress 示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/create-and-use-alb-ingress-to-expose-services-to-the-public)中，Ingress 的 `ingressClassName` 引用集群范围的 IngressClass；类的 `spec.controller` 标识实现，`spec.parameters` 再指向 AlbConfig。几个对象碰巧同名，不代表 Kubernetes 会按同名自动关联。

例如 Ingress 已创建、Service 有就绪端点，但入口没有地址。先确认类的参数引用中的组、种类、名称与作用域是否能解析，再查控制器是否有权创建或关联云资源。若入口已分配且只有 `/api` 返回错误，优先转到规则匹配和目标 Service 端口。换到自建环境要寻找目标控制器的入口配置，不能只创建同名的类。

## 6. 常见使用场景 {/* #常见使用场景 */}

Ingress 支持多种典型场景，满足不同业务需求。

### 6.1 单服务暴露 {/* #单服务暴露 */}

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: single-service
spec:
  ingressClassName: nginx
  defaultBackend:
    service:
      name: web-service
      port:
        number: 80
```

### 6.2 路径扇出 {/* #路径扇出 */}

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: path-fanout
spec:
  ingressClassName: nginx
  rules:
  - host: api.example.com
    http:
      paths:
      - path: /v1
        pathType: Prefix
        backend:
          service:
            name: api-v1-service
            port:
              number: 80
      - path: /v2
        pathType: Prefix
        backend:
          service:
            name: api-v2-service
            port:
              number: 80
```

### 6.3 基于主机名的虚拟主机 {/* #基于主机名的虚拟主机 */}

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: virtual-host
spec:
  ingressClassName: nginx
  rules:
  - host: blog.example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: blog-service
            port:
              number: 80
  - host: shop.example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: shop-service
            port:
              number: 80
```

## 7. TLS/SSL 配置 {/* #tlsssl-配置 */}

Ingress 支持多种 TLS 配置，保障数据安全传输。

### 7.1 单域名 TLS {/* #单域名-tls */}

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: tls-example
spec:
  ingressClassName: nginx
  tls:
  - hosts:
    - secure.example.com
    secretName: tls-secret
  rules:
  - host: secure.example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: secure-service
            port:
              number: 443
```

### 7.2 多域名 TLS {/* #多域名-tls */}

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: multi-tls
spec:
  ingressClassName: nginx
  tls:
  - hosts:
    - api.example.com
    - admin.example.com
    secretName: wildcard-tls-secret
  rules:
  - host: api.example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: api-service
            port:
              number: 80
  - host: admin.example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: admin-service
            port:
              number: 80
```

### 7.3 创建 TLS Secret {/* #创建-tls-secret */}

```bash
kubectl create secret tls tls-secret \
  --cert=path/to/tls.cert \
  --key=path/to/tls.key
```

## 8. 高级功能与注解 {/* #高级功能与注解 */}

Ingress API 只定义主机、路径、后端和 TLS 等通用字段。重写、限流、CORS、源地址限制和流量镜像通常由控制器通过注解扩展，因此注解并不是 Kubernetes 的跨实现标准。

下面以社区 `ingress-nginx` 曾使用的注解命名空间说明语义。云厂商托管控制器、F5 NGINX Ingress Controller、NGINX Gateway Fabric 和其他 Nginx 实现可能使用不同字段；使用前必须核对实际 Controller 名称、镜像和对应版本文档。

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: advanced-ingress
  annotations:
    nginx.ingress.kubernetes.io/use-regex: "true"
    nginx.ingress.kubernetes.io/rewrite-target: /$2
    nginx.ingress.kubernetes.io/ssl-redirect: "true"
    nginx.ingress.kubernetes.io/proxy-connect-timeout: "5"
    nginx.ingress.kubernetes.io/proxy-read-timeout: "60"
    nginx.ingress.kubernetes.io/proxy-body-size: "10m"
    nginx.ingress.kubernetes.io/limit-rps: "20"
    nginx.ingress.kubernetes.io/limit-connections: "10"
    nginx.ingress.kubernetes.io/enable-cors: "true"
    nginx.ingress.kubernetes.io/cors-allow-origin: "https://console.example.com"
spec:
  ingressClassName: nginx
  rules:
  - host: api.example.com
    http:
      paths:
      - path: /api(/|$)(.*)
        pathType: ImplementationSpecific
        backend:
          service:
            name: api-service
            port:
              number: 80
```

这份示例有两个容易忽略的条件：

1. 路径包含捕获组，需要显式开启正则并使用实现相关的 `ImplementationSpecific`；不能把正则字符串当作标准 `Prefix` 路径。
2. `limit-rps` 是单个控制器的扩展语义，不等于所有副本共享一个精确的全局限流器。控制器副本数、客户端 IP 识别和前置代理都会影响结果。

### 8.1 常见注解按职责分类

| 目标 | 常见注解示例 | 主要风险 |
| --- | --- | --- |
| HTTPS 跳转 | `ssl-redirect`、`force-ssl-redirect` | 前置 LB 已终止 TLS 时可能形成循环 |
| 后端协议 | `backend-protocol` | 把 HTTPS/gRPC 后端误当 HTTP 会出现 502 |
| 超时 | `proxy-connect/read/send-timeout` | 流式接口和普通 API 所需时间不同 |
| 请求体 | `proxy-body-size` | 过大增加内存、磁盘和攻击面 |
| 重写/正则 | `rewrite-target`、`use-regex` | 路径语义改变、规则互相影响 |
| 源地址控制 | `whitelist-source-range`、`denylist-source-range` | 必须先确认真实客户端 IP 信任链 |
| 限流限连 | `limit-rps`、`limit-connections` | 多副本下不一定是全局精确值 |
| 灰度 | `canary`、`canary-weight`、header/cookie 条件 | 会话一致性和多规则优先级 |
| 流量镜像 | `mirror-target` | 镜像仍可能产生写副作用和敏感数据泄漏 |
| CORS | `enable-cors`、`cors-allow-origin` | `*` 与凭据组合不安全且可能无效 |

对生产环境应建立“允许使用的注解清单”。`configuration-snippet`、`server-snippet` 等能注入原生 Nginx 配置的能力权限很大，可能突破 namespace 边界，不应默认向所有租户开放。

### 8.2 默认后端 {/* #默认后端 */}

为未匹配任何规则的请求提供默认处理：

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: default-backend
spec:
  ingressClassName: nginx
  defaultBackend:
    service:
      name: default-service
      port:
        number: 80
  rules:
  - host: example.com
    http:
      paths:
      - path: /app
        pathType: Prefix
        backend:
          service:
            name: app-service
            port:
              number: 80
```

### 8.3 网关能识别来源，为什么应用日志只有两个 IP

假设入口 Service 的后端是两个七层网关副本。网关终止 HTTPS，再连接应用。应用日志里的两个地址恰好等于网关 Pod 地址，与客户端出口不同，这是反向代理重连的正常结果。

先确认 IngressClass 由谁接管，再区分三个决策点：入口监听如何处理来源字段、控制器生成的路由有无覆盖该字段、应用是否只接受受信代理报告的地址。若网关按原始网络来源限流，应用却按网关地址限流，两个组件的计数桶不是同一批。先核对 429 来自哪一层，再考虑规则调整。

若控制器直接配置外部七层负载均衡，集群内未必另有这两个网关 Pod，应改查外部监听和后端组。如果是 TLS 透传，未解密的中间代理无法添加 HTTP 字段。参见[同一请求的两段连接](./13-客户端真实IP与多级代理信任边界.md)和[路由头修改的边界](./05-Gateway-API.md)。

### 8.4 WebSocket 返回 101，为什么安静一段时间就断开

以下用于识别存量的 ACK Nginx Ingress 路径，不是所有控制器通用参数。先确认实际的 IngressClass、控制器镜像和生成配置，生命周期边界见 §10.1。按 [ACK WebSocket 说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-websocket-services-with-nginx-ingress-controller)，以下注解片段的数值单位为秒：

```yaml
metadata:
  annotations:
    nginx.ingress.kubernetes.io/proxy-read-timeout: "120"
    nginx.ingress.kubernetes.io/proxy-send-timeout: "30"
```

读和写都以代理面对上游为参照。120 秒约束相邻读取，30 秒约束向上游发送时两次写入之间的等待，不是要求客户端每 30 秒发一条消息。若外部负载均衡更早关闭空闲连接，仅改这两个字段不会生效。

假设第 0 秒升级成功，第 20 秒代理最后一次读到后端数据，第 140 秒报上游读取超时。对照同一连接检查：上游是否有应答、应用是否只在客户端发送心跳、网关实际配置是否为 120 秒。若每次都在滚动更新后的固定间隔断开，则改查存量连接的排空上限。见[心跳方向与异常关闭](../../load-balancing-proxy/nginx/03-protocols/16-Nginx-WebSocket-SSE-gRPC-FastCGI与流式代理.md)。

## 9. 管理与维护 {/* #管理与维护 */}

日常管理和维护 Ingress 资源时，可参考以下命令和流程。

### 9.1 更新 Ingress 配置 {/* #更新-ingress-配置 */}

```bash
# 编辑现有 Ingress
kubectl edit ingress my-ingress

# 应用新配置
kubectl apply -f ingress.yaml

# 查看 Ingress 状态
kubectl get ingress
kubectl describe ingress my-ingress
```

### 9.2 故障排查 {/* #故障排查 */}

```bash
# 先识别实际控制器，托管环境不一定暴露对应的 Deployment
kubectl get ingressclass
kubectl -n shop describe ingress orders
kubectl -n shop get events --field-selector involvedObject.kind=Ingress
kubectl -n shop get svc orders-api
kubectl -n shop get endpointslice -l kubernetes.io/service-name=orders-api
```

这里按 Ingress 与 Service 同在 shop 举例。先核对它引用的端口，再看端点条件。若要查日志，按实际安装记录定位控制器的命名空间与实例，不能从 Ingress 名称直接推断。

## 10. 迁移与替代方案 {/* #迁移与替代方案 */}

### 10.1 先区分 Ingress API 与 ingress-nginx

Ingress 是 Kubernetes API；Ingress Controller 是读取该 API 并配置代理或云负载均衡器的实现。二者生命周期不同。

Kubernetes 社区的 `kubernetes/ingress-nginx` 控制器已在 **2026 年 3 月**停止维护。已有 Deployment 和镜像不会因此自动停止运行，但此后没有新版本、缺陷修复和安全更新。退役不代表 Ingress API 被删除，也不代表所有厂商的 Nginx 控制器同时退役。

先识别集群实际运行的实现：

```bash
kubectl get pods -A -l app.kubernetes.io/name=ingress-nginx -o wide
kubectl get ingressclass -o custom-columns=NAME:.metadata.name,CONTROLLER:.spec.controller,DEFAULT:.metadata.annotations.ingressclass\\.kubernetes\\.io/is-default-class
kubectl get deploy -A -o jsonpath='{range .items[*]}{.metadata.namespace}{"\t"}{.metadata.name}{"\t"}{range .spec.template.spec.containers[*]}{.image}{" "}{end}{"\n"}{end}' \
  | grep -Ei 'ingress|gateway|nginx|traefik|contour|kong|apisix'
```

若使用云厂商插件，还要确认镜像由谁维护、支持到何时、注解与社区版本是否兼容，不能仅根据名称中含 `nginx` 推断生命周期。

### 10.2 从 class 注解到 IngressClass {/* #从注解到-ingressclass */}

Kubernetes 1.18 之前的 `kubernetes.io/ingress.class` 注解已废弃，推荐使用 `ingressClassName` 字段。

```yaml
# 旧方式（已废弃）
metadata:
  annotations:
    kubernetes.io/ingress.class: nginx

# 新方式（推荐）
spec:
  ingressClassName: nginx
```

### 10.3 从注解迁移到 Gateway API

迁移不是把 YAML 的 `kind` 改名。应先建立功能清单：

```text
Ingress/注解
→ 域名和路径
→ TLS 终止与证书来源
→ 重写、跳转、超时、重试
→ 鉴权、限流、WAF
→ 灰度、镜像、会话一致性
→ 真实客户端 IP 和访问日志
→ Gateway API 标准字段或实现扩展
```

标准的 `Gateway`、`HTTPRoute` 能表达监听器、路由、Header 匹配、权重后端等能力；控制器特有功能可能仍需 Policy CRD 或扩展 Filter。迁移后要做响应码、Header、TLS、长连接、客户端 IP、超时和流量比例的回归，而不是只确认资源 `Accepted=True`。

详见[迁移到 Gateway API](./07-迁移到Gateway-API.md)。

### 10.4 替代方案对比 {/* #替代方案对比 */}

| 方案 | 适用场景 | 边界 |
| --- | --- | --- |
| 仍受支持的 Ingress Controller | 已有 Ingress 资产、功能简单 | 注解高度依赖实现，先确认维护生命周期 |
| Gateway API 实现 | 新建平台、角色分离、复杂流量治理 | 需验证实现的 Conformance 和扩展 Policy |
| API Gateway | 鉴权、配额、消费者、插件和 API 生命周期 | 不等同于通用 East-West 服务网格 |
| Service Mesh Gateway | 已使用 Mesh、需要统一 mTLS/流量策略 | 控制面和运维复杂度更高 |
| 云 Load Balancer Controller | 深度使用云网络和托管 LB | 受云平台能力、配额和成本约束 |

## 11. 最佳实践 {/* #最佳实践 */}

- 明确指定 `ingressClassName`，避免多个控制器同时接管或无人接管。
- 记录 Controller 名称、镜像、版本、维护方和配置来源。
- 生产环境启用 HTTPS，验证证书续期、SNI 和后端协议。
- 对注解建立允许清单，限制 snippet 类配置的使用权限。
- 为超时、请求体、限流和 CORS 设置符合业务语义的值，而不是复制模板。
- 监控配置 reload 失败、5xx、上游连接、证书和控制器资源。
- 迁移时使用流量回放或 canary 比较旧、新入口行为。

## 12. 总结 {/* #总结 */}

Ingress 资源只描述路由意图，实际能力和风险由 Controller 决定。阅读一条注解时，应同时知道它由哪个实现解析、生成什么代理配置、对数据面有什么影响以及如何迁移。新平台优先评估 Gateway API；存量 Ingress 则先完成资产盘点和行为测试，再迁移。

## 13. 参考资料 {/* #参考文献 */}

- [Ingress - Kubernetes 官方文档](https://kubernetes.io/docs/concepts/services-networking/ingress/)
- [Ingress Controllers - Kubernetes 官方文档](https://kubernetes.io/docs/concepts/services-networking/ingress-controllers/)
- [Gateway API - Kubernetes SIG Network](https://gateway-api.sigs.k8s.io/)
- [Ingress NGINX Retirement](https://kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/)
- [CCE Nginx Ingress 注解配置案例](https://support.huaweicloud.com/usermanual-cce/cce_10_0699.html)
