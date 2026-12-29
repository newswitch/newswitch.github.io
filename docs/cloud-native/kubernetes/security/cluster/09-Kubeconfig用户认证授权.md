---
title: "客户端证书与 RBAC：从提交 CSR 到轮换 kubeconfig"
sidebar_label: "09. 客户端证书与最小授权"
sidebar_position: 9
description: "区分本地用户、请求提交者和证书主体，读懂 CSR 审批、签发、命名空间授权与凭据失效。"
tags: [Kubernetes, 安全, CSR, RBAC, kubeconfig]
---

# 客户端证书与 RBAC：从提交 CSR 到轮换 kubeconfig

想让开发者只能读 `shop` 里的 `atlas-chat` Deployment。有人把 kubeconfig 中的用户改成 `reader`，还把默认命名空间改成 shop。结果他仍能访问原来的其他命名空间。为什么？

本地别名只是查找凭据的索引，默认命名空间只是补齐请求路径。**证书回答“你是谁”，授权规则才决定“你能对哪个对象做什么”。** 本文假定使用信任客户端证书的 API Server 和 RBAC；托管集群是否提供签发器、是否允许用户申请证书要另行确认。

## 1. 建连时有两次方向相反的校验

| 校验方向 | 校验方手中的材料 | 对端出示什么 | 典型问题 |
| --- | --- | --- | --- |
| 客户端验证 API 端点 | kubeconfig 中的 CA 或系统信任库、待校验主机名 | 服务端证书链 | 域名不在 SAN 中、更新后还信任旧 CA |
| API 端点验证客户端 | 服务端信任的客户端 CA | 客户端证书链及持有相应私钥的证明 | 证书过期、用途不匹配、签发者不被信任 |

这两条信任链可能使用不同 CA。用户端需要服务端 CA 的**公开证书**和自己的客户端凭据，不需要集群 CA 私钥。若 TLS 在代理上终止，还应沿连接逐跳确认真正验证证书的组件，不能默认后端看到了原始客户端证书。

