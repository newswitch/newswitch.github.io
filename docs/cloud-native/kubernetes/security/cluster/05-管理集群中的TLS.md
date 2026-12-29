---
title: "管理 Kubernetes 集群中的 TLS"
sidebar_label: "05. 管理集群中的 TLS"
sidebar_position: 5
description: "区分 Kubernetes 控制面 CA、etcd CA、Front Proxy CA、ServiceAccount 签名密钥、Kubelet Bootstrap 与业务证书。"
tags: [Kubernetes, TLS, PKI, CSR, Kubelet]
---

# 管理 Kubernetes 集群中的 TLS

Kubernetes 不是“只有一个根 CA”。实际部署可能分别使用集群 CA、etcd CA、Front Proxy CA 和外部业务 CA；ServiceAccount Token 签名密钥又是另一套用途。混用这些私钥会扩大信任和故障范围。

通用握手、X.509 字段、证书文件和路径验证见 [TLS 与 PKI 从零到生产学习路线](../../../../networking/security/tls-pki/00-TLS与PKI从零到生产学习路线.md)。本章只讨论 Kubernetes 控制面和节点身份。

## 1. 信任域总图

```text
cluster CA
  ├─ kube-apiserver serving certificate
  ├─ kube-controller-manager client certificate
  ├─ kube-scheduler client certificate
  ├─ admin client certificate
  └─ kubelet client/serving certificate（按部署方式）

etcd CA
  ├─ etcd server/peer certificate
  └─ apiserver-etcd client certificate

front-proxy CA
  └─ front-proxy client certificate

ServiceAccount signing key pair
  └─ 签名 JWT，不是 TLS CA

business/public CA
  └─ Ingress、Gateway、业务 Service 证书
```

具体证书是否共用 CA 取决于安装工具和组织设计。生产环境应记录每个 CA 的用途、私钥位置、有效期、轮换责任人和恢复方法。

## 2. 一次 kubectl 请求

```text
kubectl
  ├─ 用 kubeconfig 中 CA 验证 apiserver Serving Certificate
  └─ 用 Client Certificate、Bearer Token 或 Exec Credential 认证自己
          ↓
kube-apiserver
  ├─ 验证客户端身份
  ├─ 执行 Authentication / Authorization / Admission
  └─ 作为客户端使用独立证书连接 etcd、kubelet 或聚合 API
```

TLS 客户端认证成功只得到用户名和组，RBAC 仍决定是否允许某个 API 动作。

## 3. kubeadm 常见文件

典型控制平面目录 `/etc/kubernetes/pki` 可能包含：

| 文件 | 用途 |
| --- | --- |
| `ca.crt` / `ca.key` | Kubernetes Cluster CA 证书/私钥 |
| `apiserver.crt` / `apiserver.key` | API Server 服务端身份 |
| `apiserver-kubelet-client.*` | API Server 调 Kubelet 的客户端身份 |
| `front-proxy-ca.*` | 聚合层代理 CA |
| `front-proxy-client.*` | RequestHeader Proxy Client |
| `sa.key` / `sa.pub` | ServiceAccount Token 签名/验证 |
| `etcd/ca.*` | etcd CA |
| `etcd/server.*`、`peer.*` | etcd Client/Peer TLS |
| `apiserver-etcd-client.*` | API Server 连接 etcd |

CA 私钥并非所有控制平面节点都必须长期在线保存。高可用设计要在自动签发能力与私钥暴露面之间做选择。

## 4. API Server Serving Certificate

证书 SAN 必须覆盖客户端实际访问的名称和地址，例如：

- Kubernetes Service DNS；
- ClusterIP；
- 控制平面节点名称/IP；
- 负载均衡 VIP/DNS；
- 组织额外配置的 API Endpoint。

新增 VIP 后若证书没有相应 SAN，TCP 可以成功但 Kubectl 会报主机名不匹配。应重新签发证书，而不是在 Kubeconfig 中跳过验证。

## 5. Pod 内访问 API Server

启用 ServiceAccount Token 自动挂载时，投射卷通常包含：

```text
/var/run/secrets/kubernetes.io/serviceaccount/token
/var/run/secrets/kubernetes.io/serviceaccount/ca.crt
/var/run/secrets/kubernetes.io/serviceaccount/namespace
```

这对自定义 ServiceAccount 同样成立，除非 Pod 或 ServiceAccount 禁用了 `automountServiceAccountToken`。这里的 `ca.crt` 用于建立到 Kubernetes API 的信任，不是让业务 Pod 签发任意证书的 CA 私钥。

## 6. CSR API 与 Signer

CSR 对象包含：

- `spec.request` 是 PEM 编码的 PKCS#10 请求，在 API 的 JSON 中再用 Base64 表示；
- `signerName`；
- 请求用途；
- 申请者 Kubernetes 身份；
- Approval/Denial Condition；
- 签发后的证书。

内置 Signer 有明确用途：

