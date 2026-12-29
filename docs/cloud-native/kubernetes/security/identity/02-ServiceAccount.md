---
title: "ServiceAccount"
sidebar_label: "02. ServiceAccount"
sidebar_position: 2
description: "详细介绍 Kubernetes 中的 ServiceAccount 概念，包括其作用、配置方法和最佳实践，帮助理解 Pod 身份认证机制。"
tags: [Kubernetes, 身份认证, 学习路线]
---

# ServiceAccount

> ServiceAccount 是 Kubernetes 集群中 Pod 身份认证与权限控制的基础机制，合理配置可提升安全性与自动化水平。

## 1. ServiceAccount 基本概念 {/* #serviceaccount-基本概念 */}

在 Kubernetes 中，ServiceAccount（服务账号）为 Pod 内进程提供身份凭证。与用户账号（User Account）不同，ServiceAccount 主要用于 Pod 与 API Server 的通信认证。

每个命名空间通常都有一个 `default` ServiceAccount。未显式指定时，Pod 在准入阶段获得这个身份。**选定身份、获得凭证、拿凭证发请求、通过授权**是四个环节，应用不会因为绑定了身份就自动发出已认证的请求。

```mermaid
flowchart LR
    A[Pod 启动] --> B{ServiceAccount 绑定}
    B -- 未指定 --> C[default ServiceAccount]
    B -- 已指定 --> D[自定义 ServiceAccount]
    C & D --> E[API Server 认证]
```

![ServiceAccount 与 Pod 认证关系](/images/k8s/auth/serviceaccount/ced0e8782a79e5e1d4702c2256adf4a4.svg)

## 2. 使用默认的 ServiceAccount {/* #使用默认的-serviceaccount */}

当创建 Pod 时，若未指定 ServiceAccount，系统会自动分配同 namespace 下的 `default` ServiceAccount。

你可以通过如下命令查看 Pod 的 ServiceAccount 配置：

```bash
kubectl get pod my-pod -o jsonpath='{.spec.serviceAccountName}'
```

返回的是当前 Pod 的 `spec.serviceAccountName`，不含令牌内容。

### 2.1 访问 API 权限 {/* #访问-api-权限 */}

ServiceAccount 能否访问 API 取决于 RBAC（基于角色的访问控制）配置。Pod 内应用可通过自动挂载的 ServiceAccount Token 访问 Kubernetes API。

### 2.2 禁用自动挂载 {/* #禁用自动挂载 */}

自 Kubernetes v1.6 起，可在 ServiceAccount 或 Pod 级别禁用凭证自动挂载：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: my-pod
spec:
  serviceAccountName: build-robot
  automountServiceAccountToken: false
```

如果在 Pod 和 ServiceAccount 中同时设置了 `automountServiceAccountToken`，Pod 设置中的优先级更高。

> **更新（2025）**
>
> - 自 Kubernetes v1.24 起，ServiceAccount 默认不再自动创建 Secret 类型的长期 Token，推荐使用 BoundServiceAccountTokenVolume（短期 Token，自动轮换）。
> - `secrets` 字段已不推荐使用，建议通过 `TokenRequest` API 获取临时 Token。

## 3. 创建和管理 ServiceAccount {/* #创建和管理-serviceaccount */}

### 3.1 查看现有 ServiceAccount {/* #查看现有-serviceaccount */}

列出当前 namespace 下所有 ServiceAccount：

```bash
kubectl get serviceaccounts
```

### 3.2 创建自定义 ServiceAccount {/* #创建自定义-serviceaccount */}

通过 YAML 或命令行创建 ServiceAccount：

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: build-robot
  namespace: default
```

```bash
kubectl create serviceaccount build-robot
```

### 3.3 查看 ServiceAccount 详情 {/* #查看-serviceaccount-详情 */}

```bash
kubectl get serviceaccounts/build-robot -o yaml
```

### 3.4 在 Pod 中使用自定义 ServiceAccount {/* #在-pod-中使用自定义-serviceaccount */}

在 Pod 规范中指定 ServiceAccount：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: my-pod
spec:
  serviceAccountName: build-robot
  containers:
  - name: my-container
    image: nginx
