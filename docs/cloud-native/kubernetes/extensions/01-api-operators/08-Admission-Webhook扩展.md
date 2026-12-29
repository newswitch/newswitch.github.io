---
title: "Admission Webhook 扩展：可拔插策略控制"
sidebar_label: "08. Admission Webhook 扩展：可拔插策略控制"
sidebar_position: 8
description: "通过准入 Webhook 扩展 Kubernetes API 的请求处理逻辑，实现策略验证、默认值注入与动态审计。"
tags: [Kubernetes, 扩展, PartII, 学习路线]
---

# Admission Webhook 扩展：可拔插策略控制

> 准入 Webhook（Admission Webhook）是 Kubernetes 最灵活的 API 扩展机制之一，支持在 API Server 请求处理链中插入自定义校验、变更和策略逻辑，实现安全、合规与自动化治理。

## 1. 概述 {/* #概述 */}

准入 Webhook（Admission Webhook）是 Kubernetes API 扩展体系的重要组成部分。
它允许开发者在 API Server 处理对象创建、修改、删除等请求的过程中插入自定义逻辑，常见用途包括：

- 动态校验（Validation）
- 默认值填充（Mutation）
- 安全策略检查
- 资源约束与审计扩展

通过 Webhook，Kubernetes 提供了“可插拔的策略控制能力”，而无需修改核心代码。

## 2. Kubernetes API 请求生命周期 {/* #kubernetes-api-请求生命周期 */}

理解 Admission Webhook 前，需了解请求在 API Server 的完整处理流程。下图展示了请求生命周期及 Webhook 的作用位置。

```mermaid
sequenceDiagram
    participant Client as 客户端
    participant A as API Server
    participant M as 修改服务
    participant V as 验证服务
    participant E as 存储
    Client->>A: 普通创建请求
    A->>M: 发送匹配的请求
    M-->>A: 允许并返回可选补丁
    A->>A: 应用补丁，完成其余修改
    A->>V: 发送修改后的对象
    alt 验证拒绝
        V-->>A: 不允许
        A-->>Client: 返回拒绝原因
    else 全部检查通过
        V-->>A: 允许
        A->>E: 尝试持久化
        E-->>A: 写入结果
        A-->>Client: 返回结果
    end
```

> Mutating Webhook 在验证之前执行，可用于注入默认字段或修改配置；Validating Webhook 仅用于验证，不能修改对象。

## 3. Webhook 类型与执行顺序 {/* #webhook-类型与执行顺序 */}

Kubernetes 定义了两类 Webhook，分别用于不同的扩展场景。下表总结了两类 Webhook 的功能与典型用途。

| 类型                           | 功能           | 典型用途                     |
| ------------------------------ | -------------- | ---------------------------- |
| MutatingAdmissionWebhook       | 可修改对象内容 | 注入默认值、自动添加 Sidecar |
| ValidatingAdmissionWebhook     | 只读验证对象   | 安全策略校验、字段一致性检查 |

修改阶段匹配的调用依次处理，部分修改器可能再次收到对象。之后进入验证阶段，匹配的验证 Webhook 可以并行工作。全部通过才具备写入条件；服务端预演不会持久化。配置名称的字典序不是跨组件的可靠业务依赖契约。

## 4. Webhook 配置对象结构 {/* #webhook-配置对象结构 */}

Webhook 的配置由两种资源对象定义：

- `MutatingWebhookConfiguration`
- `ValidatingWebhookConfiguration`

下方为 Mutating Webhook 配置示例，并对主要字段进行说明。

```yaml
apiVersion: admissionregistration.k8s.io/v1
kind: MutatingWebhookConfiguration
metadata:
  name: pod-mutating-webhook
webhooks:
  - name: sidecar-injector.example.com
    admissionReviewVersions: ["v1"]
    sideEffects: None
    clientConfig:
      service:
        name: sidecar-webhook
        namespace: kube-system
        path: /mutate
      caBundle: <Base64-encoded-CA-cert>
    rules:
      - operations: ["CREATE"]
        apiGroups: [""]
        apiVersions: ["v1"]
        resources: ["pods"]
    namespaceSelector:
      matchLabels:
        sidecar-injection: enabled
```

表格说明：下表解释了 Webhook 配置的主要字段。

