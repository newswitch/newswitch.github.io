---
title: "SPIFFE 身份、证书签发、mTLS、PeerAuthentication 与 DestinationRule"
sidebar_label: "08. 身份、证书与 mTLS"
sidebar_position: 8
description: "从 Service Account 到工作负载证书、SDS、握手和策略，分析 Istio mTLS 的完整路径。"
tags: [Istio, SPIFFE, mTLS, PeerAuthentication, Certificate]
---

# SPIFFE 身份、证书签发、mTLS、PeerAuthentication 与 DestinationRule

Istio 以工作负载身份而不是 Pod IP 做服务认证。典型身份由 Trust Domain、Namespace 和 Service Account 组成，证书是短生命周期凭据。

## 1. 身份与证书路径

```text
Pod ServiceAccount Token
→ Sidecar 内的 Istio Agent 向 Istiod CA 证明身份
→ 签发X.509 SVID
→ 通过 SDS 交给同一 Pod 内的 Envoy
→ 建立mTLS并验证对端Trust Domain与身份
→ 到期前自动轮换
```

上图是 Sidecar 路径。Ambient 模式下，节点上的 ztunnel 代管本节点工作负载所需的不同身份证书；建连用相应工作负载身份，不是把所有 Pod 都变成 ztunnel 的 Service Account。参见 [Istio 身份供应](https://istio.io/latest/docs/concepts/security/)和 [Ambient 数据面](https://istio.io/latest/docs/ambient/architecture/data-plane/)。

根 CA 和中间 CA 决定证书信任链；信任域和 Service Account 界定工作负载身份。分别维护签发凭据的保护与轮换、身份授权与变更审计。

## 2. 两个策略方向

| 配置 | 作用 |
| --- | --- |
| PeerAuthentication | 目标工作负载入站接受/要求何种 mTLS 模式 |
| DestinationRule TLS | 客户端到目标的出站 TLS 行为 |

`STRICT` 要求 mTLS，`PERMISSIVE` 同时接受明文和 mTLS，常用于迁移。允许明文进入不等于允许调用业务接口；明文连接没有可用于来源身份匹配的 mTLS Principal。

### 2.1 同一个目标为什么有两个端口号

`shop/checkout` 请求 `catalog/price:80`，Service 把端口映射到 Pod 的 `8080`。下面是目标侧 Sidecar 的工作负载策略示例，假设现有调用方均已具备网格身份。

```yaml
apiVersion: security.istio.io/v1
kind: PeerAuthentication
metadata:
  name: price-inbound
  namespace: catalog
spec:
  selector:
    matchLabels:
      app: price
  mtls:
    mode: STRICT
```

| 从哪里看 | 配置或证据 | 对应端口 |
| --- | --- | --- |
| checkout 出站 | DestinationRule 的 `trafficPolicy.portLevelSettings[].port.number` | Service 的 80 |
| price 入站 | 若用 `portLevelMtls` 覆盖工作负载某个端口 | 工作负载的 8080 |
| 浏览器到入口 | HTTPS 监听器、域名证书和 SNI | 示例为 443，与 B 的身份无关 |

浏览器看到的证书证明入口域名，不证明 checkout 到 price 的连接已经使用 mTLS。若调用侧显式 `DISABLE`、目标侧 `STRICT`，连接可能在进入应用前失败。反过来，握手成功后依然可能收到授权拒绝。参见 [PeerAuthentication](https://istio.io/latest/docs/reference/config/security/peer_authentication/)和 [TLS 方向](https://istio.io/latest/docs/ops/configuration/traffic-management/tls-configuration/)。

## 3. 自动 mTLS

Istio 可根据服务发现和策略自动选择 mTLS，但显式错误 DestinationRule 可能覆盖正确行为。排障必须查看实际 Cluster Transport Socket，而不是只看 PeerAuthentication。

## 4. 证书诊断

```bash
src=checkout-756d-k2
dst=price-774-b
istioctl proxy-config secret "$src" -n shop
istioctl proxy-config secret "$dst" -n catalog
istioctl proxy-config clusters "$src" -n shop --fqdn price.catalog.svc.cluster.local --port 80 -o json |
  jq '.[] | {name,transportSocket:.transportSocket.name,matches:[.transportSocketMatches[]? | {match,socket:.transportSocket.name}]}'
kubectl -n catalog get peerauthentication.security.istio.io -o yaml
```

先在证书摘要里比较有效期和状态；检查网格根、命名空间与工作负载级策略。上面的 Cluster 摘要可能同时列出 TLS 和明文候选，需结合目标端点元数据和目标侧实际连接指标判断哪一种被选中。不要上传完整 Secret、私钥或未经脱敏的配置转储。参见 [istioctl 命令参考](https://istio.io/latest/docs/reference/commands/istioctl/)。

核对证书有效期、SAN、Issuer、Trust Domain、根证书和系统时间。握手失败常见于过期、Root 不一致、错误 SNI、跨集群信任和明文端口。

## 5. 安全迁移

```text
盘点明文客户端
→ PERMISSIVE并观察连接
→ 让所有客户端加入身份体系
→ 小范围STRICT
→ 验证异常与回滚
→ 全量STRICT
```

mTLS 只认证和加密连接，不决定“这个身份是否允许调用接口”；[AuthorizationPolicy](./09-RequestAuthentication-AuthorizationPolicy-JWT与外部授权.md) 负责授权。

## 6. CA 轮换

先让数据平面信任新旧 Root，再签发新链，等待工作负载证书轮换，最后移除旧 Root。直接替换 Root 会让存量 Proxy 相互不信任。轮换要覆盖 Sidecar、Gateway、ztunnel、Waypoint 和多集群。

## 7. 验收

用不同 Service Account 调用同一服务，抓取身份和证书；从 PERMISSIVE 切到 STRICT，证明网格内成功、明文失败；模拟错误 Root 与时钟偏移，完成诊断。

参考：[Istio Security](https://istio.io/latest/docs/concepts/security/)、[Authentication Policy](https://istio.io/latest/docs/tasks/security/authentication/)。