```

- ServiceAccount 必须在 Pod 创建前存在，否则创建会被拒绝。
- 已创建的 Pod 不可更改其 ServiceAccount。

## 4. Token 管理 {/* #token-管理 */}

### 4.1 现代 Token 机制 {/* #现代-token-机制 */}

在当前常见集群里，ServiceAccount 准入插件为需要默认凭证的 Pod 补充投射卷和挂载。是 kubelet 根据 Pod 定义去请求令牌，不要求业务先持有一枚 Token 来换取第一枚。

```mermaid
sequenceDiagram
    participant API as API Server
    participant K as kubelet
    participant V as 投射卷
    participant APP as 应用客户端
    K->>API: TokenRequest（身份、受众、Pod UID、期望期限）
    API-->>K: 令牌与实际过期时间
    K->>V: 发布文件
    APP->>V: 读取当前凭证
    APP->>API: 带凭证请求已授权的资源
    K->>API: 到达刷新条件后再次申请
    API-->>K: 新令牌
    K->>V: 更新文件
    APP->>V: 重新打开文件并更新客户端
```

[官方令牌投射说明](https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/)中，kubelet 会在令牌年龄超过生存期的 80% 或已超过 24 小时时主动请求轮换。举例说，实际生存期为 1 小时，大约 48 分钟后进入刷新区间。这里使用的是**实际期限**，并非保证第 48 分钟文件一定切换，也不是应用可以固定睡眠的时间。

### 4.2 手动创建长期 Token（不推荐） {/* #手动创建长期-token不推荐 */}

兼容旧系统时，可能会见到类型为 `kubernetes.io/service-account-token`、注解 `kubernetes.io/service-account.name` 指向服务账号的 Secret。这是另一条凭证链，不具备上面的按 Pod 自动轮换语义。迁移前确认旧消费者、撤销计划和新凭证刷新路径，不要通过输出 Secret 来核对令牌。

### 4.3 禁用自动挂载后，为什么仍有 token 文件

`automountServiceAccountToken: false` 关闭的是默认注入；Pod 字段优先于 ServiceAccount 字段。以下片段显式申请了一枚仅供内部制品服务验证的令牌，假设该接收方信任集群签发方并要求受众为 `artifacts.example`。

```yaml
spec:
  serviceAccountName: build-robot
  automountServiceAccountToken: false
  containers:
    - name: uploader
      image: registry.example/uploader:v2
      volumeMounts:
        - name: identity
          mountPath: /var/run/artifacts
          readOnly: true
  volumes:
    - name: identity
      projected:
        sources:
          - serviceAccountToken:
              audience: artifacts.example
              expirationSeconds: 3600
              path: token
```

服务端应按预期受众验证。制品服务用的令牌不会因为身份一样就必然被 Kubernetes API 接受。排障时检查**实际 Pod** 的卷来源、挂载到哪个容器、是否被准入组件修改过。没有自动注入，也可能有显式投射。参见[服务账号与自动挂载](https://kubernetes.io/docs/concepts/security/service-accounts/)。

### 4.4 为什么重建同名 Pod 后，旧令牌的验证结果不同

Kubernetes API Server 验证绑定令牌时会检查绑定对象的身份。旧 Pod 消失后，新 Pod 即使同名，UID 也不同。对于正等待删除的对象，[服务账号管理说明](https://kubernetes.io/docs/reference/access-authn-authz/service-accounts-admin/)规定了相对于删除时间戳的失效窗口，不能把发起删除请求等同于所有地方同时撤销。

外部服务可以向 API Server 提交 TokenReview，显式指定预期受众，核对认证结果、受众和主体，再自行决定业务权限。这需要受控的审核调用权限，也引入了对 API 的在线依赖。离线验证则要核对签发方、可信签名、有效期和受众，不能单靠 JWT 立即发现原 Pod 已删除。若还兑换过外部会话，要另查该会话的过期与撤销。

### 4.5 TokenReview 成功，为什么制品服务仍然应该拒绝

假设外部制品服务希望接受为 `artifacts.example` 签发的令牌。这里有两个身份：制品服务用自己的受控凭据向 API Server 发起 [TokenReview](https://kubernetes.io/docs/reference/kubernetes-api/definitions/token-review-v1-authentication/)；被审核的是访问者交给它的令牌。前者有审核权限，不代表后者可以下载任意文件。

收到 HTTP 成功响应，只表示审核请求得到处理。接收方还要检查状态中的认证结果、受众交集和主体，再执行自己的资源授权。不保存请求体，不把提交给审核接口的凭据记入应用日志。

| 返回情况（仅示意） | 对制品服务意味着什么 |
| --- | --- |
| 审核请求本身 403 | 先查审核调用者能否创建 tokenreviews，不等于访问者令牌无效 |
| `authenticated=false` 或审核出错 | 没有得到肯定的认证结论；区分凭据问题和审核服务故障，不放行 |
| `authenticated=true`，受众列表为空 | 不能据此认定适用于制品服务；空值的兼容语义指向 Kubernetes API 受众 |
| 预期受众匹配，但主体是另一个命名空间的同名账号 | 身份成立，业务授权不匹配，拒绝读取目标路径 |

服务端应在请求中显式设置预期 `spec.audiences`，并核对 `status.audiences` 包含接收方认可的值。若审核结果被本地缓存，过期时间、对象删除和授权变更后的可见延迟也要纳入设计。

## 5. 配置镜像拉取密钥 {/* #配置镜像拉取密钥 */}

### 5.1 创建镜像拉取密钥 {/* #创建镜像拉取密钥 */}

使用[专用的仓库认证文件](../../../../storage/kubernetes/volumes/04-Secret.md)创建同命名空间的 Secret，避免把密码放到参数中：

```bash
kubectl create secret generic myregistrykey \
  --type=kubernetes.io/dockerconfigjson \
  --from-file=.dockerconfigjson=/run/inputs/registry.json
