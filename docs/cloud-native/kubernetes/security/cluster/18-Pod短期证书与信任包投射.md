---
title: "Pod 短期证书与信任包投射"
sidebar_label: "18. Pod 短期证书与信任包投射"
sidebar_position: 18
description: "跟踪 kubelet 如何申请并轮换工作负载证书，理解 PodCertificateRequest 与 ClusterTrustBundle、mTLS 信任方向、文件重载和故障定位。"
tags: [Kubernetes, TLS, mTLS, PodCertificateRequest, ClusterTrustBundle]
---

# Pod 短期证书与信任包投射

订单服务 `orders` 要调用库存服务 `stock`。团队希望每个订单 Pod 都有自己的短期身份，不把同一把长期私钥复制给所有副本。另一个要求是：库存服务换证后，订单服务仍能认出它。

这是两个方向的问题。订单端的**身份证明**是自己的证书链和私钥；订单端的**信任依据**是用来验证库存服务的 CA 证书集合。把自己的证书换新，并不会改变自己信任谁。

## 1. 先从一次双向 TLS 调用看两份文件

| 哪一端在验证 | 对端出示什么 | 本端根据什么判断 |
|---|---|---|
| 订单客户端验证库存服务 | 库存服务端证书链及对应私钥的持有证明 | 库存服务的可信 CA、有效期、用途和目标名称 |
| 库存服务验证订单客户端 | 订单客户端证书链及对应私钥的持有证明 | 订单身份的可信 CA、有效期、用途和签发规则 |
| 库存服务决定能否扣减库存 | 认证得到的身份和本次操作 | 服务自己的授权策略；证书链可信不等于允许扣减 |

私钥留在本端，不随证书链发给对方。单向 HTTPS 客户端通常只需要第一行。这里选双向 TLS，是为了看清两套证书如何轮换，握手细节见[mTLS 与服务身份](../../../../networking/security/tls-pki/03-architecture-automation/13-mTLS客户端证书服务身份与SPIFFE.md)。

## 2. Kubelet 申请什么，谁负责签发

