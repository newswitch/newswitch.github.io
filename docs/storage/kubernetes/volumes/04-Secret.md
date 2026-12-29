---
title: "Secret"
sidebar_label: "04. Secret"
sidebar_position: 4
description: "Secret 是 Kubernetes 中用于存储敏感数据的对象，包括密码、token、密钥等，支持以 Volume 或环境变量方式使用，主要类型有 Opaque、Service Account 和 dockerconfigjson。"
tags: [Kubernetes, 存储, 学习路线]
---

# Secret

> Secret 是 Kubernetes 管理敏感信息（如密码、Token、密钥）的核心机制，合理使用可提升集群安全性与敏感数据治理能力。

## 1. Secret 概览 {/* #secret-概览 */}

Secret 用于保存少量敏感信息。它将引用和数据分开，便于分配权限和轮换，但不会因为名字叫 Secret 就自动加密所有副本。下面区分三个读取者：

```mermaid
flowchart LR
    A["Secret"] --> B["kubelet 准备容器"]
    B --> C["整卷挂载：应用打开文件"]
    B --> D["环境变量：容器创建时注入"]
    A --> E["imagePullSecrets：kubelet 协调镜像拉取"]
    E --> F["容器运行时访问仓库"]
```

Secret 可通过以下方式被 Pod 使用：

