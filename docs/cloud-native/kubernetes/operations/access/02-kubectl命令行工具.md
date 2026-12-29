---
title: "Kubernetes API 访问与 kubectl 实践"
sidebar_label: "02. Kubernetes API 访问与 kubectl 实践"
sidebar_position: 2
description: "详解如何通过 kubectl 命令行工具与 Kubernetes API 交互，涵盖认证机制、请求模式、资源管理与自动化实践，助力高效管理集群资源。"
tags: [Kubernetes, 访问集群, PartII, 学习路线]
---

# Kubernetes API 访问与 kubectl 实践

kubectl 是 Kubernetes 官方命令行工具，极大简化了 API 交互、认证、资源管理与自动化操作。掌握 kubectl 与 API 的工作原理，有助于提升集群运维与开发效率。

## 1. kubectl 与 API Server 交互原理 {/* #kubectl-与-api-server-交互原理 */}

Kubernetes API 是控制面的核心，提供 HTTP REST 接口，支持用户、集群组件及外部系统通信。kubectl 作为官方 CLI，负责处理认证、请求格式化与响应解析。

```mermaid
flowchart LR
    subgraph UserEnv["用户环境"]
        K["kubectl 命令行"]
        C["配置文件（.kube/config）"]
        K -->|"读取"| C
        C -->|"提供凭证和集群信息"| K
        K -->|"HTTPS 请求"| APIServer
    end

    subgraph Cluster["Kubernetes 集群"]
        APIServer["API Server"]
        Auth["认证与授权"]
        ETCD["etcd 存储"]
        APIServer -->|"认证与授权"| Auth
        APIServer -->|"存储与读取"| ETCD
    end
```

![kubectl 到 API Server 交互流程](/images/k8s/access/kubectl/90d8522b1c4d173fce941c1923b4c05d.svg)

## 2. Kubernetes API 基础 {/* #kubernetes-api-基础 */}

Kubernetes API 遵循 RESTful 设计，支持标准 HTTP 动作（GET、POST、PUT、PATCH、DELETE）操作资源。资源按 API 组、版本、类型组织。

```mermaid
flowchart LR
    subgraph HTTP["HTTP 方法（HTTP Methods）"]
        GET["GET：列表 / 读取（List / Read）"]
        POST["POST：创建（Create）"]
        PUT["PUT：替换（Replace）"]
        PATCH["PATCH：部分更新（Partial Update）"]
        DELETE["DELETE：删除（Remove）"]
    end

    subgraph API["Kubernetes API 结构"]
        A["API 根"]
        B1["核心组<br/>/api/v1"]
        B2["命名组<br/>/apis/{group}/{version}"]
        C1["命名空间资源"]
        C2["集群级资源"]
        A --> B1
        A --> B2
        B1 --> C1
        B2 --> C2
        B1 --> C2
        B2 --> C1
    end
```

![Kubernetes API 结构](/images/k8s/access/kubectl/1c99b2cb068f66b9340dd93e3521e8ec.svg)

常见 API 路径模式：

- 集群级资源：`/apis/GROUP/VERSION/RESOURCETYPE`
- 命名空间资源：`/apis/GROUP/VERSION/namespaces/NAMESPACE/RESOURCETYPE`
- 单个资源：`/apis/GROUP/VERSION/namespaces/NAMESPACE/RESOURCETYPE/NAME`

## 3. kubectl 工作机制 {/* #kubectl-工作机制 */}

kubectl 作为 API 客户端，将用户命令转为 HTTP 请求，读取 kubeconfig 配置集群、认证与上下文信息。

```mermaid
sequenceDiagram
    participant 用户 as User
    participant API服务器 as API Server
    participant 控制器 as Controller Manager
    participant CSR资源 as CSR Resource

    用户->>API服务器: 创建 CSR 资源
    API服务器->>CSR资源: 存储 CSR
    用户->>API服务器: 审批 CSR
    API服务器->>CSR资源: 更新 status.conditions
    控制器->>CSR资源: 监听已审批的 CSR
    控制器->>控制器: 签发证书
    控制器->>CSR资源: 存储签名证书到 status.certificate
    用户->>API服务器: 获取 CSR
    API服务器->>用户: 返回签名证书
```

