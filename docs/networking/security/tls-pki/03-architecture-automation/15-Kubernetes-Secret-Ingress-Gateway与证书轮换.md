---
title: "Kubernetes Secret、Ingress、Gateway 与证书轮换"
sidebar_label: "15. Kubernetes TLS"
sidebar_position: 15
description: "理解 TLS Secret、Ingress/Gateway 终止、后端重新加密、跨命名空间引用和证书轮换加载链路。"
tags: [Kubernetes, TLS Secret, Ingress, Gateway API, cert-manager]
---

# Kubernetes Secret、Ingress、Gateway 与证书轮换

Kubernetes 只负责保存和分发对象，真正执行 TLS 握手的是 Ingress Controller、Gateway 数据面、Sidecar 或应用进程。排障必须从 API 对象一直追到数据面实际加载的证书。

## 1. TLS Secret

本文用 `app/api-tls` 提供 `api.example.com` 的证书。Ingress 和 Gateway 是两套对照方案，不要求同时接管同一域名。可以让[上一节的 Certificate](./14-ACME-cert-manager与Vault-PKI证书自动化.md)管理目标 Secret，或者由发布方导入已签发的材料；不要让两者同时维护同一个对象。手工导入的示例命令会写入集群：

```bash
kubectl -n app create secret tls api-tls \
  --cert=api.example.com.fullchain.pem \
  --key=api.example.com.key
```

对象关键结构：

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: api-tls
  namespace: gateway
type: kubernetes.io/tls
data:
  tls.crt: <base64>
  tls.key: <base64>
```

Base64 只是编码。Secret 是否在 etcd 静态加密、谁能读取、是否进入审计、备份和 Git，都是独立安全问题。

## 2. Ingress TLS 终止

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: api
  namespace: app
spec:
  tls:
    - hosts: [api.example.com]
      secretName: api-tls
  rules:
    - host: api.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: api
                port:
                  number: 8080
```

Secret 一般需与 Ingress 同命名空间，具体控制器行为还受实现和权限影响。Ingress API 描述期望状态，证书选择、热加载和上游 TLS 由 Controller 实现。

## 3. Gateway API

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: public
  namespace: gateway
spec:
  gatewayClassName: example
  listeners:
    - name: https
      protocol: HTTPS
      port: 443
      hostname: api.example.com
      tls:
        mode: Terminate
        certificateRefs:
          - kind: Secret
            name: api-tls
            namespace: app
```

### 3.1 Secret 在 app，为什么授权也要写在 app

上例故意把 Gateway 放在 `gateway`，把证书留在 `app`。省略 `certificateRefs[].namespace` 会在 Gateway 自己的命名空间查找，哪怕 `app/api-tls` 正在正常续签。如果实现支持跨命名空间证书引用，还需由目标一方允许它。按 [ReferenceGrant 的方向](https://gateway-api.sigs.k8s.io/reference/api-types/referencegrant/)，授权对象与被引用的 Secret 同命名空间：

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: ReferenceGrant
metadata:
  name: allow-gateway-api-tls
  namespace: app
spec:
  from:
    - group: gateway.networking.k8s.io
      kind: Gateway
      namespace: gateway
  to:
    - group: ""
      kind: Secret
      name: api-tls
```

先用 `kubectl api-resources --api-group=gateway.networking.k8s.io` 确认所装 CRD 实际支持的版本。`from` 限制的是来源命名空间和资源类型，并非只允许名叫 `public` 的某一个 Gateway；需要同时控制谁能在该命名空间创建或修改网关。`to.name` 则把目标收窄到单个 Secret。

这是资源引用关系的许可，不给任意用户授予读取 Secret 的 RBAC 权限，也不代替网关控制器自身的读取权限。若只是让 `app` 的 HTTPRoute 挂到 `gateway` 的监听器，主要看 `parentRefs` 和 `allowedRoutes`，不是上面这份证书授权。示例只展示监听器，业务转发还需要匹配且已被接受的路由。

## 4. 后端 TLS

下游 HTTPS 不代表 Gateway 到 Service 也使用 TLS：

```text
Client ==TLS==> Gateway ----HTTP----> Service
```

若需要重新加密，要配置后端协议、SNI、验证 CA 和目标名称：