- 作为 [volume](https://kubernetes.io/docs/concepts/storage/volumes) 挂载为文件
- 作为环境变量暴露给容器
- 作为镜像拉取凭证（imagePullSecret）

### 1.1 内置 Secret {/* #内置-secret */}

#### 1.1.1 ServiceAccount 凭证一定是 Secret 吗 {/* #serviceaccount-自动创建-api-凭证-secret */}

不一定。现代集群通常由 kubelet 请求短期、绑定到 Pod 的令牌并投射到卷。自 v1.24 起默认不再为每个 ServiceAccount 自动生成长期令牌 Secret。看到 ServiceAccount 的 Secret 列表为空，不能据此判断容器没有身份。

## 2. Secret 类型 {/* #secret-类型 */}

Kubernetes 支持多种类型的 Secret：

- **Opaque**：用户定义的任意数据，最常用的类型
- **kubernetes.io/service-account-token**：Service Account 的认证令牌
- **kubernetes.io/dockerconfigjson**：Docker registry 认证信息
- **kubernetes.io/tls**：TLS 证书和私钥
- **kubernetes.io/basic-auth**：基本认证凭据

## 3. Opaque Secret {/* #opaque-secret */}

Opaque 适合没有专用类型的敏感数据。[Secret API](https://kubernetes.io/docs/reference/kubernetes-api/config-and-storage-resources/secret-v1/) 中，`data` 以 Base64 表示字节，`stringData` 是写入时使用的字符串字段。两者出现同名键时后者优先，读取时不会再返回 `stringData`。所以查不到这个字段不能说明写入失败；它也不适合依赖 Server-Side Apply 的字段管理流程。

### 3.1 创建 Opaque Secret {/* #创建-opaque-secret */}

下面只演示虚构值的表示方式，不要把真实凭据写进仓库、命令行参数或工单。比如 `printf %s admin | base64` 得到 `YWRtaW4=`，若误把换行一起编码，即使打印出来看似相同，数据库收到的字节也不同。

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: user-credentials
type: Opaque
data:
  username: YWRtaW4=
  password: bXlwYXNzd29yZDEyMw==
```

另一种方式是让发布工具传入仅当前任务可读的文件。文件必须包含预期的精确字节，不能把路径本身作为值：

```bash
kubectl create secret generic user-credentials \
  --from-file=username=/run/inputs/username \
  --from-file=password=/run/inputs/password
```

#### 3.1.1 同样是 admin，为什么会多出一个字节

[从文件创建 Secret](https://kubernetes.io/docs/tasks/configmap-secret/managing-secret-using-kubectl/)时，等号左侧是键名，右侧是文件路径；文件内的换行也属于数据。用不含任何秘密的固定样本观察，以下是两个独立命令及对应结果：

```bash
printf '%s' admin | wc -c
printf '%s\n' admin | wc -c
```

```text
5
6
```

第二份内容末尾多了一个 LF。如果从 Windows 文本文件读入，末尾也可能是两个字节的 CRLF。排查时先用相同的编辑器、模板和导出步骤处理公开测试样本，检查是否产生额外字符。不要对所有密钥统一做 `trim`：令牌的空白可能有意义，二进制文件更不能按普通文本处理。

#### 3.1.2 为什么只改了 YAML 写法，文件内容就变了

[使用配置文件管理 Secret](https://kubernetes.io/docs/tasks/configmap-secret/managing-secret-using-config-file/)时，YAML 先把文本转换成字符串，然后 API 才处理 `stringData`。下面演示两个互不相同的键，假设每一行都以普通换行结束：

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: text-example
stringData:
  first: |
    admin
  second: |-
    admin
```

`first` 保留一个末尾换行，`second` 去掉末尾换行。它们若分别投射为文件，就能解释上面的 6 和 5。再注意另一类问题：已经编码的文本放进 `stringData`，应用读到的仍是编码文本；把原始字节按接口要求只编码一次放进 `data`，投射出来才是原内容。不要在应用里靠“看起来像 Base64 就解码”猜格式。

### 3.2 使用 Secret {/* #使用-secret */}

Secret 可通过多种方式被 Pod 消费，提升安全性与灵活性。

#### 3.2.1 方式一：挂载为 Volume {/* #方式一挂载为-volume */}

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: secret-volume-pod
spec:
  containers:
  - name: app
    image: nginx:1.20
    volumeMounts:
    - name: secret-volume
      mountPath: /etc/secrets
      readOnly: true
    ports:
    - containerPort: 80
  volumes:
  - name: secret-volume
    secret:
      secretName: user-credentials
      defaultMode: 0400  # 只读权限
```

挂载后，Secret 的每个键会成为一个文件：

- `/etc/secrets/username` 包含 `admin`
- `/etc/secrets/password` 包含 `mypassword123`

#### 3.2.2 方式二：作为环境变量 {/* #方式二作为环境变量 */}

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web-app
spec:
  replicas: 2
  selector:
    matchLabels:
      app: web-app
  template:
    metadata:
      labels:
        app: web-app
    spec:
      containers:
      - name: web-app
        image: nginx:1.20
        ports:
        - containerPort: 80
        env:
        - name: DB_USERNAME
          valueFrom:
            secretKeyRef:
              name: user-credentials
              key: username
        - name: DB_PASSWORD
          valueFrom:
            secretKeyRef:
              name: user-credentials
              key: password
```

此时应用可以从环境读取值。确认是否生效应看连接建立结果，不要把环境变量或含凭据的连接串打到日志。

### 3.3 以环境变量方式使用 Secret（通用示例） {/* #以环境变量方式使用-secret通用示例 */}

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: secret-env-pod
spec:
  containers:
  - name: mycontainer
    image: redis
    env:
      - name: SECRET_USERNAME
        valueFrom:
          secretKeyRef:
            name: user-credentials
            key: username
      - name: SECRET_PASSWORD
        valueFrom:
          secretKeyRef:
            name: user-credentials
            key: password
  restartPolicy: Never
```

## 4. Docker Registry Secret {/* #docker-registry-secret */}

当需要从私有 Docker Registry 拉取镜像时，需要创建认证 Secret。

### 4.1 使用命令创建 {/* #使用命令创建 */}

使用只含目标仓库最小拉取权限的专用配置文件，核对其确实包含集群可用的认证信息。只引用本机凭据助手的配置不一定能移植。详见[从私有仓库拉取镜像](https://kubernetes.io/docs/tasks/configure-pod-container/pull-image-private-registry/)。

```bash
kubectl create secret generic registry-secret \
  --type=kubernetes.io/dockerconfigjson \
  --from-file=.dockerconfigjson=/run/inputs/registry.json
```

### 4.2 使用 YAML 创建 {/* #使用-yaml-创建 */}

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: registry-secret
type: kubernetes.io/dockerconfigjson
data:
  .dockerconfigjson: <base64-encoded-docker-config>
```

这里的占位符表示编码后的专用配置内容，不应在终端展示。即使 Secret 的格式校验通过，也不能证明仓库授权和有效期符合要求。

### 4.3 在 Pod 中使用 {/* #在-pod-中使用 */}

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: private-app
spec:
  containers:
  - name: app
    image: your-registry.com/your-app:latest
    ports:
    - containerPort: 8080
  imagePullSecrets:
  - name: registry-secret
```

## 5. Service Account 与 Secret {/* #service-account-与-secret */}

`kubernetes.io/service-account-token` 是兼容长期凭据的特殊类型，不应把它当作 Pod 访问 API 的默认前置条件。工作负载应优先使用[投射令牌及其轮换机制](../../../cloud-native/kubernetes/security/identity/02-ServiceAccount.md)。拉取镜像的凭据则交给节点使用，单独配置 `imagePullSecrets` 不会把仓库密码传给业务进程。

## 6. Secret 生命周期与安全 {/* #secret-生命周期与安全 */}

对内置 Secret 卷，kubelet 为需要它的 Pod 取得内容，Linux 节点通常通过 tmpfs 提供文件。Pod 移除后，节点会清理相应卷。这个范围不包括应用自行复制的文件、日志、转储、进程环境和备份，也不表示 API 中的 Secret 被一起删除。

### 6.1 数据库长连接没断，能证明密码轮换成功吗

旧连接已经完成过认证，数据库未必会在每次查询时重新验证密码。轮换后最先失败的可能是新启动的副本，随后才是需要补建连接的旧副本。

| 交付方式 | 改动同名 Secret 后 | 怎么验证 |
|---|---|---|
| `secretKeyRef` 环境变量 | 旧进程保留原值 | 观察新 Pod 创建的新连接 |
| 挂载整个 Secret 卷 | 文件最终更新，应用缓存不自动失效 | 验证重新打开、重新加载并新建连接的结果 |
| `subPath` 单文件 | 不会自动跟随替换 | 改成专用目录整卷挂载或按受控发布换 Pod |
| `imagePullSecrets` | 已运行的进程不需要重新拉镜像 | 看真正访问仓库的拉取结果，缓存命中不能验证新凭据 |

若后端允许短时间并存两组身份，先建立并授权新身份，再分发、验证每组副本的新连接，限时排空旧连接，最后撤销旧身份。只支持单密码时，要安排协调切换窗口和失败恢复策略。若怀疑泄露，按安全事件流程优先控制暴露，不机械延长并存窗口。

### 6.2 一个目录里的两个文件，为什么可能属于不同版本

订单服务把地址、超时放进 ConfigMap，把必须成对变化的账号和密码放进 Secret 的同一个 `credentials.json` 键。下面是 Pod 的 `spec` 片段，不包含真实凭据。两个来源都与 Pod 在同一个命名空间，镜像名仅作示例。

```yaml
spec:
  containers:
    - name: orders
      image: registry.example.com/orders:1.0
      volumeMounts:
        - name: database
          mountPath: /run/orders/db
          readOnly: true
  volumes:
    - name: database
      projected:
        defaultMode: 0440
        sources:
          - configMap:
              name: orders-db-config
              items:
                - key: endpoint
                  path: endpoint
          - secret:
              name: orders-db
              items:
                - key: credentials.json
                  path: credentials.json
```

[投射卷示例](https://kubernetes.io/docs/tasks/configure-pod-container/configure-projected-volume-storage/)里的 `sources` 决定从哪里取，`items` 决定哪些键以什么相对路径出现。文件名不要冲突。`defaultMode` 放在 `projected` 层，示例允许属主和属组读；非 root 进程还要核对实际文件属组、进程组及 `fsGroup`，不能仅凭 `readOnly` 判断它一定能读。必需键缺失与文件存在但权限不足是两类故障。

Linux 上，原生投射卷可以这样理解（省略其他条目，目录名为示意）：

```text
/run/orders/db/
  endpoint          -> ..data/endpoint
  credentials.json  -> ..data/credentials.json
  ..data            -> ..generation-42
  ..generation-42/     本轮准备好的文件
```

kubelet 的 [AtomicWriter](https://github.com/kubernetes/kubernetes/blob/master/pkg/volume/util/atomic_writer.go) 先准备新目录，再替换 `..data` 链接。对已有同名文件，重新按路径打开会指向新内容；内核已经打开的文件描述符仍引用原来的文件。**原子替换一次目录入口，不等于应用连续打开两次文件是一笔事务。**

1. 应用在切换前打开 `endpoint`，读到数据库 A。
2. kubelet 发布新一代目录。应用随后打开凭据，拿到数据库 B 的身份。
3. 两次读取都成功，组合却可能无效。即使两次都在切换后打开，两个 API 对象也可能先后到达 kubelet。

把关联字段放在同一个版本化文档，重新打开一次，整份解析、校验，再替换内存对象。如果地址也必须一起变，就把地址并入该文档，或给两份内容加相同的非敏感发布号，发现不匹配时暂缓切换并告警。单看目录变了仍不够。

### 6.3 排查时只观察必要的元数据

```bash
kubectl -n demo get pod orders-0 -o jsonpath='{.metadata.uid}{"\n"}{.spec.volumes[*].projected.sources[*].secret.name}{"\n"}'
kubectl -n demo get events --field-selector involvedObject.name=orders-0 --sort-by=.metadata.creationTimestamp
```

上例假设实例名是 `orders-0`。若同名 Pod 重建过，按 UID 和时间区分事件。挂载失败先核对命名空间、对象名与必需键；挂载成功后看应用上报的非敏感加载代次、最近成功时间和新连接结果。不要为看时间戳而把整个 Secret、进程环境或配置文件输出到日志。

监听目录、重新打开与失败保留逻辑见 [ConfigMap 热更新](./05-ConfigMap热更新.md)。外部 CSI 卷由驱动和提供者实现，不要把这里的内部链接布局当成它们的接口；见 [外部凭据 CSI 挂载](./12-外部凭据CSI挂载与Secret同步.md) 和 [连接池切换与验证](../../../automation/secrets-policy/sops-external-secrets/09-Kubernetes工作负载轮换与一致性.md)。

## 7. 限制与约束 {/* #限制与约束 */}

- Secret 属于命名空间级资源，仅同 namespace Pod 可引用
- 单个 Secret 的数据大小限制为 1 MiB
- 可以先提交 Pod，但必需的 Secret 或键未就绪时，依赖它的容器不能正常启动
- 通过 `envFrom` 注入环境变量时，非法变量名的 key 会被跳过

## 8. 使用案例 {/* #使用案例 */}

### 8.1 包含 SSH 密钥的 Pod {/* #包含-ssh-密钥的-pod */}

```bash
kubectl create secret generic ssh-key-secret \
  --from-file=ssh-privatekey=/path/to/.ssh/id_rsa \
  --from-file=ssh-publickey=/path/to/.ssh/id_rsa.pub
```

Pod 挂载 SSH 密钥：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: secret-test-pod
spec:
  volumes:
  - name: secret-volume
    secret:
      secretName: ssh-key-secret
  containers:
  - name: ssh-test-container
    image: mySshImage
    volumeMounts:
    - name: secret-volume
      readOnly: true
      mountPath: "/etc/secret-volume"
```

### 8.2 多环境数据库凭据 {/* #多环境数据库凭据 */}

分别在各自环境中通过受控的凭据分发渠道准备 `prod-db-secret` 和 `test-db-secret`。下面的 List 只对比引用字段，实际部署时分别放入隔离的命名空间并限制谁能创建工作负载。

创建使用不同 Secret 的 Pod：

```yaml
apiVersion: v1
kind: List
items:
- kind: Pod
  apiVersion: v1
  metadata:
    name: prod-db-client-pod
    labels:
      name: prod-db-client
  spec:
    volumes:
    - name: secret-volume
      secret:
        secretName: prod-db-secret
    containers:
    - name: db-client-container
      image: myClientImage
      volumeMounts:
      - name: secret-volume
        readOnly: true
        mountPath: "/etc/secret-volume"
- kind: Pod
  apiVersion: v1
  metadata:
    name: test-db-client-pod
    labels:
      name: test-db-client
  spec:
    volumes:
    - name: secret-volume
      secret:
        secretName: test-db-secret
    containers:
    - name: db-client-container
      image: myClientImage
      volumeMounts:
      - name: secret-volume
        readOnly: true
        mountPath: "/etc/secret-volume"
```

### 8.3 Secret 卷中以点号开头的文件 {/* #secret-卷中以点号开头的文件 */}

为了将数据"隐藏"起来（即文件名以点号开头的文件），让该键以一个点开始：

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: dotfile-secret
data:
  .secret-file: dmFsdWUtMg0KDQo=
---
apiVersion: v1
kind: Pod
metadata:
  name: secret-dotfiles-pod
spec:
  volumes:
  - name: secret-volume
    secret:
      secretName: dotfile-secret
  containers:
  - name: dotfile-test-container
    image: busybox
    command:
    - ls
    - "-la"
    - "/etc/secret-volume"
    volumeMounts:
    - name: secret-volume
      readOnly: true
      mountPath: "/etc/secret-volume"
```

**注意**：以点号开头的文件在 `ls -l` 的输出中被隐藏起来了；必须使用 `ls -la` 才能查看它们。

## 9. 最佳实践 {/* #最佳实践 */}

- 使用 RBAC 限制 Secret 访问
- 启用 etcd 静态加密
- 定期轮换 Secret 凭据
- 避免日志输出 Secret 内容
- 高敏感信息建议用专用密钥管理系统
- 监控 Secret 访问与变更

## 10. 监控和故障排查 {/* #监控和故障排查 */}

### 10.1 Secret 存在，为什么容器仍无法启动

假设应用卷通过 `items` 指定了 username 和 password。新 Secret 只写了 password，就算程序不用 username，必需的投射键缺失仍可导致挂载失败。先看事件和引用，不要输出整份对象：

```bash
kubectl -n demo get events --field-selector involvedObject.name=api-0
kubectl -n demo get pod api-0 -o jsonpath='{range .spec.volumes[*]}{.name}{" => "}{.secret.secretName}{" "}{.secret.items[*].key}{"\n"}{end}'
kubectl -n demo get secret user-credentials -o custom-columns='TYPE:.type,VERSION:.metadata.resourceVersion,IMMUTABLE:.immutable'
```

第二条针对普通 Secret 卷；投射卷要看 `projected.sources`，环境变量要看 `secretKeyRef`。第三条只限制显示内容，客户端仍需读取 Secret 的权限，不能为了排障给整个团队开通读取权限。

- `FailedMount`：核对事件里的卷名、命名空间、对象名及 [items 必需键](https://kubernetes.io/docs/tasks/inject-data-application/distribute-credentials-secure/)。
- `CreateContainerConfigError`：若提示找不到键，查容器对应的环境变量引用。除非应用允许无凭据运行，否则不要用 optional 掩盖配置错误。
- 容器已运行但认证失败：对照第 6.1 节，区分文件、进程缓存、连接池和后端身份。按[官方安全建议](https://kubernetes.io/docs/concepts/security/secrets-good-practices/)限制读取、列表查询与工作负载创建权限。

## 11. 总结 {/* #总结 */}

Secret 是 Kubernetes 管理敏感信息的基础能力。通过合理的创建、挂载和权限控制，可有效提升集群安全性。结合 RBAC、etcd 加密与密钥管理系统，构建安全合规的敏感数据治理体系。