![kubectl 证书签发流程](/images/k8s/access/kubectl/eb4487a0e2cbaae9404782167d217556.svg)

### 3.1 先确认命令发向哪里

```bash
kubectl config current-context
kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}{"\n"}'
kubectl -n demo get deployment atlas-chat --request-timeout=8s -o name
```

前两条读本地配置，[--minify](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_config/kubectl_config_view/) 只保留当前上下文相关信息，示例只取入口，不打印证书和令牌。第三条才请求集群；显式指定的上下文、认证插件、代理和本地发现缓存都可能影响实际路径。`--request-timeout` 限定单次请求，不是整条命令绝对会在八秒内退出的承诺。共享诊断记录前还要脱敏端点和身份。

### 3.2 没收到 429，为什么日志里却写着限速

[Kubernetes 客户端库](https://kubernetes.io/docs/reference/using-api/client-libraries/)帮应用生成请求、处理身份和传输。以 Go 为例，沿 [client-go 的请求实现](https://raw.githubusercontent.com/kubernetes/client-go/v0.36.0/rest/request.go) 查找 `tryThrottle`：普通 REST 请求在传输之前可以先等本地限速器。下面按相对时间还原一次示例，不是各版本逐字日志：

```text
+  0 ms  操作开始
+ 40 ms  准备好目标资源请求，开始等本地令牌
+440 ms  client-side throttling，目标请求此时才发出
+470 ms  对应 API Server 收到请求
+520 ms  服务端完成响应
+580 ms  客户端处理完结果
```

这次有 400 毫秒在进程里等。本地计时可以解释为什么命令用了 580 毫秒，服务端只记录约 50 毫秒；实际跨主机比较前必须对齐时钟。若调用上下文在等令牌时已经结束，该次目标请求甚至不会发出去。**没搜到审计日志本身不能证明没发**，还可能是策略省略或日志未送达。

读 [rest.Config](https://pkg.go.dev/k8s.io/client-go/rest) 时区分三个字段：

- `QPS` 表示补充令牌的速率，`Burst` 是可积攒的突发量。普通 RESTClient 构建路径中二者都为零时，库默认分别为 5、10；不是所有 kubectl 版本和控制器实际采用的数值。
- 自定义 `RateLimiter` 可以替代上述设置。看到配置文件先确认谁构造客户端、哪些请求共享同一限速器；不要把单实例参数当全局配额。
- 假设一个满桶容量 10、每秒补 5 个令牌，25 个单令牌请求同时到达，没有其他竞争，最后一个最早约在 `(25 - 10) / 5 = 3` 秒后取得令牌。请求返回不会归还令牌，这与[服务端释放执行席位](../../architecture/06-APF请求排队与并发隔离.md)不同。

### 3.3 一次查询为什么在审计里出现两次

```text
尝试 1    HTTP 429    Retry-After: 2    Audit-Id: a1
尝试 2    HTTP 200                      Audit-Id: a2
```

若客户端遵守两秒的等待建议并重试，用户看到一次成功，服务端可能已经处理了两次请求。用时间、目标资源、客户端调用上下文和各次响应标识核对，不要把两条记录误算成两次用户操作。反过来，资源发现、分页和多资源查询也会产生额外请求，需要先核对路径和查询参数。对同一条命令，建议同时记录总耗时、实际发出的尝试次数、重试等待和最终返回码。

## 4. kubectl 认证机制 {/* #kubectl-认证机制 */}

一次 kubectl 调用里，**获取凭据发生在客户端，校验凭据发生在服务端**。本地用户项可以直接指向凭据，也可以指定一个返回短期凭据的插件。

```mermaid
flowchart TD
    A["选择配置与上下文"] --> B["目标端点与 CA"]
    A --> C["用户项"]
    C --> D["本机文件或内嵌数据"]
    C --> E["exec 凭据插件"]
    D --> F["证书与私钥 或 Bearer Token"]
    E --> F
    B --> G["验证服务端并发送请求"]
    F --> G
    G --> H["服务端识别用户和组"]
    H --> I["按动作、对象和范围鉴权"]
```

客户端证书通过 TLS 证明私钥持有权，不把私钥发送给服务器。令牌通常随 HTTP 请求头发送，同样需要 TLS 保护。若故障只出现在流水线，先对照[文件选择](./04-kubeconfig与跨集群访问.md)和[插件的交互要求](../../security/cluster/10-kubeconfig和token认证.md)，再看[身份与权限自查](../../commands/06-kubectl权限指标等待与原始API.md)。

## 5. kubectl 基本用法 {/* #kubectl-基本用法 */}

kubectl 命令基本格式如下：

```text
kubectl [command] [TYPE] [NAME] [flags]
```

- `command`：操作类型（如 create、get、describe、delete）
- `TYPE`：资源类型（如 pods、deployments、services）
- `NAME`：资源名称（列表操作可省略）
- `flags`：可选参数

常用 kubectl 命令如下：

| Command      | Description           | Example                                      |
| ------------ | -------------------- | -------------------------------------------- |
| get          | 列出资源              | `kubectl get pods`                           |
| describe     | 查看详细信息          | `kubectl describe pod nginx`                 |
| create       | 创建资源              | `kubectl create deployment nginx --image=nginx` |
| apply        | 文件创建/更新         | `kubectl apply -f manifest.yaml`             |
| delete       | 删除资源              | `kubectl delete pod nginx`                   |
| logs         | 查看容器日志          | `kubectl logs nginx`                         |
| exec         | 容器内执行命令        | `kubectl exec -it nginx -- bash`             |
| port-forward | 端口转发              | `kubectl port-forward pod/nginx 8080:80`     |

## 6. 直接访问 API {/* #直接访问-api */}

kubectl 支持 `kubectl proxy` 启动本地代理，便于 curl 等工具直接访问 API，适合高级场景。

```bash
# 启动本地代理
kubectl proxy --port=8080

# 使用 curl 访问 API
curl http://localhost:8080/api/v1/namespaces/default/pods
```

## 7. 输出格式与 JSONPath {/* #输出格式与-jsonpath */}

kubectl 支持多种输出格式，便于脚本与自动化：

| Format         | Description         | Example                                                        |
| -------------- | ------------------ | -------------------------------------------------------------- |
| json           | JSON 格式           | `kubectl get pods -o json`                                     |
| yaml           | YAML 格式           | `kubectl get pods -o yaml`                                     |
| wide           | 详细信息            | `kubectl get pods -o wide`                                     |
| name           | 仅资源名            | `kubectl get pods -o name`                                     |
| custom-columns | 自定义列            | `kubectl get pods -o custom-columns=NAME:.metadata.name,STATUS:.status.phase` |
| jsonpath       | JSONPath 过滤       | `kubectl get pods -o jsonpath='{.items[0].metadata.name}'`     |
| go-template    | Go 模板格式化       | `kubectl get pods -o go-template='{{range .items}}{{.metadata.name}}{{"\n"}}{{end}}'` |

### 7.1 JSONPath 常用表达式 {/* #jsonpath-常用表达式 */}

| Expression                | Description         |
| ------------------------- | ------------------ |
| `{.items[*]}`             | 所有列表项         |
| `{.metadata.name}`        | 资源名称           |
| `{.status.phase}`         | 资源状态           |
| `{range .items[*]}{end}`  | 遍历所有项         |
| `{.spec.containers[*].image}` | 所有容器镜像   |

## 8. Server-Side Apply 原理 {/* #server-side-apply-原理 */}

Server-Side Apply 支持多管理者协作管理同一对象，追踪字段所有权，避免相互覆盖。

```mermaid
flowchart TB
    subgraph Managers["多管理者"]
        U1["用户1（User 1）"]
        U2["用户2（User 2）"]
        CTRL["控制器"]
    end

    APPLY["执行命令：</br>kubectl apply --server-side"]
    PATCH["生成 PATCH 请求：</br>application/apply-patch+yaml"]
    APISERVER["API 服务器"]

    U1 --> APPLY
    U2 --> APPLY
    CTRL --> APPLY
    APPLY --> PATCH
    PATCH --> APISERVER

    subgraph Actions["API Server 执行动作"]
        RECORD["记录字段所有权"]
        STORE["存储带管理字段的对象"]
    end

    APISERVER --> RECORD
    APISERVER --> STORE

    RECORD --> TRACK["字段管理追踪"]
    STORE --> ETCD["etcd 存储"]
```

![Server-Side Apply 工作原理](/images/k8s/access/kubectl/98f8a4fbb3eec5842ee4706d7bc37e03.svg)

关键点：

- 字段所有权追踪，避免冲突
- `--field-manager` 标识管理者
- `--force-conflicts` 强制覆盖冲突字段

## 9. 其他 API 访问方式 {/* #其他-api-访问方式 */}

除 kubectl 外，还可通过多种方式访问 Kubernetes API。

### 9.1 官方客户端库 {/* #官方客户端库 */}

Kubernetes 提供多语言官方客户端库：

| Language   | Client Library                        |
| ---------- | ------------------------------------- |
| Go         | github.com/kubernetes/client-go       |
| Python     | github.com/kubernetes-client/python   |
| Java       | github.com/kubernetes-client/java     |
| JavaScript | github.com/kubernetes-client/javascript |
| .NET       | github.com/kubernetes-client/csharp   |

### 9.2 API 代理与端口转发 {/* #api-代理与端口转发 */}

- 使用 `kubectl proxy` 启动本地代理
- 直接带认证访问 API Server
- 端口转发访问服务

```bash
kubectl proxy --port=8080
curl http://localhost:8080/api/v1/namespaces/default/pods
```

## 10. kubectl 脚本与自动化最佳实践 {/* #kubectl-脚本与自动化最佳实践 */}

- 明确指定输出格式（json、yaml、name），便于解析
- 明确资源版本（如 `apps/v1/deployments`）
- 不依赖默认 context，必要时显式指定
- 使用 `--dry-run=client/server` 预览变更
- 长时间命令设置超时
- 使用标签与选择器过滤资源
- 配合版本控制管理 YAML 文件，推荐用 apply
- 利用 kubectl 插件扩展功能

```bash
kubectl get deployment.apps/nginx -o json
kubectl apply -f deployment.yaml
kubectl apply -f deployment.yaml --dry-run=server
```

## 11. 总结 {/* #总结 */}

kubectl 极大简化了 Kubernetes API 交互，支持丰富的资源管理、输出格式与自动化能力。深入理解 kubectl 与 API 的工作机制，有助于高效管理和自动化 Kubernetes 集群。

## 12. 参考资料 {/* #参考文献 */}

1. [Kubernetes 官方文档 - kubernetes.io](https://kubernetes.io/zh-cn/docs/)
2. [kubectl 命令参考 - kubernetes.io](https://kubernetes.io/zh-cn/docs/reference/kubectl/)
3. [Kubernetes API 访问 - kubernetes.io](https://kubernetes.io/zh-cn/docs/concepts/overview/kubernetes-api/)
4. [Server-Side Apply 机制 - kubernetes.io](https://kubernetes.io/zh-cn/docs/reference/using-api/server-side-apply/)
5. [Kubernetes 客户端库 - kubernetes.io](https://kubernetes.io/zh-cn/docs/reference/using-api/client-libraries/)