```text
Client ==TLS==> Gateway ==TLS==> Service
```

各 Controller/Gateway 对 BackendTLSPolicy、注解或专用 CRD 的支持不同，必须按实现版本核对，不能把一种 Controller 的注解复制给另一种。

### 4.1 浏览器看到新证书，为什么请求还是 502

```mermaid
flowchart LR
    C["浏览器"] -->|"连接一：api.example.com"| G["Gateway 终止外部 TLS"]
    G -->|"连接二：stock.shop.svc"| B["库存服务 HTTPS 端口"]
    T["app/api-tls"] -.-> G
    R["shop/stock-roots"] -.-> G
```

第一段网关是服务端，用 `app/api-tls` 向浏览器出示证书。第二段网关变成客户端，需要知道后端是否讲 TLS、要校验哪个名字、信任哪一组 CA。浏览器不参与第二段握手，外部证书正常与回源失败可以同时发生。502 是可能的表现，不能靠状态码认定是 TLS。

假设路由已正确指向 `shop` 命名空间里只提供 HTTPS 的 `stock` Service，服务端证书含 DNS SAN `stock.shop.svc`。在实现支持 [BackendTLSPolicy](https://gateway-api.sigs.k8s.io/reference/api-types/policy/backendtlspolicy/) 的条件下，可把验证策略放在后端 Service 所在命名空间：

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: BackendTLSPolicy
metadata:
  name: verify-stock
  namespace: shop
spec:
  targetRefs:
    - group: ""
      kind: Service
      name: stock
  validation:
    hostname: stock.shop.svc
    caCertificateRefs:
      - group: ""
        kind: ConfigMap
        name: stock-roots
```

- `targetRefs` 指向后端 Service，不指向入口 TLS Secret。路由若在另一个命名空间，引用该 Service 的许可还需单独核对。
- `hostname` 决定回源 SNI，本例也用它验证后端证书身份。只写外部域名，后端不一定有该 SAN。网络连接目标可以是 Pod IP，校验名仍是约定的服务身份。
- `stock-roots` 存放后端可信 CA 的 PEM 材料，按标准 ConfigMap 引用使用 `ca.crt` 键。按[上游 TLS 指南](https://gateway-api.sigs.k8s.io/guides/user-guides/tls/)，这里的 CA 引用不能跨命名空间，不能照搬前端授权。验证后端与向后端出示客户端证书是不同能力；要求回源 mTLS 时还需配置后者并核对控制器支持。

如果网关收到的是纯 HTTP 响应而它期待 TLS，先查 Service 的端口映射和进程实际协议；收到对端证书但名称不匹配再查 SNI 与 SAN；链不可信则查中间链与 CA。若握手已成功，转向路由、应用错误和超时。

## 5. 应用挂载 Secret

```yaml
volumes:
  - name: tls
    secret:
      secretName: api-tls
containers:
  - name: api
    volumeMounts:
      - name: tls
        mountPath: /etc/tls
        readOnly: true
```

Secret Volume 更新通常通过节点同步和原子符号链接切换呈现，不保证应用自动重新读取。使用 `subPath` 挂载单文件不会获得 Secret 卷的自动更新。需要确认应用支持 Watch、定时重载、Signal 或滚动重启。

## 6. 集群 CA 与业务 CA 不是一回事

Kubernetes 集群包含多个证书用途：

- API Server Serving Certificate；
- Kubelet Client/Serving Certificate；
- Controller/Scheduler/API Client Certificate；
- Front Proxy CA；
- Service Account Signing Key；
- 业务 Ingress/Service Certificate。

Service Account Token 签名密钥不是 TLS CA。Kubernetes 内置 CSR Signer 也不提供一个通用的“任意业务 Service 证书 CA”；例如 `kubernetes.io/kubelet-serving` 只面向符合要求的 Kubelet Serving CSR。业务证书应使用 cert-manager、Vault 或组织 PKI 等合适签发器。

Pod 中的 `/var/run/secrets/kubernetes.io/serviceaccount/ca.crt` 用于信任 Kubernetes API 相关入口，不应默认拿来签发或验证所有内部业务域名。

## 7. 轮换的真实数据链

```text
Certificate Controller
  → 更新 Secret
  → API Watch 到 Controller/Node
  → 数据面读取 Secret
  → 构建新 TLS Context
  → 新握手使用新证书
```

### 7.1 先验连接，再比对叶证书

下面的 Bash 示例假设测试端已获准读取指定 Secret，入口使用测试信任文件 `/run/trust/public-roots.pem`，将文档保留地址换成实际入口。第一条虽然只显示公开证书字段，Kubernetes 客户端仍会取得整个 Secret。没有该权限时，让持有方提供叶证书的非敏感标识，外部探测不需要私钥或 Secret 读取权限。

```bash
set -o pipefail
kubectl -n app get secret api-tls -o jsonpath='{.data.tls\.crt}' |
  base64 -d | openssl x509 -noout -issuer -serial -dates -fingerprint -sha256

openssl s_client -connect 192.0.2.10:443 -servername api.example.com \
  -verify_hostname api.example.com -verify_return_error \
  -CAfile /run/trust/public-roots.pem -showcerts </dev/null |
  openssl x509 -noout -issuer -serial -dates -fingerprint -sha256
```

`-connect` 固定本次访问地址，`-servername` 告诉入口希望访问的站点，`-verify_hostname` 独立验证身份。保留诊断输出，结合整条管道的退出状态判断，不能只看能否解析一张证书。`-showcerts` 展示服务端发来的链，不自动证明链可信，后面的 `x509` 读取第一张证书。详见 [s_client 参数](https://docs.openssl.org/3.5/man1/openssl-s_client/)。

例如，假设已确认两个地址应由同一个入口提供同一张叶证书，测试端每次启动新进程，不导入旧会话。以下是结果整理，标识简写，并非 OpenSSL 原始输出：

```text
source                 leaf    name + chain
app/api-tls            L42     not probed
192.0.2.10:443         L42     OK
192.0.2.11:443         L41     OK
```

两条连接都能成功，因为旧证书也许尚未到期。先对照分流、监听器引用和各副本加载时间，再决定是否需要重新发布。比较完整叶证书指纹比只比序列号更可靠。若外面还有 CDN、入口同时提供不同密钥类型的证书，或平台独立托管证书，先定义每个终止点允许的证书集合；证书不同本身不是故障。

同一个 VIP 可能分流到多台代理。只测一次不能证明所有副本都切换，结合代理的实际加载记录、各入口地址及有界次数的独立探测判断。不要在发送 SNI 前仅修改 HTTP Host 头来模拟域名选择，HTTP 报文在 TLS 握手之后才发送。

## 8. 状态与事件

```bash
kubectl -n app describe certificate orders-public
kubectl -n app describe ingress api
kubectl -n gateway describe gateway.gateway.networking.k8s.io public
kubectl -n app get referencegrants.gateway.networking.k8s.io
kubectl -n shop describe backendtlspolicy.gateway.networking.k8s.io verify-stock
kubectl -n gateway get events --sort-by=.metadata.creationTimestamp
```

按选用的路径执行；手工导入证书不要求存在 Certificate。Gateway 除了整体的 Accepted 和 Programmed，还要核对目标监听器的 ResolvedRefs 和对应 Route 的父级条件。确认 observedGeneration 与对应资源本代一致，再与真实握手比较。

## 9. 练习与答案

**问题：** 更新 Secret 后旧 TLS 长连接会立刻切换证书吗？

不会。证书参与握手，新证书一般用于新连接；旧连接继续使用已派生流量密钥，除非被排空或关闭。

**问题：** 自定义 ServiceAccount 是否不会自动获得 Kubernetes API CA？

通常只要启用了 ServiceAccount 凭据自动挂载，投射卷同样包含 Token、Namespace 和 CA。是否挂载取决于 Pod/ServiceAccount 的 `automountServiceAccountToken` 等配置，不取决于是否名为 `default`。

## 10. 参考资料

- [Kubernetes TLS Secrets](https://kubernetes.io/docs/concepts/configuration/secret/#tls-secrets)
- [Kubernetes CSR Signers](https://kubernetes.io/docs/reference/access-authn-authz/certificate-signing-requests/)
- [Gateway API TLS Guide](https://gateway-api.sigs.k8s.io/guides/user-guides/tls/)