```

### 5.2 添加到 ServiceAccount {/* #添加到-serviceaccount */}

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: build-robot
imagePullSecrets:
  - name: myregistrykey
```

为什么同一命名空间的其他 Pod 仍拉不下来？默认准入只在新 Pod 使用这个 ServiceAccount 且自身未提供拉取凭据列表时，才从该账号填入列表。检查最终 Pod 的 `spec.imagePullSecrets`，不要假设会与原有列表合并，也不会追溯修改已创建的 Pod。

### 5.3 镜像拉取发生在容器进程启动之前

假设 `demo` 中的 `build-robot` 已关联 `myregistrykey`，新副本却提示 `denied`。先核对事实，不输出 Secret 数据：

```bash
kubectl -n demo get sa build-robot -o jsonpath='{.imagePullSecrets[*].name}{"\n"}'
kubectl -n demo get pod infer-2 -o jsonpath='{.spec.serviceAccountName}{" "}{.spec.imagePullSecrets[*].name}{"\n"}'
kubectl -n demo get pod infer-2 -o jsonpath='{range .spec.containers[*]}{.image}{"\n"}{end}'
```

```text
myregistrykey
build-robot legacy-key
registry.example.com/ai/infer:v7
```

这里实际 Pod 使用的是 `legacy-key`，不能根据第一行认定 `myregistrykey` 已交给本次请求。再查模板和准入变更，在授权范围内核对引用对象的存在性、类型、目标主机和端口；凭据存在仍可能没有仓库 `ai/infer` 的读取权限。容器内部的登录文件此时还用不上。不要为了排查仓库权限给业务账号添加读取所有 Secret 的 RBAC 权限。