| 字段                      | 说明                                          |
| ------------------------- | --------------------------------------------- |
| clientConfig              | 指定 Webhook 服务的访问方式（Service 或 URL） |
| rules                     | 定义哪些资源和操作会触发 Webhook              |
| namespaceSelector         | 控制哪些命名空间会应用 Webhook                |
| admissionReviewVersions   | 与 API Server 通信的版本                      |
| sideEffects               | 声明 Webhook 是否会产生副作用                 |

## 5. Webhook 服务实现示例 {/* #webhook-服务实现示例 */}

以代理注入为例。收到 Pod 的 CREATE 请求时，读取 `request.object`，判断是否需要修改。注入普通容器会影响调度资源和 Job 退出行为；需要常驻原生代理时应先核对[Sidecar 的生命周期](../../pods-workloads/05-Sidecar容器.md)。

| 对象现状 | 处理方式 |
|---|---|
| 尚无目标代理，且命中策略 | 返回一次添加操作 |
| 已存在同名且符合期望的代理 | 允许，不返回重复补丁 |
| 同名但配置不一致 | 按规则明确拒绝或交由最终验证，不静默覆盖业务容器 |

下面是**解码后**的操作数组，仅示意在已有 `containers` 数组尾部添加一个普通容器：

```json
[{"op":"add","path":"/spec/containers/-","value":{"name":"sidecar-agent","image":"example.com/agent:v1"}}]
```

HTTP 响应中必须使用 `AdmissionReview`，回传请求 UID，并将序列化后的补丁字节编码到 `response.patch`。使用 Go 的 `AdmissionResponse.Patch` 字节切片并交给标准 JSON 编码器时，不要预先再编码一次；手工构造字符串时则要完成 Base64 编码。对照[Python 修改示例](../02-admission/10-Mutating-Webhook扩展.md)和[Go 验证示例](../02-admission/09-Validating-Webhook扩展.md)。

## 6. TLS 与认证机制 {/* #tls-与认证机制 */}

第 4 节的 Service 引用要求 API Server 能够解析和访问目标，验证服务证书的名称 `sidecar-webhook.kube-system.svc` 与签发链。`caBundle` 是调用方信任的 CA 材料，不会给服务端生成私钥，也不自动完成双向认证。用 cert-manager 签发时要分别确认签发者、服务挂载的 Secret、配置中的信任包及轮换同步。

例如换 CA 后只有部分请求报 `unknown authority`，先区分是否部分后端仍加载旧链，或不同控制面实例尚未看到一致的信任包。换信任根时通常需要新旧信任重叠期，确认所有后端和调用方完成切换后再退出旧链。

### 6.1 先从一次创建请求找出 TLS 客户端

运维人员用 kubectl 提交 Pod 时，第一段 TLS 是 kubectl 验证 API Server。请求命中第 4 节的配置后，**第二段 TLS 的客户端变成了 API Server**。改个人 kubeconfig 的 CA 不能修好第二段。

```mermaid
sequenceDiagram
    participant C as kubectl
    participant A as API Server
    participant W as Webhook 服务
    C->>A: 通过已验证的 API 连接请求创建 Pod
    A->>A: 匹配规则和命名空间，读取服务引用及 caBundle
    A->>W: 新建 TLS 连接，校验服务 DNS 名称和证书链
    alt 验证失败
        A->>A: 按 failurePolicy 处理调用失败
    else 验证通过
        A->>W: 发送 AdmissionReview
        W-->>A: 返回允许、拒绝或补丁
    end
```

