---
title: "kubeconfig 与跨集群访问：一次 kubectl 命令到底用了谁"
sidebar_label: "04. kubeconfig 与跨集群访问"
sidebar_position: 4
description: "从配置选择、跨文件合并和相对路径追到实际请求身份，解释同一条命令为什么在本地成功、流水线失败。"
tags: [Kubernetes, kubectl, kubeconfig, 身份认证]
---

# kubeconfig 与跨集群访问：一次 kubectl 命令到底用了谁

开发机和 CI 都执行 `kubectl -n shop get deployment atlas-chat`。开发机正常，CI 报 403。两边的 `current-context` 都叫 `release`，是不是可以排除配置问题？

不能。上下文是本地索引。同名上下文可以引用不同集群，同名用户项也能装着不同凭据。按顺序回答四个问题：**读了哪些文件、选中了哪几个条目、发给哪个端点、服务端认出来的是谁？**

## 1. kubeconfig 文件组成 {/* #kubeconfig-文件组成 */}

### 1.1 文件结构示例 {/* #文件结构示例 */}

以下只用保留域名、示例文件名和标识，不含真实凭据。证书与密钥必须由受信流程交付，不能直接拿这份示意配置连接集群。

```yaml
apiVersion: v1
kind: Config
current-context: release
clusters:
  - name: east
    cluster:
      server: https://api.east.example:6443
      certificate-authority: pki/server-ca.crt
users:
  - name: east-reader
    user:
      client-certificate: pki/reader.crt
      client-key: pki/reader.key
contexts:
  - name: release
    context:
      cluster: east
      user: east-reader
      namespace: shop
```

```mermaid
flowchart TD
    A["选择配置文件"] --> B["选择上下文 release"]
    B --> C["cluster: east"]
    B --> D["user: east-reader"]
    B --> E["默认命名空间 shop"]
    C --> F["端点与服务端信任链"]
    D --> G["客户端证书、令牌或凭据插件"]
    F --> H["API Server 认证请求"]
    G --> H
    H --> I["主体和组"]
    E --> J["请求的资源范围"]
    I --> K["鉴权"]
    J --> K
```

### 1.2 核心组件详解 {/* #核心组件详解 */}

#### 1.2.1 Cluster 配置 {/* #cluster-配置 */}

`server` 决定目的地址；`certificate-authority` 用于客户端验证服务端。默认按地址中的主机名或 IP 校验证书，设置 `tls-server-name` 时还要核对实际校验名。把域名换成能连通的 IP，可能从连接超时变为证书名称不匹配。此时请求尚未走到 RBAC。