另一条路径是[节点上的 kubelet 凭据插件](https://kubernetes.io/docs/tasks/administer-cluster/kubelet-credential-provider/)。kubelet 依据 `matchImages` 匹配要拉取的引用，调用配置好的可执行程序获取凭据，再交给运行时。若只有新节点失败，核对节点组的插件版本、配置加载和到身份服务的网络。仓库换端口、地址被准入改写或仓库路径不再匹配，都可能让插件根本没被调用。

### 5.4 两个 Pod 共用一个账号，就能复用仓库凭据吗

常见的误解是把下面两种缓存键当成同一个参数：

| 谁设置 | 字段 | 回答什么问题 |
| --- | --- | --- |
| 节点上的[插件配置](https://kubernetes.io/docs/reference/config-api/kubelet-config.v1/) | `tokenAttributes.cacheType` | 使用服务账号令牌时，按具体 `Token` 还是 `ServiceAccount` 区分身份 |
| 插件的[响应](https://kubernetes.io/docs/reference/config-api/kubelet-credentialprovider.v1/) | `cacheKeyType`、`cacheDuration` | 对镜像、仓库或更大范围复用多长时间；作用域可取 `Image`、`Registry`、`Global` |

当启用了对应特性且插件配置了 `tokenAttributes`，kubelet 可为插件请求面向指定受众的令牌。插件用它换取仓库能识别的身份。这和给应用容器挂一个访问 Kubernetes API 的令牌文件不是同一次凭据交付。

举例：推理 Pod 和离线任务都用 `build-robot`。若授权依赖令牌里的 Pod 身份，就不能仅因账号相同而跨 Pod 复用，应按令牌隔离。若同一仓库中只有一个项目对它开放，也不能假设另一个项目享有相同权限。缓存作用域只决定何时复用插件结果，不扩大仓库授权。响应未指定时长时取配置中的 `defaultCacheDuration`，显式为零则不缓存这次凭据；这不会删除节点已有的镜像层。

最后核对[节点本地复用与凭据校验](../../../containers/images/05-从镜像拉取到容器启动与节点缓存.md)。凭据还在缓存、镜像还在磁盘、仓库此刻仍允许一次全新拉取，分别需要不同的证据。

## 6. ServiceAccount 与 RBAC 权限管理 {/* #serviceaccount-与-rbac-权限管理 */}

通过 RBAC（Role-Based Access Control）可为 ServiceAccount 赋予精细化权限。

### 6.1 创建 ServiceAccount {/* #创建-serviceaccount */}

```bash
kubectl create serviceaccount sample-sa
```

### 6.2 获取 ServiceAccount Token {/* #获取-serviceaccount-token */}

集群内客户端优先读取投射文件。`kubectl create token sample-sa` 会向 TokenRequest 接口申请凭证并输出敏感值，不适合放到共享终端记录或流水线日志。只检查权限时，有模拟授权的管理员可以直接查询，例如：

```bash
kubectl auth can-i get pods -n default --as=system:serviceaccount:default:sample-sa
```

此命令检查给定主体的授权结果，不验证容器里的 Token 是否有效。以下示例假定账号建在 default，展示 ClusterRoleBinding 带来的全集群授权范围。若仅需查看一个命名空间，应改用该命名空间的 RoleBinding，并移除不需要的资源及动词，包括不必读取的日志。

### 6.3 创建 ClusterRole {/* #创建-clusterrole */}

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: viewer-role
rules:
- apiGroups: [""]
  resources:
  - pods
  - pods/status
  - pods/log
  - services
  - services/status
  - endpoints
  verbs:
  - get
  - list
  - watch
- apiGroups: ["apps"]
  resources:
  - deployments
  - deployments/status
  verbs:
  - get
  - list
  - watch
```

### 6.4 创建 ClusterRoleBinding {/* #创建-clusterrolebinding */}

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: sample-role-binding
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: viewer-role
subjects:
- kind: ServiceAccount
  name: sample-sa
  namespace: default
```

### 6.5 配置 kubeconfig {/* #配置-kubeconfig */}

下方仅演示字段关系。把临时值复制进静态 `token` 字段不会随 kubelet 的文件更新而刷新；长期客户端需采用支持续期的凭证提供方式。

```yaml
apiVersion: v1
clusters:
- cluster:
    certificate-authority-data: <BASE64_ENCODED_CA_CERT>
    server: https://your-k8s-api-server:6443
  name: my-cluster
contexts:
- context:
    cluster: my-cluster
    user: sample-user
  name: sample-context
current-context: sample-context
kind: Config
preferences: {}
users:
- name: sample-user
  user:
    token: <SERVICE_ACCOUNT_TOKEN>
```

## 7. 管理多个 ServiceAccount {/* #管理多个-serviceaccount */}

每个 namespace 默认有 `default` ServiceAccount，可通过如下命令列出：

```bash
kubectl get serviceaccounts
```

创建自定义 ServiceAccount：

```bash
kubectl apply -f - <<EOF
apiVersion: v1
kind: ServiceAccount
metadata:
  name: build-robot
EOF
```

查看详情：

```bash
kubectl get serviceaccounts/build-robot -o yaml
```

在 Pod 中指定 ServiceAccount：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: my-pod
spec:
  serviceAccountName: build-robot
  containers:
  - name: my-container
    image: nginx
```

**注意事项**：

- Pod 创建前 ServiceAccount 必须已存在
- 已创建 Pod 不可更改 ServiceAccount

清理 ServiceAccount：

```bash
kubectl delete serviceaccount/build-robot
```

## 8. 总结 {/* #总结 */}

ServiceAccount 是 Kubernetes 集群安全与自动化治理的基石。自 v1.24 起，Token 管理机制全面升级，推荐优先使用短期 Token 与 BoundServiceAccountTokenVolume，结合 RBAC 精细化授权，提升集群安全性和可维护性。

## 9. 参考资料 {/* #参考文献 */}

1. [Configure Service Accounts for Pods - kubernetes.io](https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/)
2. [Managing Service Accounts - kubernetes.io](https://kubernetes.io/docs/reference/access-authn-authz/service-accounts-admin/)
3. [Bound ServiceAccount Token Volume - kubernetes.io](https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/#bound-serviceaccount-token-volume)