按 [Kubernetes 的 X.509 认证规则](https://kubernetes.io/docs/reference/access-authn-authz/authentication/)，常见配置下主题 `CN=devuser, O=shop-readers` 映射出用户名 `devuser`、组 `shop-readers`；认证成功通常还属于 `system:authenticated`。证书含多个 O 时要逐个审核。不能在未验证身份和组归属的情况下照单批准。

## 2. 为什么 CSR 显示 Approved 却没有证书

### 2.1 三个人名可能完全不同

1. 申请者在受控环境生成密钥对，私钥留在使用方，用它签署包含公钥和期望主体的 PKCS#10 请求。
2. 有权提交的人或系统创建集群级 CertificateSigningRequest（CSR）。API 记录提交者身份，例如 `provisioner`，并不表示新证书将属于它。
3. 审批者核对提交者、请求中的 CN/O、用途、有效期和授权依据。审批表达的是同意签发，不产生证书。
4. 与 `signerName` 相匹配的签发器处理已批准的请求，核对自己的策略，将已签发证书写回 `status.certificate`。内置通用客户端签发器不自动批准这类申请。
5. 使用者获得证书，配合本地私钥装入 [独立 kubeconfig 用户项](../../operations/access/04-kubeconfig与跨集群访问.md)。假设别名叫 `east-reader`，最终绑定对象仍应根据服务端识别的 `devuser` 或组决定。

[客户端 CSR 示例](https://kubernetes.io/docs/tasks/tls/certificate-issue-client-csr/)中值得逐项核对的是下面几个字段。这里只展示 spec 片段，省略必需的 `request`，不是可提交的申请。

```yaml
spec:
  signerName: kubernetes.io/kube-apiserver-client
  expirationSeconds: 3600
  usages:
    - client auth
```

`3600` 是期望的一小时，不是签发承诺。该字段最小 600 秒，内置签发器还受集群签发时长上限约束；最终取证书的有效期。签发器用途及控制器条件见 [CSR 参考](https://kubernetes.io/docs/reference/access-authn-authz/certificate-signing-requests/)。

### 2.2 只读哪些字段就能找到停下来的步骤

以下适用于有权查看这份 CSR 的人员，假设使用 GNU base64 和 OpenSSL。请求和证书可能包含个人及组织标识，输出也应限制传播。

```bash
kubectl get csr shop-reader-01 -o custom-columns='REQUESTER:.spec.username,SIGNER:.spec.signerName,CONDITIONS:.status.conditions[*].type'
kubectl get csr shop-reader-01 -o jsonpath='{.spec.request}' | base64 -d | openssl req -noout -subject
# 确认已签发后才解析证书
kubectl get csr shop-reader-01 -o jsonpath='{.status.certificate}' | base64 -d | openssl x509 -noout -subject -issuer -dates -purpose
```

| 观察 | 下一步 | 不能推断 |
| --- | --- | --- |
| 尚无批准条件 | 核对审批策略、申请主体和用途 | 不是让申请者给自己加审批权限 |
| Approved、证书为空 | 看有无 Failed 条件、对应签发器是否运行及是否接受这份请求 | 不是下载端的 RBAC 绑定问题 |
| 已返回证书 | 比较请求主体、签发主体、用途、时间，再比客户端实际使用的材料 | 不代表证书已分发或用户已获授权 |

若字段为空，直接送给 OpenSSL 只会得到解析失败。先检查 API 返回状态和字段是否存在，避免把空输入误判为损坏。

## 3. 把权限缩到一条 GET

### 3.1 授权范围来自哪几个字段

假设客户端身份已确认是 `devuser`。以下是供审阅的最小规则，不是让使用者自行创建绑定。若需求是给一组人访问，应另行核对成员来源再使用 Group 主体。

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: read-atlas
  namespace: shop
rules:
  - apiGroups: ["apps"]
    resources: ["deployments"]
    resourceNames: ["atlas-chat"]
    verbs: ["get"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: devuser-read-atlas
  namespace: shop
subjects:
  - kind: User
    name: devuser
    apiGroup: rbac.authorization.k8s.io
roleRef:
  kind: Role
  name: read-atlas
  apiGroup: rbac.authorization.k8s.io
```

`GET /apis/apps/v1/namespaces/shop/deployments/atlas-chat` 有对象名，映射为 get。去掉末尾对象名，HTTP 方法还是 GET，但变成对集合的 list。查询 `deployments/scale` 又是另一个子资源。只读一个对象和让界面枚举整个列表不是同一个需求。

### 3.2 为什么要验证应该失败的请求

```bash
kubectl --kubeconfig=./example.yaml auth whoami
kubectl --kubeconfig=./example.yaml -n shop auth can-i get deployments.apps/atlas-chat
kubectl --kubeconfig=./example.yaml -n shop auth can-i get deployments.apps/other
kubectl --kubeconfig=./example.yaml -n shop auth can-i list deployments.apps
kubectl --kubeconfig=./example.yaml -n test auth can-i get deployments.apps/atlas-chat
```

在没有其他相关授权且允许自查的前提下，后四行预期分别是 `yes / no / no / no`。若第二个对象也能读，先核对实际身份、组和其他绑定。RBAC 规则是累加的；给一个已有宽权限的人再加小 Role，不会把他限制到小 Role 里。参见[最小权限建议](https://kubernetes.io/docs/concepts/security/rbac-good-practices/)及[RBAC 的资源与子资源](../identity/03-RBAC.md)。

## 4. 证书轮换为什么不等于撤销

设旧证书 12:00 过期，新证书 11:30 已生效，两者都映射到同一个用户和组。11:35 一次访问成功，**能否证明切换完成？** 不能：两张证书在重叠期都可能通过，用户名也完全一样。

| 阶段 | 需要的证据 | 容易漏掉的事情 |
| --- | --- | --- |
| 签发 | 新证书的主体、用途、起止时间和序列号 | 签发成功但尚未到生效时间，节点时钟偏移 |
| 分发 | 核对每个客户端使用的文件或内嵌数据版本 | 替换了文件，但生效条目实际上引用内嵌数据 |
| 切换 | 让客户端按其实现重新加载并建立新连接，核对实际证书和允许、拒绝两组操作 | 旧连接、缓存、独立 CI 运行器还在使用旧材料 |
| 回收 | 记录旧副本持有者、失效边界与残余权限 | 删除了 CSR 或本机文件，其他副本并未因此失效 |

对文件型材料，可在本机比对已签发的**公开证书**与实际挂载文件，不能用私钥做日志样本。

```bash
openssl x509 -in ./pki/reader.crt -noout -serial -issuer -subject -dates -fingerprint -sha256
```

文件指纹证明磁盘上是哪张证书，不证明长期运行的进程用了它。若无法拿到连接层证据，应明确记录这一限制，结合进程加载方式、受控重连和旧证书过期后的新连接验证。

上游 API Server 的常规客户端证书认证不提供逐张证书的吊销名单。删除 CSR 不会改变证书的密码学有效期。若怀疑泄露，先控制分发和访问路径，盘点直接授权与组授权；撤销同一主体的权限也会影响新证书。不要把换 CA 当作单个用户的日常撤权操作。托管入口可能额外提供凭据失效能力，见[ACK 的凭据与授权边界](../../../public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md)。

**自检**：用户已从公司目录的读者组移除，为什么拿旧证书还能读？如果组来自证书里的 O，认证时并没有实时回查目录。需要确认旧证书是否仍受信、组绑定是否还在、还有没有别的授权来源。
