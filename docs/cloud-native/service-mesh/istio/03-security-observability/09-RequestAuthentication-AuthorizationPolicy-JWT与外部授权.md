---
title: "RequestAuthentication、AuthorizationPolicy、JWT 与外部授权"
sidebar_label: "09. JWT、授权与外部鉴权"
sidebar_position: 9
description: "从来源身份与 JWT Claim 到 ALLOW/DENY/CUSTOM 策略，建立默认拒绝和可验证授权模型。"
tags: [Istio, AuthorizationPolicy, JWT, RequestAuthentication, ext-authz]
---

# RequestAuthentication、AuthorizationPolicy、JWT 与外部授权

RequestAuthentication 验证 JWT 并提取 Principal/Claim，AuthorizationPolicy 决定请求是否允许。配置 JWT 验证本身不一定拒绝没有 Token 的请求，必须配合授权策略。

## 1. 授权输入

```text
mTLS Source Principal
JWT Request Principal / Claims
Namespace、ServiceAccount
Method、Path、Host、Port
Source IP与其他属性
        ↓
AuthorizationPolicy
        ↓
CUSTOM → DENY → ALLOW（AUDIT 单独标记）
```

L4 Proxy 只能使用连接级属性；HTTP Path/Header/JWT Claim 等 L7 条件要求 Sidecar 或 Ambient Waypoint。

## 2. 评估原则

对同一工作负载，先收集所有适用策略，再按动作评估，不按 YAML 文件名或创建顺序排序：

1. 匹配 `CUSTOM` 时调用外部授权，拒绝则结束；外部放行仍要经过后续判断。
2. 任一 `DENY` 匹配就拒绝。
3. 没有适用的 `ALLOW` 策略时，这一步放行；只要存在适用的 ALLOW 策略，就必须有至少一条允许规则匹配，否则拒绝。

`AUDIT` 只标记审计需求，不改变授权决定，记录还需要审计实现。对 ALLOW 而言，省略 `rules` 表示这份策略没有可匹配的规则，`rules: [{}]` 却表示一条匹配一切的规则。其他适用的 ALLOW 仍可贡献匹配。

建立默认拒绝时先盘点调用矩阵，按 Namespace/Service Account 小范围灰度，并保留 Break-glass 管理路径。

### 2.1 请求头一样，换了调用方为什么变成 403

沿用[结算调用报价](../04-production/15-跨命名空间请求逐跳排障.md)，假设目标已要求 mTLS，信任域为 `cluster.local`，price 通过 Sidecar 接收 HTTP，下例是唯一适用的 ALLOW。它会影响选中工作负载上的其他请求，真实服务还要盘点探针、管理端和其他调用方。

```yaml
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: allow-checkout-read
  namespace: catalog
spec:
  selector:
    matchLabels:
      app: price
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/shop/sa/checkout"]
      to:
        - operation:
            ports: ["8080"]
            methods: ["GET"]
            paths: ["/v1/price"]
```

工作负载证书里的 URI 形如 `spiffe://cluster.local/ns/shop/sa/checkout`，上面 `principals` 的写法不带 URI 前缀。`shop` 是命名空间，`checkout` 是调用方的 Service Account，不是 Deployment 名。用 `kubectl -n shop get pod checkout-756d-k2 -o jsonpath='{.spec.serviceAccountName}'` 检查运行中 Pod；再对照目标侧实际看到的身份。

同一条规则里的来源与操作要**同时**满足。若误拆成两条独立规则，就会变成“这个调用方可以做任意操作，或者任意调用方可以读这个路径”。同理，另一个宽泛的 ALLOW 也可能让原本打算限制的请求通过。

## 3. JWT

核对 Issuer、Audience、JWKS 来源、缓存/轮换、时钟和 Claim 类型。JWKS Endpoint 不可用时的缓存和新 Key 行为要演练。不要把原始 Token 写入访问日志。

### 3.1 工作负载身份与用户身份如何一起检查

如果业务还要求用户凭据，先让目标上的 RequestAuthentication 根据可信发行方、受众和公钥验证 JWT；再在上例**同一个 source** 里追加 `requestPrincipals: ["*"]`，要求确实存在通过认证的请求身份。仅检查存在性不等于校验用户角色，角色或租户还需对应 Claim 条件。

| 请求到达 price 时 | 仅要求上例工作负载和操作 | 再要求有效用户身份 |
| --- | --- | --- |
| checkout 正确读取，无 JWT | 通过 | 未匹配 ALLOW，通常 403 |
| checkout 正确读取，有效 JWT | 通过 | 通过 |
| 其他服务读取，有效 JWT | 工作负载身份不符 | 仍不符 |
| checkout 调用 POST，有效 JWT | 操作不符 | 仍不符 |

两列均假定已部署 JWT 验证。若识别到无效令牌，认证层可能先返回 401；连 mTLS 握手都没完成，则不一定有目标侧 HTTP 状态码。入口验证过 JWT 不代表内部新请求也带有凭据。要明确令牌受众和委托方式，不能为消除 403 就无条件转发用户令牌。

## 4. 外部授权

CUSTOM/Envoy ext_authz 可调用 OPA 或专用鉴权服务，适合复杂策略。鉴权服务成为请求同步依赖，需要明确超时、失败开放/关闭、缓存和自身 HA；关键安全路径通常 Fail-closed，但要防止鉴权故障拖垮全站。

## 5. 常见错误

- Selector/targetRefs 未绑定目标工作负载；
- 把 TCP 端口应用按 HTTP Path 授权；
- mTLS 身份与 JWT 用户身份混淆；
- Namespace 短名称或 Trust Domain 不一致；
- 对 TCP 使用基于 HTTP 方法的 DENY：缺失的 HTTP 属性在 DENY 判断中视作匹配，可能拒绝整个端口。先准确限定协议和端口；
- Ambient 未部署 Waypoint 却配置 L7 规则。

## 6. 验收矩阵

为每个调用方列出：无 Token、合法 Token、过期、错误 Audience、不同 Claim、合法/非法 Service Account、目标 Path/Method，自动执行并断言状态码。策略变更纳入代码评审和回归测试。

字段定义：[AuthorizationPolicy](https://istio.io/latest/docs/reference/config/security/authorization-policy/)、[RequestAuthentication](https://istio.io/latest/docs/reference/config/security/request_authentication/)。

参考：[Istio Authorization](https://istio.io/latest/docs/tasks/security/authorization/)、[JWT Authentication](https://istio.io/latest/docs/tasks/security/authentication/authn-policy/)。
