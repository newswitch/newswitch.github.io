---
title: "Envoy 外部鉴权的数据契约与故障策略"
sidebar_label: "16. 外部鉴权、数据契约与故障策略"
sidebar_position: 16
description: "以 Envoy 1.40.2 解释 ext_authz 的 HTTP/gRPC、身份输入、Body缓冲、拒绝与错误、超时取消及路由一致性。"
tags: [Envoy, ext_authz, Authorization, gRPC, 安全]
---

# Envoy 外部鉴权的数据契约与故障策略

## 1. 外部鉴权不是反向代理一次业务请求

`ext_authz` 在请求过滤链中调用授权服务，获得是否允许及受控改写结果，再决定是否继续访问原业务上游。授权服务不是订单服务，也不应顺手执行订单写操作。

```text
客户端 → HCM / 前置身份处理 → ext_authz
                               → 授权 Cluster → 决策
                               ← 允许 / 拒绝 / 错误
          → 后续 Filter → Router → 业务 Cluster
```

本篇按 **Envoy 1.40.2** v3 API 解释，不表示 Higress 或其他嵌入式发行版已支持同样字段。

## 2. gRPC 与 HTTP 两种协议

gRPC 使用 Envoy 定义的 `CheckRequest/CheckResponse`，可以承载结构化请求属性、身份上下文和授权结果；HTTP 模式通过普通 HTTP 请求和约定 Header/状态交换信息。

两种模式不是换个 URL 就完全等价。请求 Header 默认传递、Metadata、Body 表达和响应 Header 映射都需要按所选协议配置。外部服务返回 HTTP 200，也不能直接当成 gRPC 授权协议中的成功消息。

授权输入中的主体必须由凭据验证或受信身份来源建立。不能只读取客户端传来的 `X-Tenant`，就把它当作已认证租户；网关到授权服务也需要自己的传输身份与访问控制。

## 3. 受限 JSON 请求的配置片段

以下 `[W]` YAML 是 **HCM 的局部 `http_filters` 配方**，不是完整 Bootstrap。假设该路由只处理小 JSON；授权 Cluster、HTTP/2、证书校验、Header 清理和前置身份链需在完整配置中定义。

```yaml
http_filters:
  - name: envoy.filters.http.ext_authz
    typed_config:
      "@type": type.googleapis.com/envoy.extensions.filters.http.ext_authz.v3.ExtAuthz
      transport_api_version: V3
      grpc_service:
        envoy_grpc:
          cluster_name: authz
        timeout: 0.040s
      failure_mode_allow: false
      status_on_error:
        code: ServiceUnavailable
      clear_route_cache: false
      validate_mutations: true
      with_request_body:
        max_request_bytes: 8192
        allow_partial_message: false
        pack_as_bytes: true
  - name: envoy.filters.http.router
    typed_config:
      "@type": type.googleapis.com/envoy.extensions.filters.http.router.v3.Router
```

关键字段：

- `grpc_service`：选择协议和目标 Cluster；`timeout` 为这次鉴权调用预算。
- `failure_mode_allow: false`：鉴权调用出错时不继续放行。
- `status_on_error`：将系统错误映射为 503，避免与策略明确拒绝混淆。
- `validate_mutations`：检查返回改写的有效性，不代替业务字段权限与允许列表。
- `with_request_body`：启用缓冲；8192 是教学上限，不是所有 API 的建议值。
- `pack_as_bytes`：gRPC 输入使用原始字节表达，避免把任意字节误当文本。

完整 Cluster 的 TLS 还需要可信 CA、服务身份/SAN 和适当客户端身份，不能只设置 SNI 就宣称验证了服务证书。[正式 API](https://www.envoyproxy.io/docs/envoy/v1.40.2/api-v3/extensions/filters/http/ext_authz/v3/ext_authz.proto)。

## 4. 完整 Body 和部分 Body 的区别

关闭部分消息允许时，超过配置缓冲边界会返回 413，且不发起正常授权检查；这条限制优先于 fail-open。开启 `allow_partial_message` 则允许将有限部分送去授权，但服务必须知道数据可能不完整。

如果权限取决于 JSON 文档末尾的字段，检查前 8 KiB 后允许并不能证明完整文档符合规则。应要求完整可解析输入，或改为可信元数据授权，不把截断当成安全优化。

大文件上传、SSE 和双向流式协议应单独设计，不能全局套用上面的 Body 缓冲配置。等待完整请求体会改变流式时序、内存与拒绝行为。

## 5. 明确拒绝与系统错误

策略服务明确拒绝可以返回适当的 403/401 等结果；超时、连接失败和无效协议响应属于系统错误。上面的配置让错误返回 503，但客户端结果仍应配合内部分类解释。

开启 `failure_mode_allow` 意味着特定调用错误下仍可能访问业务上游，不是“自动使用上次合法决策”。授权缓存也不会因为配置了 ext_authz 而凭空存在。

如果客户端取消，Envoy 与授权 RPC 的生命周期需要结合实现观察；即使网关停止等待，授权服务已执行的副作用也不会被撤销。因此授权接口尽量保持查询语义，服务端也限制计算与并发。

## 6. 路由一致性与结果改写

外部服务允许写哪些 Header/Metadata，应按固定版本配置和业务白名单限制。不能允许任意返回值改掉租户、凭据或最终业务目标。

后续 Filter 如果清空路由缓存并改变实际路由，可能让授权对象与业务执行对象不同。`clear_route_cache: false` 只约束该配置自己的行为，**不是禁止所有后续 Filter 改路由的全局开关**。需要审查整条链的路由与身份变更顺序。[官方安全说明](https://www.envoyproxy.io/docs/envoy/v1.40.2/configuration/http/http_filters/ext_authz_filter)。

## 7. 排障顺序

先找请求命中的 Route 和每路由覆盖，再核对 ext_authz 是否执行、授权 Cluster 是否就绪、调用分类与耗时、Body 是否超限，以及返回决策是否有效。不要先删除鉴权 Filter 来证明业务服务“能访问”。

记录请求 ID、决策 ID、配置版本、策略版本和缓存层来源，但不记录原始 Token/Body。授权服务本身还要观察连接、排队、运算和拒绝原因。

## 8. 自检与解答

**问：failure_mode_allow=false 时，大 Body 超限会不会自动去授权服务确认？**

答：在本例不允许部分消息的配置下，缓冲限制可直接产生 413，而不是继续正常授权。Body 上限与依赖故障是不同路径。

**问：clear_route_cache=false 能保证授权后路由永远不变吗？**

答：不能。它不约束所有后续 Filter。仍要核对路由重算、路径改写和身份修改是否改变原授权语义。

## 9. 参考资料

- [Envoy 1.40.2 ext_authz](https://www.envoyproxy.io/docs/envoy/v1.40.2/configuration/http/http_filters/ext_authz_filter)
- [Envoy 1.40.2 ext_authz API](https://www.envoyproxy.io/docs/envoy/v1.40.2/api-v3/extensions/filters/http/ext_authz/v3/ext_authz.proto)