上游[投射卷文档](https://kubernetes.io/docs/concepts/storage/projected-volumes/)将 `podCertificate` 和 `clusterTrustBundle` 标为 Kubernetes v1.37 起稳定。这里按稳定接口讲。低版本、混合版本节点和托管环境先查 API、节点版本及平台支持，不要只根据本地 kubectl 版本判断。支持投射也不代表集群里已经有为订单业务签发证书的控制器。

```mermaid
sequenceDiagram
    participant K as 订单节点 kubelet
    participant A as API Server
    participant S as 业务签发控制器
    participant P as 订单进程
    K->>K: 为 Pod 生成私钥和申请
    K->>A: 创建 PodCertificateRequest
    S->>A: 读取申请及关联身份
    S->>S: 验证身份和策略，确定允许的用途
    S->>A: 回写证书链、有效期和建议刷新时间
    A-->>K: 申请状态更新
    K->>P: 发布本端私钥与证书链文件
    A-->>K: 另行提供选中的库存 CA 信任包
    K->>P: 发布对端信任文件
    P->>P: 重新加载并对新连接生效
```

[PodCertificateRequest](https://kubernetes.io/docs/reference/kubernetes-api/certificates/pod-certificate-request-v1/) 是命名空间资源，记录 Pod、节点和 ServiceAccount 的名称及 UID、目标签发者以及包含公钥的请求。私钥不需要作为 Kubernetes Secret 回写。Pod 同名重建后 UID 会变，不能只凭名字把旧申请归给新实例。

**谁决定证书里写什么身份？** 业务签发者应核实绑定关系和允许的用途，再按策略生成身份。请求中的自定义注解不是可信证明。签发者若只依据工作负载自报的域名签发，就失去了身份边界。签发成功时，证书链和 `beginRefreshAt`、`notAfter` 等状态一起交还；到了刷新时间，kubelet 再申请下一份凭据，应用仍要重新加载。

| 看见的对象 | 谁在驱动 | 成功后去哪找 |
|---|---|---|
| `CertificateSigningRequest` | 节点引导或其他 CSR 申请者，结合审批和签发策略 | 集群作用域 CSR 的 `status.certificate`，由申请方取用 |
| `Certificate` / `CertificateRequest` | cert-manager 及对应 Issuer | 常规 Certificate 流程写入指定 TLS Secret |
| `PodCertificateRequest` | kubelet 与匹配的签发控制器 | 申请状态有证书链，凭据交给对应 Pod 的卷 |

没有匹配的签发者，光添加一个 `signerName` 不会产生证书。对暂不支持该投射方式的集群，可选[cert-manager 与 Secret](../../../../networking/security/tls-pki/03-architecture-automation/14-ACME-cert-manager与Vault-PKI证书自动化.md)或已有的工作负载身份代理。前者若由所有副本共用一个 Secret，就不再是每个 Pod 各持一份独立私钥。

## 3. 用一份 Pod 声明区分两个方向

以下是订单 Pod 的 `spec` 片段。假设平台已部署两个业务签发者，授权 `orders-reader` 使用客户端身份，并发布带相应标签的库存服务 CA。镜像、签发者和标签均为示例；应用必须支持读取组合 PEM 文件。

```yaml
spec:
  serviceAccountName: orders-reader
  containers:
    - name: orders
      image: registry.example.com/orders:1.0
      volumeMounts:
        - name: service-tls
          mountPath: /run/orders/tls
          readOnly: true
  volumes:
    - name: service-tls
      projected:
        defaultMode: 0440
        sources:
          - podCertificate:
              signerName: pki.example.com/orders-client
              keyType: ECDSAP256
              maxExpirationSeconds: 43200
              credentialBundlePath: client.pem
          - clusterTrustBundle:
              signerName: pki.example.com/stock-server
              labelSelector:
                matchLabels:
                  environment: production
              path: stock-roots.pem
```

- `client.pem` 含私钥和本端证书链，不能打印或上传。`43200` 秒是允许的最长寿命 12 小时，不保证一定签足 12 小时，也不是每 12 小时刷新一次。还需核对签发者支持的密钥类型、进程的 UID/组和实际文件权限。
- `stock-roots.pem` 包含订单端用来验证库存服务的信任锚。两个 `signerName` 故意不同。库存端还要反向配置信任订单客户端的 CA。
- 进程兼容时，优先一次打开组合文件。若用 `keyPath` 和 `certificateChainPath` 分成两个文件，读取之间恰逢轮换就可能拿到不同代。应用应先在内存构造候选 TLS 配置，核对证书和私钥匹配，再整体切换；失败要告警，不要退回跳过验证。
- 本端凭据与对端信任包分别更新。共用一个目录并不保证两者同一时刻生效，也不会自动把 `stock-roots.pem` 加入语言运行时的系统信任库。

### 3.1 怎样判断选中的 CA 是否正确

[ClusterTrustBundle](https://kubernetes.io/docs/reference/kubernetes-api/certificates/cluster-trust-bundle-v1/) 是集群作用域的信任材料。可以按 `name` 取一份，也可以按签发者和标签选择多份。**按签发者选时，省略 `labelSelector` 选不到对象；写成 `labelSelector: {}` 则选择该签发者下的全部对象。** 后者可能连测试环境的根也一起纳入，所以示例明确限制标签。

没有匹配对象时，默认阻止依赖该卷的容器启动。`optional: true` 可以得到空文件，不会凭空建立信任；客户端如何处理空信任库仍取决于实现。不要为解决挂载失败就把必需的 CA 设为可选。

信任包可在集群内广泛读取，不能放私钥。更重要的是控制谁可以改变信任：按[签发者关联规则](https://kubernetes.io/docs/reference/access-authn-authz/certificate-signing-requests/)，写入关联对象还需要对相应签发者的 `attest` 权限。若用标签选择新旧两份根，迁移时要确认二者都匹配，不能只在仓库里看见新文件就切换叶证书。

## 4. 一个副本能访问，另一个副本不能，先查哪一步

以下只读查询以 `shop` 命名空间为例。先对比两个 Pod 的 UID、所在节点与事件时间，再定位该 Pod 自己的请求。无权列出集群级对象时请平台管理员核对，不要为了检查证书给应用扩大权限。

```bash
kubectl api-resources --api-group=certificates.k8s.io
kubectl explain pod.spec.volumes.projected.sources.podCertificate
kubectl -n shop get pods -o custom-columns='NAME:.metadata.name,UID:.metadata.uid,NODE:.spec.nodeName'
kubectl -n shop get podcertificaterequests.certificates.k8s.io -o custom-columns='POD:.spec.podName,UID:.spec.podUID,SIGNER:.spec.signerName,STATE:.status.conditions[*].type,REFRESH:.status.beginRefreshAt,END:.status.notAfter'
kubectl get clustertrustbundles.certificates.k8s.io -l environment=production -o custom-columns='NAME:.metadata.name,SIGNER:.spec.signerName'
```

假设当前时间为 10:15 UTC，截取两次申请记录，时间和 UID 已简写：

```text
POD        UID   SIGNER                          STATE    REFRESH   END
orders-0   a21   pki.example.com/orders-client   Issued   10:00     12:00
orders-0   a21   pki.example.com/orders-client   Denied   <none>    <none>
```

这不表示同一条申请既成功又失败。若时间顺序确认后者是刷新请求，旧证书在 12:00 到期，此时最多还剩 105 分钟。结合实际挂载和加载时间确认是否仍在用旧证书。查询结果并非长期历史库，旧请求已清理时要查签发端记录。

| 现象 | 下一步 |
|---|---|
| 没有新请求 | 先确认 API 是否可用、权限、Pod 是否已分配节点及对应 kubelet 的事件 |
| 长时间无终态 | 对照签发者名称、控制器是否监听该请求和服务可用性 |
| `Denied` 或 `Failed` | 前者优先核对身份与策略，后者看签发者报出的失败原因；不要套用 CSR 的手工批准命令 |
| `Issued` 但容器未启动 | 另查必需信任包是否匹配、其他卷和容器启动条件 |
| 已运行但握手失败 | 比较实际加载时间、对端看到的证书、双方信任包、目标名称和时钟 |

## 5. 理解检查与答案

**问：把客户端私钥换成每 Pod 独立生成的，删除 Pod 就能立即吊销已经签发的证书吗？** 不能据此保证。凭据不再续期不等于所有验证者会实时查询 Pod 状态。验证端的策略、证书有效期和已有会话都需要单独考虑。

**问：只换库存服务的根 CA，订单端一定也要换自己的客户端证书吗？** 不一定。要更新的是验证库存服务的信任集合。只有客户端证书的签发链或服务端对客户端的信任也变了，才需要协调另一方向。继续看[双向认证的过渡矩阵](../../../../networking/security/tls-pki/03-architecture-automation/13-mTLS客户端证书服务身份与SPIFFE.md)和[Webhook 信任包轮换](../../extensions/01-api-operators/08-Admission-Webhook扩展.md)。
