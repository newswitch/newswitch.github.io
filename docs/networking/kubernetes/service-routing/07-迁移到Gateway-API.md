---
title: "从 Ingress 迁移到 Gateway API"
sidebar_label: "07. 从 Ingress 迁移到 Gateway API"
sidebar_position: 7
description: "详细介绍如何从 Kubernetes Ingress API 迁移到新一代的 Gateway API，包括两者的主要区别、功能映射、迁移步骤和最佳实践，帮助用户顺利完成从传统 Ingress 到 Gateway API 的平滑过渡。"
tags: [Kubernetes, 服务发现, 学习路线]
---

# 从 Ingress 迁移到 Gateway API

当前 API 发布入口采用 v1.7.0，但迁移目标是 **CRD、Controller、代理与受支持特性的完整组合**，
不是将 `kind: Ingress` 改名。Standard/Experimental、匹配 AND/OR、ReferenceGrant 与 Listener 许可的区别见
[Gateway API](./05-Gateway-API.md)。社区 ingress-nginx 退役不表示 Ingress API 被删除，也不表示所有厂商控制器停止维护。

## 1. 迁移背景与价值 {/* #迁移背景与价值 */}

运行良好的 Ingress 不必因为出现了新 API 就立刻替换。先列出真正要解决的约束：多个团队是否共用监听器？是否需要分别控制路由归属和跨命名空间后端？旧注解有没有可验证的等价行为？如果只有一个简单入口且原控制器仍受支持，迁移收益可能小于并行运维成本。

## 2. 为什么要切换到 Gateway API {/* #为什么要切换到-gateway-api */}

在正式迁移前，建议先了解 Ingress API 的局限性及 Gateway API 的优势。

### 2.1 Ingress API 的局限性 {/* #ingress-api-的局限性 */}

Ingress API 虽然广泛应用，但存在如下不足：

- 仅支持基本 HTTP/HTTPS 流量，TLS 终止能力有限
- 路由规则仅支持主机名和路径，扩展性差
- 严重依赖注解扩展，跨实现兼容性差
- 权限模型粗糙，难以支持多团队协作和基础设施共享

### 2.2 Gateway API 的优势 {/* #gateway-api-的优势 */}

Gateway API 针对上述痛点做了系统性改进：

- 明确角色分离，支持多团队协作
- 内置丰富路由与流量管理能力
- 标准化扩展机制，避免注解混乱
- 强类型 API，减少配置错误
- 支持多协议（HTTP/HTTPS/TCP/UDP/gRPC）

## 3. Ingress API 与 Gateway API 的核心差异 {/* #ingress-api-与-gateway-api-的核心差异 */}

迁移前需理解两者在资源模型、权限、功能和扩展性等方面的本质区别。

| 维度       | Ingress API         | Gateway API                                      |
|------------|---------------------|--------------------------------------------------|
| 资源模型   | 单一 Ingress        | Gateway、HTTPRoute、GatewayClass 等多资源        |
| 用户角色   | 单一角色            | 明确四类角色，支持权限分离                       |
| 协议支持   | 仅 HTTP/HTTPS       | HTTP/HTTPS/TCP/UDP/gRPC 等                       |
| 路由能力   | 主机名/路径         | 支持 Header、方法、参数等多维匹配                |
| 扩展方式   | 注解（非标准化）    | Policy、外部引用等标准化扩展                     |
| 权限控制   | 粗粒度              | 细粒度，支持多团队协作                           |

## 4. 功能映射与配置转换 {/* #功能映射与配置转换 */}

迁移时需将 Ingress 资源的各项功能映射到 Gateway API 的对应资源和字段。

### 4.1 入口点配置 {/* #入口点配置 */}

Ingress 不直接声明监听端口，控制器通常配置 80/443；Gateway 则明确给出监听器。下面只做字段对照，完整的路由绑定见第 5 节。

```yaml
# Ingress 示例
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: example-ingress
spec:
  tls:
  - hosts:
      - example.com
    secretName: example-tls
  rules:
  - host: example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: example
            port:
              number: 80
```

```yaml
# Gateway API 示例
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: example-gateway
spec:
  gatewayClassName: prod
  listeners:
  - name: http
    port: 80
    protocol: HTTP
  - name: https
    port: 443
    protocol: HTTPS
    tls:
      certificateRefs:
      - name: example-tls
```

### 4.2 路由规则映射 {/* #路由规则映射 */}