| Signer | 典型用途 |
| --- | --- |
| `kubernetes.io/kube-apiserver-client-kubelet` | Kubelet 客户端身份 |
| `kubernetes.io/kubelet-serving` | Kubelet HTTPS Serving 身份 |
| `kubernetes.io/kube-apiserver-client` | API Server 客户端证书 |

`certificates.k8s.io/v1` 不接受历史的 `kubernetes.io/legacy-unknown`。`kubernetes.io/kubelet-serving` 不是通用 Service 证书签发器。提交任意 DNS SAN 的业务 CSR 并人工 Approve，不保证内置 Signer 会签发，也会违反其身份约束。Ingress/Service 证书应使用 cert-manager、Vault PKI 或组织 CA。

### 6.1 一个 Service 的证书，申请者、签发者、验证者分别是谁

假设 API Server 要访问 `sidecar-webhook.kube-system.svc`。上游[集群 TLS 示例](https://kubernetes.io/docs/tasks/tls/managing-tls-in-a-cluster/)里的 `example.com/serving` 是示例签发者名，不是每个集群都自带的 CA。业务拥有 Service，也不代表拥有任意 DNS 名称的签发权。

| 环节 | 此例要满足的条件 | 容易弄错的对象 |
|---|---|---|
| 申请 | 私钥由受控的凭据持有方生成和保存；请求中包含调用方实际验证的 DNS SAN，声明服务端用途 | 登录 Kubernetes 的用户名不是证书中的服务名 |
| 审批与签发 | 负责方核对申请主体是否能为该服务申请、签发者是否运行且允许该用途 | 审批者不能替代签发者 |
| 部署 | 服务端把签发结果、必要中间证书和配对私钥装入 TLS 上下文 | CSR 不会自动为任意 Deployment 创建和挂载 Secret |
| 验证 | 调用方使用正确的信任锚和验证名称建立新连接 | 能访问 API Server 的 CA 不一定签发了 Webhook 证书 |

应用入口需要共享 TLS Secret 时看[cert-manager 签发](../../../../networking/security/tls-pki/03-architecture-automation/14-ACME-cert-manager与Vault-PKI证书自动化.md)；需要每个 Pod 持有独立身份时看[Pod 短期证书投射](./18-Pod短期证书与信任包投射.md)。此例的调用方是 API Server，信任材料在[Webhook 的 caBundle](../../extensions/01-api-operators/08-Admission-Webhook扩展.md)，不是管理者电脑的浏览器。

## 7. Kubelet TLS Bootstrap

新节点常用 Bootstrap Token 进行初始认证：

```text
Bootstrap Kubeconfig
  → Kubelet 创建 Client CSR
  → Approver 检查请求者、CN、Group、Usage
  → Signer 签发 Kubelet Client Certificate
  → Kubelet 写入并轮换客户端证书
```

Serving Certificate 是另一条 CSR 和审批策略。自动批准 Serving CSR 会允许节点声明访问者要验证的地址，必须有可靠的 Node/SAN 约束，不能简单批准所有 Pending CSR。

## 8. 查看 CSR

```bash
csr=csr-example
kubectl get csr
kubectl describe csr "$csr"
kubectl get csr "$csr" -o jsonpath='{.spec.request}' |
  base64 -d |
  openssl req -noout -text -verify
```

批准前检查：

1. Requesting User/Groups；
2. Signer Name；
3. Subject CN/O；
4. SAN；
5. Usages；
6. 请求来源与节点登记信息；
7. 是否已有重复、异常或高频请求。

`kubectl certificate approve` 和 `kubectl certificate deny` 是互斥的授权决定，都会写集群。请求自身的签名验证只能证明对应私钥参与签名，不能证明申请者拥有声明的节点或地址。

### 8.1 Approved 了，为什么节点仍在用旧证书

```bash
kubectl get csr -o custom-columns='NAME:.metadata.name,SIGNER:.spec.signerName,REQUESTER:.spec.username,CONDITIONS:.status.conditions[*].type'
kubectl get csr "$csr" -o jsonpath='{.status.certificate}' |
  base64 -d | openssl x509 -noout -serial -dates -subject -issuer
```

先看第一条，再对已签发的对象执行第二条。假设同一节点申请了两份证书：

| 观察结果 | 能得出的结论 | 下一步 |
|---|---|---|
| 客户端 CSR 已 Approved，证书字段为空 | 审批已通过，签发结果还没写回 | 查 Failed 条件、对应 signer 是否运行、用途和签发策略 |
| 服务端 CSR 已有序列号 42，实际端口仍返回 39 | 签发完成，但访问路径尚未证实使用了新证书 | 核对是否连到同一节点、进程读取的文件和新建 TLS 连接 |
| 已签发的客户端证书在本地存在，仍收到 403 | 文件存在不证明这次请求用了它 | 查请求的实际身份、资源、动词及授权结果 |

证书字段为空时，解码管道没有可解析的输入，不是证书损坏。已结束的 CSR 会被清理，历史审计也不能只靠当前对象列表。见[签发器约束与清理条件](https://kubernetes.io/docs/reference/access-authn-authz/certificate-signing-requests/)。

### 8.2 请求一天有效，签回来的证书为什么只有六小时

[CertificateSigningRequest 字段](https://kubernetes.io/docs/reference/kubernetes-api/certificates/certificate-signing-request-v1/)里的 `spec.expirationSeconds` 表达期望时长，不是签发承诺。假设申请 `86400` 秒，签发策略最多给六小时。先看申请，再看实际结果；以下命令只读取对象，第二条用于已有签发结果的请求。

```bash
csr=serving-example
kubectl get csr "$csr" -o jsonpath='{.spec.signerName}{" "}{.spec.expirationSeconds}{" "}{.spec.usages}{"\n"}'
kubectl get csr "$csr" -o jsonpath='{.status.certificate}' |
  base64 -d | openssl x509 -noout -dates -ext subjectAltName,extendedKeyUsage
```

若实际 `notBefore` 为 08:00、`notAfter` 为 14:00（同日 UTC），进程到 12:00 才加载它，就只剩两小时。六小时是签发寿命，后两小时是此刻剩余时间。既不能按申请的一天排续期，也不能从加载时重新计六小时。若 SAN 缺少实际验证名，剩余时间再长也无法修正身份错误。

## 9. 到期与轮换

kubeadm 管理的控制面证书可先检查：

```bash
sudo kubeadm certs check-expiration
```

不要直接执行全量 Renew。先确认：

- 当前集群是否由 kubeadm 管理；
- 外部 CA 模式还是本地 CA；
- 高可用节点之间怎样同步；
- 静态 Pod/进程何时重新加载；
- Kubeconfig 是否嵌入旧客户端证书；
- etcd Peer/Client Certificate 的轮换顺序；
- 回滚材料和快照是否验证。

轮换后从真实 Endpoint 检查证书序列号，并验证控制器、调度器、Kubelet、etcd 和聚合 API。

## 10. 故障排查

### 10.1 API Server 证书

```bash
openssl s_client -connect api.example.com:6443 \
  -servername api.example.com \
  -CAfile /etc/kubernetes/pki/ca.crt \
  -verify_hostname api.example.com \
  -verify_return_error </dev/null
```

### 10.2 Kubeconfig

```bash
kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}{"\n"}'
kubectl get --raw=/readyz
```

前者只取当前集群地址；后者是经该入口发起的就绪检查，不能代替对每个后端的验证。不要粘贴含私钥或 Token 的完整 Kubeconfig。

### 10.3 Kubelet

```bash
journalctl -u kubelet --since '-30 min'
ls -l /var/lib/kubelet/pki
openssl x509 -in /var/lib/kubelet/pki/kubelet-client-current.pem \
  -noout -subject -issuer -serial -dates
```

### 10.4 常见模式

| 现象 | 重点检查 |
| --- | --- |
| `x509: certificate has expired` | 是客户端还是服务端证书、进程是否加载旧文件 |
| `certificate signed by unknown authority` | CA Bundle、链、错误 Endpoint |
| `certificate is valid for ..., not ...` | API VIP/DNS 是否在 SAN |
| Kubelet CSR Pending | RBAC、Approver、Signer、请求字段 |
| 一台控制平面异常 | 证书同步、静态 Pod Reload、时间与权限 |
| etcd Peer 失败 | Peer CA、SAN、双向证书和成员地址 |

## 11. 备份边界

必须区分：

- etcd 数据快照；
- CA 私钥与证书；
- ServiceAccount 签名密钥；
- Kubeconfig；
- 加密配置及 KMS 依赖。

拥有 Cluster CA 私钥或 ServiceAccount 签名私钥可能足以伪造高权限身份。备份必须加密、隔离、审计，并定期恢复验证。

## 12. 练习与答案

**问题：** ServiceAccount 的 `sa.key` 是不是集群 TLS 根 CA 私钥？

不是。它用于签名 ServiceAccount JWT；Cluster CA 私钥用于签发相应 X.509 证书，二者用途不同。

**问题：** CSR 被 Approved 后一直没有证书，为什么？

Approve 只表示授权。还要有负责该 `signerName` 的 Signer，且请求满足其字段约束并能访问签名材料。

**问题：** 能否用 Kubelet Serving Signer 给普通 Web Service 签证书？

不应这样做。该 Signer 的身份和用途面向 Kubelet，业务服务应使用专门 PKI。

## 13. 参考资料

- [Kubernetes PKI Certificates and Requirements](https://kubernetes.io/docs/setup/best-practices/certificates/)
- [Certificate Signing Requests](https://kubernetes.io/docs/reference/access-authn-authz/certificate-signing-requests/)
- [Kubelet TLS Bootstrapping](https://kubernetes.io/docs/reference/access-authn-authz/kubelet-tls-bootstrapping/)
- [kubeadm Certificate Management](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-certs/)