使用 [Service 引用](https://kubernetes.io/docs/reference/access-authn-authz/extensible-admission-controllers/)时，服务端证书需要对 `sidecar-webhook.kube-system.svc` 有效。只写了附带 `.cluster.local` 的完整名称，并不自动包含较短的 `.svc` 名称。`caBundle` 是供 API Server 验证服务端的 PEM CA 集合，在对象的 JSON 表示中以 Base64 编码。未配置时使用 API Server 所在环境的系统信任根，并不自动选择该服务的私有 CA。

```bash
kubectl get mutatingwebhookconfiguration pod-mutating-webhook -o jsonpath='{range .webhooks[*]}{.name}{" "}{.clientConfig.service.name}{" "}{.clientConfig.service.namespace}{" "}{.failurePolicy}{"\n"}{end}'
kubectl -n kube-system get service sidecar-webhook
kubectl -n kube-system get endpointslices -l kubernetes.io/service-name=sidecar-webhook
kubectl get mutatingwebhookconfiguration pod-mutating-webhook \
  -o jsonpath='{.webhooks[?(@.name=="sidecar-injector.example.com")].clientConfig.caBundle}' |
  base64 -d | openssl crl2pkcs7 -nocrl -certfile /dev/stdin |
  openssl pkcs7 -print_certs -noout
```

最后一条适用于配置了非空信任包的 Linux 环境，列出包中各张证书的主题和签发者。不能只用 `openssl x509` 读第一张就判断双根是否齐全；若两代 CA 复用了名称，还需由管理端逐张比对指纹。Service 的端口默认 443，目标进程可能监听 9443，EndpointSlice 可用于对照。普通 Pod 能连通也不能证明控制面到服务的路由畅通。

### 6.2 服务端已经换成新链，为什么信任包又变回旧的

使用 [cert-manager cainjector](https://cert-manager.io/docs/concepts/ca-injector/) 时，注解决定信任材料来源。`cert-manager.io/inject-ca-from` 指向 Certificate；`cert-manager.io/inject-ca-from-secret` 指向 Secret，来源还必须显式允许 `cert-manager.io/allow-direct-injection: "true"`。注解中的引用采用 `命名空间/名称`。签发叶证书、注入信任包、服务进程热加载是三个独立动作。

如果管理员临时改了 `caBundle`，但注入源仍只有旧根，下一次协调就可能把修改覆盖掉。先找到唯一负责写这个字段的控制器，查注解、来源和实际注入结果。不要让发布模板、注入器和应急脚本争写同一字段，也不要把服务端的 `tls.key` 当作信任材料。

以旧根 A、新根 B 分别签发两个 Webhook 副本为例：

1. 先让受控注入源提供 A+B，验证配置实际包含两份根。不要假设 Certificate 更新后会自动保留旧根。若所用来源不能维护重叠包，先设计可控的信任分发方式。
2. 等各 API Server 观察到过渡配置，再分批让服务副本加载 B 链。在部分副本仍发 A 时，两条路径都必须可验证。
3. 对照控制面调用错误、服务端握手日志与各副本实际证书。确认新连接均可用、回退不再需要 A 后再移除 A。
4. 更新 Webhook 自身的请求若也会经过故障 Webhook，要事先收窄匹配范围，保护修复路径。`failurePolicy: Ignore` 不是证书修复方案，也不会把明确的拒绝响应改为允许。

**判断题：**服务没有收到 AdmissionReview，能否断定规则未命中？不能。若错误为 `failed calling webhook` 并伴有 `x509` 校验错误，可能在发送 HTTP 请求体之前就失败了；此时优先核对调用目标、服务身份与信任包，而不是分析业务校验代码。

## 7. Webhook 与控制器的协同 {/* #webhook-与控制器的协同 */}

Webhook 与 Controller/Operator 的区别与联系如下表所示。

| 对比维度 | Webhook                | Controller                 |
| -------- | ---------------------- | -------------------------- |
| 触发时机 | 请求进入 API Server 时 | 状态变更后异步执行         |
| 执行逻辑 | 实时、同步             | 持续、异步                 |
| 返回影响 | 决定请求是否被接受     | 调整资源状态以实现期望状态 |
| 典型用途 | 安全、策略、默认值注入 | 自动化、修复、调度逻辑     |

在复杂系统中，Webhook 通常与 Controller 搭配使用：

- Webhook 负责策略把关
- Controller 实现资源收敛

## 8. 调试与测试 {/* #调试与测试 */}

```bash
kubectl get mutatingwebhookconfiguration pod-mutating-webhook -o json |
  jq '.webhooks[] | {name,rules,namespaceSelector,service:.clientConfig.service,sideEffects}'
kubectl get namespace demo --show-labels
kubectl -n kube-system get endpointslice -l kubernetes.io/service-name=sidecar-webhook
```

`kubectl create --dry-run=client -f pod-test.yaml -o yaml` 不经过服务端准入；经授权使用 `--dry-run=server` 才能观察服务端默认值和修改结果。后者仍会发出请求，不是本地离线模拟，匹配的 Webhook 必须正确声明和处理预演副作用。测试 Deployment 时不会真的生成子 Pod，要验证 Pod 级注入应使用对应的 Pod 请求。

## 9. 常见场景与最佳实践 {/* #常见场景与最佳实践 */}

下方列举了典型场景及最佳实践建议。

- **Sidecar 注入器**（如 Istio、Linkerd）：自动在 Pod 中注入代理容器，实现服务网格无侵入部署。
- **安全策略控制**（如 Kyverno、OPA Gatekeeper）：通过 Webhook 拦截对象请求，验证其是否符合策略。
- **默认值与标签注入**：自动为资源添加标准标签或默认配置。

最佳实践：

- Webhook 应尽量快速、幂等、无副作用
- 使用独立命名空间与服务账户
- 避免循环调用（Webhook 调用自身资源）
- 结合缓存与限流机制，保证 API Server 性能
- 多个修改器应能独立收敛，`failurePolicy` 不能控制执行顺序。

## 10. failurePolicy 与超时控制 {/* #failurepolicy-与超时控制 */}

这里只讨论修改和验证准入 Webhook 的调用异常，例如超时或连接失败。服务正常返回 `allowed: false` 是明确拒绝，`Ignore` 不会把它改成允许。

| 参数                    | 含义               | 建议               |
| ----------------------- | ------------------ | ------------------ |
| failurePolicy: Fail     | 拒绝请求（默认）   | 适合安全关键操作   |
| failurePolicy: Ignore   | 忽略错误，继续执行 | 适合非关键扩展功能 |

可通过 `timeoutSeconds` 限制 Webhook 最大响应时间（默认 10 秒）。

### 10.1 四个 Webhook 都低于超时，为什么一次发布仍然很慢

假设两次串行修改分别用 120 和 180 毫秒，随后两次并行验证耗时 200 和 700 毫秒。理想条件下仅这部分就约需 `120 + 180 + max(200, 700) = 1000` 毫秒。单项超时是每次调用的上限，不是整次 API 写入的延迟保证。还要计入排队、再次调用、网络和存储。

不要把 `Ignore` 理解为异步调用；即便最终放行，调用方也可能已经等到超时。先按请求资源、操作类型、Webhook 名称分解耗时，再判断能否缩小匹配范围、去掉外部依赖或改用本地 CEL。参见[动态准入机制](https://kubernetes.io/docs/reference/access-authn-authz/extensible-admission-controllers/)。

### 10.2 只执行 GET 却看到 Webhook 错误

普通读取不经过写入准入。假设只有读 `example.com/v2` 的旧数据库对象报转换失败，先查 CRD 的 `spec.conversion` 和实际服务，不要改准入配置的 `failurePolicy`。转换调用携带 `ConversionReview`，负责生成目标版本；这里的准入服务接收 `AdmissionReview`，决定是否修改或允许请求。两者可以使用同一部署，但接口、失败后果和排障证据不同。见[一次列表请求的批量转换](../../architecture/08-CRD版本转换与存储迁移.md)。

## 11. 示意架构图 {/* #示意架构图 */}

以一项匹配请求的验证服务为例，先判断是否收到有效的协议响应，再看它给出的决定。

```mermaid
flowchart TD
    A["API Server 发起校验"] --> B{"收到有效响应？"}
    B -->|"是"| C{"allowed 为真？"}
    B -->|"否"| D{"failurePolicy"}
    C -->|"是"| E["继续后续检查"]
    C -->|"否"| F["拒绝请求"]
    D -->|"Fail"| F
    D -->|"Ignore"| E
```

## 12. 总结 {/* #总结 */}

Admission Webhook 是 Kubernetes 最灵活的 API 扩展机制之一。它允许开发者在集群请求路径上注入领域逻辑，实现策略治理、动态配置和安全审计。结合 CRD、Controller、Operator，可构建完整的“策略 + 自动化 + 编排”生态。

## 13. 参考资料 {/* #参考文献 */}

1. [Admission Webhooks 官方文档 - kubernetes.io](https://kubernetes.io/docs/reference/access-authn-authz/admission-controllers/)
2. [ValidatingAdmissionWebhook 示例 - github.com](../02-admission/09-Validating-Webhook扩展.md)
3. [cert-manager 官方文档 - cert-manager.io](https://cert-manager.io/)
4. [Kyverno - kyverno.io](https://kyverno.io/)
5. [OPA Gatekeeper - open-policy-agent.github.io](https://open-policy-agent.github.io/gatekeeper/)