[配置字段定义](https://kubernetes.io/docs/reference/config-api/kubeconfig.v1/)中，`certificate-authority-data` 优先于对应文件路径。若实际使用内嵌 CA，替换磁盘上的 CA 文件不会改变那一份信任材料。不要用关闭校验来掩盖证书链或名称错误。

#### 1.2.2 User 配置 {/* #user-配置 */}

本地 `users[].name` 是供上下文引用的名字。它不会作为用户名直接写入 Kubernetes 的授权规则。

| 凭据来源 | 客户端怎么使用 | 换了文件为什么还像旧身份 |
| --- | --- | --- |
| 客户端证书和私钥 | 用证书及私钥参与 TLS 客户端认证 | 内嵌的 `client-certificate-data` 和 `client-key-data` 优先于对应路径，运行中连接也可能尚未重建 |
| `tokenFile` | 从受控文件读取 Bearer Token | 配置也有 `token` 时，按该字段约定以周期重读的最后一次成功结果优先；查看文件变更不等于进程已刷新 |
| `exec` | 本机插件返回临时令牌或证书 | 插件可能读到不同账号，会话和进程缓存也有自己的有效期 |

先检查配置引用和实际身份，不输出任何密钥、完整配置或插件环境。不同来源不是“第一种失败就依次试完其余”的授权清单。一个用户项尽量只声明需要的方式。

#### 1.2.3 Context 配置 {/* #context-配置 */}

`release` 把集群和用户关联起来，并给有命名空间的资源提供缺省范围。显式 `-n test` 改变请求目标，**不会**把 shop 中的授权搬过去。查询 Node 这种集群级资源时，命名空间不能把它变成局部请求。

#### 1.2.4 Current Context {/* #current-context */}

`current-context` 只在没显式指定上下文时作为默认选择。`--context` 只作用于当前调用，`config use-context` 则修改配置。共享运行目录里的两个构建任务若交替切换默认值，后续命令可能在不同集群执行。

## 2. kubeconfig 管理操作 {/* #kubeconfig-管理操作 */}

### 2.1 查看配置 {/* #查看配置 */}

先确认文件来自可信渠道。kubeconfig 可以指定可执行程序或引用本机文件，不要拿陌生配置直接尝试登录。以下只展示定位所需的字段；对外分享前再隐去内部端点和身份标识。

```bash
kubectl config current-context
kubectl config get-contexts
kubectl config view --minify -o jsonpath='{.contexts[0].context.cluster}{"\t"}{.contexts[0].context.user}{"\t"}{.contexts[0].context.namespace}{"\n"}'
kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}{"\n"}'
```

最后两条的示例输出：

```text
east    east-reader    shop
https://api.east.example:6443
```

`--minify` 是对所选上下文做裁剪，不是脱敏参数。这里没有请求 API，也没证明证书有效。排查时应复用故障命令的配置、上下文和运行环境；若故障命令覆盖了命名空间、用户或端点，还要单独记录覆盖值。不要把 `config view --raw` 的结果放进流水线日志。

### 2.2 在独立文件里组织条目

下面是**写本地文件**的语法示意。假设在配置目录运行，文件名尚未使用；不在现有生产配置上演示。先由可信渠道提供 CA、客户端证书和受保护的私钥，再分别命名三个条目。

```bash
kubectl --kubeconfig=./example.yaml config set-cluster east --server=https://api.east.example:6443 --certificate-authority=./pki/server-ca.crt
kubectl --kubeconfig=./example.yaml config set-credentials east-reader --client-certificate=./pki/reader.crt --client-key=./pki/reader.key
kubectl --kubeconfig=./example.yaml config set-context release --cluster=east --user=east-reader --namespace=shop
kubectl --kubeconfig=./example.yaml config use-context release
```

[set-credentials 的行为](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_config/kubectl_config_set-credentials/)是把指定字段合入已有用户项，不能假设未提到的旧设置全部消失。切换认证方式时，用新名字创建独立条目，核对引用后再切换。上面四步既不向集群注册用户，也不会创建 RoleBinding。

## 3. 配置文件加载机制 {/* #配置文件加载机制 */}

### 3.1 合并规则 {/* #合并规则 */}

按[加载与合并规则](https://kubernetes.io/docs/concepts/configuration/organize-cluster-access-kubeconfig/)，先决定文件集合，再查找条目：

1. 设置 `--kubeconfig` 时只读该文件，不和其他文件合并。
2. 否则，非空的 `KUBECONFIG` 可列出多份文件。Linux/macOS 用冒号，Windows 用分号。
3. 两者都没有指定时使用用户主目录的 `.kube/config`。指定了文件列表，不会自动再补上默认文件。

假设 a、b 都能独立使用，两个上下文都选 east，但用户项撞名：

| 文件 | 上下文 | 用户项 | 该用户项中唯一的凭据来源 | 服务端识别的身份（假设） |
| --- | --- | --- | --- | --- |
| a.yaml | release | east-reader | 客户端证书 | devuser |
| b.yaml | release | east-reader | exec 插件 | ci-bot |

`current-context` 这样的值和映射中同名的键都是先出现的优先。**取到 a 中的 east-reader 后，不再用 b 的 exec 字段补齐它**。上下文、集群和用户又是各自独立的映射：只把 b 的上下文改名，仍可能引用到 a 的用户项。

```bash
# POSIX Shell，只显示选中插件的 API 版本。假设 b 用 v1。
KUBECONFIG=a.yaml:b.yaml kubectl config view --minify -o jsonpath='{.users[0].user.exec.apiVersion}{"\n"}'
KUBECONFIG=b.yaml:a.yaml kubectl config view --minify -o jsonpath='{.users[0].user.exec.apiVersion}{"\n"}'
```

在本例中第一行为空，第二行是 `client.authentication.k8s.io/v1`。空值仅表示没有这个字段，不能凭空值断言用了哪张证书。生产场景不靠交换顺序“修好”，应消除重名并固定每个任务允许读取的配置。

### 3.2 为什么拷走同一个文件也可能失败

配置文件里的相对路径以**声明它的文件所在目录**为基准，命令行传入的相对文件路径则以执行目录为基准。比如 `/config/east/a.yaml` 中的 `pki/reader.crt` 指向 `/config/east/pki/reader.crt`。只挂载 a.yaml 到 `/run/ci/config` 后会找 `/run/ci/pki/reader.crt`，这和改命名空间无关。

[多集群配置](https://kubernetes.io/docs/tasks/access-application-cluster/configure-access-multiple-clusters/)还要检查用户、集群、上下文三类名字是否同时区分环境。把所有配置展平并复制进构建镜像会扩大密钥暴露范围。更合适的是按任务挂载最少的文件，或使用短时凭据插件。

## 4. 把本地结果和服务端结果对齐

在获准只读验证的环境中，每一步都指定同一份文件和上下文。以下按 b.yaml 推演：

```bash
kubectl --kubeconfig=./b.yaml --context=release auth whoami
kubectl --kubeconfig=./b.yaml --context=release -n shop auth can-i get deployments.apps/atlas-chat
kubectl --kubeconfig=./b.yaml --context=release -n shop get deployment atlas-chat
```

若开发机为 `devuser / yes`，CI 为 `ci-bot / no`，已解释为什么“命令相同、权限不同”。此时应该确认 CI 本来就应使用谁，再评估最小授权；不能把开发者私钥复制进去。若两边都是同一用户名，继续比较组、集群和操作对象。若插件在第一步就提示需要交互，尚未拿到这次请求的身份，不要先调整 RBAC。

接下来按现象读：[插件在 CI 里怎么取得凭据](../../security/cluster/10-kubeconfig和token认证.md)、[证书上的谁会被授权](../../security/cluster/09-Kubeconfig用户认证授权.md)、[whoami 和 can-i 的证明范围](../../commands/06-kubectl权限指标等待与原始API.md)、[401 与 403 分层定位](../cluster/08-Kubernetes常见故障分层定位与只读取证.md)。