| Ingress 字段/功能           | Gateway API 对应字段/功能                |
|----------------------------|------------------------------------------|
| `spec.rules[].host`        | `HTTPRoute.spec.hostnames`               |
| `spec.rules[].http.paths[]`| `HTTPRoute.spec.rules[].matches[]`       |
| `backend.service`          | `HTTPRoute.spec.rules[].backendRefs[]`   |
| 注解式重定向               | `HTTPRoute.spec.rules[].filters[].requestRedirect` |
| 注解式重写                 | `HTTPRoute.spec.rules[].filters[].urlRewrite`      |

### 4.3 注解扩展的迁移 {/* #注解扩展的迁移 */}

先把每条注解改写成可验证的请求和期望结果。原入口将 HTTP 重定向到 HTTPS 时，记录返回码、Location 中的主机、端口、路径、查询串，确认客户端是否保留原 HTTP 方法。第 5 节使用 `RequestRedirect` 和 301，仅用于展示 GET 跳转；如果旧实现使用 308，不能把这两者当成完全等价。

对重写路径、认证、超时、会话保持等行为，分别标记“标准字段可表达”“目标实现扩展”“需要在网关外完成”。不能将所有 Ingress 注解一律替换成某种通用 Policy。

## 5. 迁移步骤详解 {/* #迁移步骤详解 */}

迁移过程建议分阶段推进，确保平滑过渡和功能一致性。

### 5.1 迁移流程总览 {/* #迁移流程总览 */}

下图展示了从 Ingress 到 Gateway API 的推荐迁移流程：

```mermaid
flowchart TD
        A[现有 Ingress 资源] --> B[分析现有配置]
        B --> C[创建 GatewayClass]
        C --> D[定义 Gateway 资源]
        D --> E[创建 HTTPRoute 资源]
        E --> F[配置高级功能]
        F --> G[测试验证]
        G --> H[生产环境切换]

        B --> B1[识别主机名和路径]
        B --> B2[分析 TLS 配置]
        B --> B3[提取注解功能]

        D --> D1[HTTP 监听器配置]
        D --> D2[HTTPS 监听器配置]
        D --> D3[TLS 证书配置]

        E --> E1[主机名路由]
        E --> E2[路径匹配规则]
        E --> E3[后端服务配置]

        F --> F1[重定向规则]
        F --> F2[请求修改]
        F --> F3[流量分割]
```

### 5.2 详细迁移步骤 {/* #详细迁移步骤 */}

#### 5.2.1 分析现有 Ingress 配置 {/* #分析现有-ingress-配置 */}

先记录规则和注解的名称。注解值可能带内部地址或凭据信息，不要把完整清单直接发到外部工单。

```bash
kubectl get ingress -n default -o json |
  jq '.items[] | {name:.metadata.name,class:.spec.ingressClassName,
    hosts:[.spec.rules[]?.host],tls:[.spec.tls[]?.secretName],
    annotations:((.metadata.annotations // {}) | keys)}'
kubectl get gatewayclass
```

#### 5.2.2 创建 GatewayClass {/* #创建-gatewayclass */}

先确认平台是否已提供可用的类。下方 `controllerName` 是占位符；没有实现认领它时，即使 API 接收了对象也不会产生入口。

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: GatewayClass
metadata:
  name: prod
spec:
  controllerName: example.com/gateway-controller
```

#### 5.2.3 定义 Gateway 资源 {/* #定义-gateway-资源 */}

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: prod-gateway
  namespace: default
spec:
  gatewayClassName: prod
  listeners:
  - name: http
    port: 80
    protocol: HTTP
    allowedRoutes:
      namespaces:
        from: Same
  - name: https
    port: 443
    protocol: HTTPS
    tls:
      mode: Terminate
      certificateRefs:
      - name: example-com-tls
    allowedRoutes:
      namespaces:
        from: Same
```

#### 5.2.4 创建 HTTPRoute 资源 {/* #创建-httproute-资源 */}

```yaml
# 主应用路由
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: foo-route
  namespace: default
spec:
  parentRefs:
  - name: prod-gateway
    sectionName: https
  hostnames:
  - foo.example.com
  rules:
  - matches:
    - path:
        type: PathPrefix
        value: /
    backendRefs:
    - name: foo-service
      port: 80
---
# HTTP 到 HTTPS 重定向
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: http-redirect
  namespace: default
spec:
  parentRefs:
  - name: prod-gateway
    sectionName: http
  hostnames: [foo.example.com]
  rules:
  - matches:
    - path:
        type: PathPrefix
        value: /
    filters:
    - type: RequestRedirect
      requestRedirect:
        scheme: https
        statusCode: 301
```

#### 5.2.5 配置高级功能 {/* #配置高级功能 */}

本例中 HTTP 和 HTTPS 各绑定一条路由，使用 `sectionName` 限制监听器、`hostnames` 限制域名。重定向规则若也匹配 HTTPS，请求可能反复重定向。对认证等附加策略，检查作用域、冲突处理和目标控制器支持情况。

#### 5.2.6 验证与测试 {/* #验证与测试 */}

假设 DNS 仍指向旧入口 192.0.2.10，新入口是 192.0.2.20。下面使用文档示例地址；在有权限的网络替换为实际地址和只读路径。`--resolve` 仅为本次请求指定连接地址，URL 中的域名仍参与 Host、TLS SNI 和证书名称校验。以下假设直连入口，若经过代理，另核实代理实际连接的目标。

```bash
kubectl -n default get gateway prod-gateway -o json | jq '.status'
kubectl -n default get httproute foo-route http-redirect -o json |
  jq '.items[] | {name:.metadata.name,generation:.metadata.generation,parents:.status.parents}'
for ip in 192.0.2.10 192.0.2.20; do
  echo "入口 $ip"
  curl -sS --max-time 5 --resolve "foo.example.com:80:$ip" \
    -D - -o /dev/null 'http://foo.example.com/api/v1/health?from=check'
  curl -sS --max-time 5 --resolve "foo.example.com:443:$ip" \
    -o /dev/null -w 'peer=%{remote_ip} status=%{http_code} time=%{time_total}\n' \
    https://foo.example.com/api/v1/health
done
```

第一次故意不加 `-L`，先确认跳转结果，避免跟随跳转回到公共 DNS 的旧地址。第二次单独验证 HTTPS，内网 CA 用 `--cacert` 提供受信任证书。再用能区分服务的业务只读路径或响应标识确认命中目标，两个 200 也可能来自完全不同的默认后端。

#### 5.2.7 生产环境切换 {/* #生产环境切换 */}

两条路径并行工作时，先分别记录各入口的成功率、尾延迟、TLS 失败和上游服务名。小比例引流后按入口分别观察，避免总量掩盖新路径的错误。DNS 回切只影响后续解析，已有 HTTP/2、WebSocket、SSE 连接可能仍固定在新入口。保留双方证书、后端与配置，直到缓存过期且长连接完成排空。

## 6. 自动化迁移工具 {/* #自动化迁移工具 */}

[ingress2gateway](https://github.com/kubernetes-sigs/ingress2gateway) 可以按来源控制器生成候选配置。先固定工具版本，在授权环境检查 `ingress2gateway print --help`，确认输入来源、可读范围和 provider。下面是读取社区 ingress-nginx 规则的示意，不向目标集群提交对象。

```bash
ingress2gateway print --providers=ingress-nginx
```

将转换结果与原规则逐项对照，重点检查省略的注解、默认后端、正则路径、监听器归属和重定向。生成清单不能证明目标代理已经实现这些行为。

## 7. 迁移最佳实践与注意事项 {/* #迁移最佳实践与注意事项 */}

- 渐进式迁移，按服务或命名空间逐步推进
- 并行运行 Ingress 与 Gateway API，确保平滑切换
- 使用流量镜像、金丝雀等方式验证新配置
- 关注注解兼容性、控制器差异和权限模型变化
- 更新监控与告警，适配新资源类型
- 迁移前后做好基准测试，关注性能与资源消耗

## 8. 常见故障排查 {/* #常见故障排查 */}

迁移过程中如遇问题，可参考以下排查建议：

- Gateway 没有可用入口：查类的认领状态、Gateway 的 Accepted 与 Programmed、地址和各监听器条件
- HTTPRoute 无法绑定：检查 parentRefs、命名空间权限和监听器配置
- TLS 证书异常：检查 Secret 是否存在、证书内容有效性

## 9. 总结 {/* #总结 */}

迁移完成的依据是同一组请求在新路径上满足明确的转发、身份与故障处理要求。云上还要确认入口资源归属与删除行为，不能靠切换类名来保留原入口。

## 10. 参考资料 {/* #参考文献 */}

- [Gateway API 官方文档 - gateway-api.sigs.k8s.io](https://gateway-api.sigs.k8s.io/)
- [Ingress 迁移指南](https://gateway-api.sigs.k8s.io/guides/getting-started/migrating-from-ingress/)
- [ingress2gateway 项目 - github.com](https://github.com/kubernetes-sigs/ingress2gateway)
- [Gateway API 实现列表 - gateway-api.sigs.k8s.io](https://gateway-api.sigs.k8s.io/implementations/)
