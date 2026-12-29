---
title: "Init 容器"
sidebar_label: "03. Init 容器"
sidebar_position: 3
description: "Init 容器是一种专用的容器，在应用程序容器启动之前运行，用来包含一些应用镜像中不存在的实用工具或安装脚本。本文详细介绍 Init 容器的概念、用法和最佳实践。"
tags: [Kubernetes, Pod, 学习路线]
---

# Init 容器

> Init 容器是 Kubernetes Pod 生命周期管理中的关键机制，专为初始化任务和依赖准备而设计，提升了应用部署的灵活性和可维护性。

## 1. 什么是 Init 容器 {/* #什么是-init-容器 */}

Init 容器（Init Container）是运行在 Pod 中的特殊容器，在应用容器启动之前依次执行，用于完成初始化任务。每个 Pod 可以包含多个 Init 容器，这些容器会按照定义顺序依次运行。

本篇的“普通 Init”指执行完就退出的初始化容器。放在 `initContainers` 中但声明容器级 `restartPolicy: Always` 的是[原生 Sidecar](./05-Sidecar容器.md)，不能用“等它正常退出”来理解。

### 1.1 Init 容器的核心特性 {/* #init-容器的核心特性 */}

| 特性         | Init 容器                   | 应用容器                   |
|--------------|----------------------------|----------------------------|
| 运行方式     | 顺序执行，运行至完成        | 并行运行，持续运行         |
| 失败后 | 按策略重试该 Init 或使 Pod 失败 | 按相应重启策略处理 |
| 就绪探针     | 不支持 readinessProbe      | 支持各种探针               |
| 生命周期     | 一次性执行                 | 长期运行                   |

- **顺序执行**：多个 Init 容器按照定义顺序一个接一个地运行
- **必须成功**：每个 Init 容器都必须成功完成，下一个容器才能启动
- **阻塞启动**：所有 Init 容器成功完成后，应用容器才开始启动
- **独立镜像**：Init 容器可以使用与应用容器不同的镜像

### 1.2 与普通容器的区别 {/* #与普通容器的区别 */}

Init 容器支持应用容器的大部分特性，但在生命周期、重启策略等方面有显著差异。

## 2. Init 容器的使用场景 {/* #init-容器的使用场景 */}

Init 容器适用于多种初始化和依赖准备场景。常见用例如下：

- **依赖服务检查**：等待数据库、缓存等依赖服务就绪
- **数据预处理**：下载配置文件、克隆 Git 仓库、生成动态配置
- **权限和安全设置**：修改文件权限、创建用户、设置证书
- **资源准备**：初始化数据库 schema、创建目录结构、安装依赖包

下图展示了 Init 容器在 Pod 启动流程中的作用：

```mermaid
flowchart TD
    A["Pod 已调度，准备卷和网络"] --> B["普通 Init 1"]
    B -->|"成功"| C["普通 Init 2"]
    C -->|"成功"| D["允许启动应用容器"]
    C -->|"失败且允许重试"| C
    C -->|"失败且不再重试"| F["Pod 失败"]
```

## 3. 使用示例 {/* #使用示例 */}

### 3.1 基础示例 {/* #基础示例 */}

以下 YAML 展示了一个包含两个 Init 容器的 Pod 配置：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: myapp-pod
  labels:
    app: myapp
spec:
  containers:
  - name: myapp-container
    image: busybox:1.35
    command: ['sh', '-c', 'echo The app is running! && sleep 3600']
  initContainers:
  - name: init-myservice
    image: busybox:1.35
    command: ['sh', '-c', 'until nslookup myservice.default.svc.cluster.local; do echo waiting for myservice; sleep 2; done;']
  - name: init-mydb
    image: busybox:1.35
    command: ['sh', '-c', 'until nslookup mydb.default.svc.cluster.local; do echo waiting for mydb; sleep 2; done;']
```

### 3.2 配套服务定义 {/* #配套服务定义 */}

下例仅为两个依赖创建 Service 名称，假设使用 default 命名空间和 cluster.local 集群域。没有选择器也没有配置后端，DNS 仍可能解析出 VIP。`nslookup` 成功不证明端口、数据库身份、表结构或写权限满足要求。

```yaml
apiVersion: v1
kind: Service
metadata:
  name: myservice
spec:
  ports:
  - protocol: TCP
    port: 80
    targetPort: 9376
---
apiVersion: v1
kind: Service
metadata:
  name: mydb
spec:
  ports:
  - protocol: TCP
    port: 80
    targetPort: 9377
```

### 3.3 实际应用示例 {/* #实际应用示例 */}

下例是单个 Pod 展示依赖顺序的片段，假设已创建名为 app-db 的 Secret，镜像是示意。不要让多个副本在启动时无锁并发修改同一个数据库；通常单独用受控的迁移 Job，并检查新旧应用兼容性。

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: web-app-pod
spec:
  initContainers:
  # 1. 等待数据库就绪
  - name: wait-for-db
    image: postgres:13
    command: ['sh', '-c']
    args:
    - |
      until pg_isready -h postgres-service -p 5432 -U myuser; do
        echo "Waiting for postgres..."
        sleep 2
      done
  # 2. 运行数据库迁移
  - name: db-migration
    image: myapp:latest
    command: ['python', 'manage.py', 'migrate']
    env:
    - name: DATABASE_URL
      valueFrom:
        secretKeyRef:
          name: app-db
          key: url
  containers:
  - name: web-app
    image: myapp:latest
    ports:
    - containerPort: 8000
```

## 4. 运行时行为 {/* #运行时行为 */}

Init 容器的执行顺序和失败处理如下：

1. Pod 被调度到节点
2. 网络和存储卷初始化
3. Init 容器按顺序依次执行
4. 所有 Init 容器成功后，应用容器启动

### 4.1 初始化重试与整个 Pod 重建怎么区分

以下讨论没有单独容器重启规则的普通 Init。Pod 的策略为 Always 或 OnFailure 时，初始化容器非零退出通常由 kubelet 在同一个 Pod 中重试；Never 时该 Pod 失败。后者若属于 Job，控制器可能另建 Pod，需要比较 UID。

```bash
kubectl get pod web-app-pod -o json |
  jq '{uid:.metadata.uid,phase:.status.phase,init:[.status.initContainerStatuses[]? |
    {name,restartCount,state,lastState}]}'
kubectl logs web-app-pod -c db-migration --previous --tail=40
```

设相邻两次采样中，UID 都是 U1，wait-for-db 已以 0 退出，db-migration 的 restartCount 从 1 到 2。这是第二个容器发生重试，不是第一个又去探测数据库。若一直卡在等待脚本里，进程没有退出，restartCount 反而可能始终为 0。

**问题：** 能否假定第一个步骤对一批数据只执行一次？

**答案：** 不能。新 Pod、沙箱重建等都可能重新走初始化。先用业务版本判断是否已经提交，再决定重试；同一 Pod 中重试还可能看见 emptyDir 里上次留下的半成品。修改已完成 Init 的镜像字段也不是可靠的重跑手段。

## 5. 资源管理 {/* #资源管理 */}

以下简式按 CPU、内存分别计算，假设只有普通 Init，没有 Pod 级资源声明和额外开销。未填写的限制不等于 0。

- **有效初始请求**：所有 Init 容器中某资源的最大值
- **Pod 有效请求**：max(有效初始请求，所有应用容器请求之和)

以下 YAML 展示了 Init 容器的资源配置：

```yaml
spec:
  initContainers:
  - name: init-container
    image: busybox
    resources:
      requests:
        memory: "64Mi"
        cpu: "250m"
      limits:
        memory: "128Mi"
        cpu: "500m"
```

### 5.1 存储卷共享 {/* #存储卷共享 */}

Init 容器可与应用容器共享存储卷，实现数据预处理和传递：

```yaml
spec:
  initContainers:
  - name: init-data
    image: busybox
    command: ['sh', '-c', 'echo "Hello" > /shared-data/message']
    volumeMounts:
    - name: shared-storage
      mountPath: /shared-data
  containers:
  - name: app
    image: nginx
    volumeMounts:
    - name: shared-storage
      mountPath: /usr/share/nginx/html
  volumes:
  - name: shared-storage
    emptyDir: {}
```

### 5.2 多了一个常驻代理，为什么会调度失败

依次声明日志 Sidecar（200m）、解压 Init（1800m），然后启动主容器（1200m）。忽略其他开销，解压时日志代理已在运行，峰值请求为 2000m；长期运行阶段为 1400m。调度必须容纳更高的 **2000m**。一台只剩 1900m 可分配请求量的节点放不下。

若解压完全不依赖代理，换成先解压、再启动代理，两个阶段变成 1800m 与 1400m，峰值才是 1800m。代价是解压期间没有该代理服务。对照[初始化资源计算](https://kubernetes.io/docs/concepts/workloads/pods/init-containers/)时，先画出每一阶段哪些进程同时存在。

## 6. 监控和调试 {/* #监控和调试 */}

在使用 kubectl 工具监控和调试 Init 容器时，可通过以下命令查看 Pod 及其 Init 容器的状态和日志：

```bash
# 查看 Pod 状态
kubectl get pod myapp-pod

# 查看详细信息
kubectl describe pod myapp-pod

# 查看 Init 容器日志
kubectl logs myapp-pod -c init-myservice
kubectl logs myapp-pod -c init-mydb
```

常见状态说明：

`Init:0/2` 和 `Init:1/2` 描述普通初始化进度，不能仅据此区分下一个容器是等待、运行还是拉镜像失败。`PodInitializing` 是等待原因；Running 也不等于 Ready。检查各容器的 state 和 Pod 条件。

## 7. 最佳实践 {/* #最佳实践 */}

Init 容器的设计和实现建议如下：

### 7.1 保持幂等性 {/* #保持幂等性 */}

例如下载模型清单：写同一卷上的临时路径，核对可信发布清单中的版本和摘要，校验通过后再原子重命名。只判断正式文件是否存在，会把半次下载也当成成功。多个写入者还要有互斥或条件提交。

#### 7.1.1 同一个临时卷里，哪份模型才算准备完成

假设普通 Init 写入 `/stage/v7`，业务容器从 `/models/v7` 读取。两个容器目录名不一样并不一定有问题。要看它们是否引用**同一卷的同一相对路径**：

```bash
kubectl get pod inference-0 -n demo -o json | jq '
  [(.spec.initContainers[]?, .spec.containers[]) |
   {name, mounts:[.volumeMounts[]? | {name,mountPath,subPath,readOnly}]}]'
```

```text
容器       卷名      挂载目录     subPath
prepare    weights   /stage      未设
engine     weights   /models     published
```

上面的实际对应关系是 `/models/v7` → 卷内 `published/v7`，不是 `v7`。Init 成功解压到 `/stage/v7` 仍然会让主程序报文件不存在。反过来，同名挂载路径但卷名不同也未必共享数据。先核对映射，再查权限、文件与摘要。

再设准备阶段写到 80% 时被中断。同一 Pod 重试可能看见 `.part`，甚至已经有旧版本的完成标记。将分片写到版本独立的暂存目录，逐项核对清单和摘要，最后发布对应版本的就绪标记。只有标记与数据一起通过验证才复用。使用 [整组原地重启](./06-Pod生命周期.md) 时已成功的 Init 也可能再执行，不能把 `emptyDir` 当作每次启动必定清空的目录。若改为跨 Pod 共享卷，还要处理并发写入和存储端的可见性语义。

### 7.2 设置合理的超时 {/* #设置合理的超时 */}

给每次外部请求设置超时，再为脚本设置总尝试次数。普通 Init 失败后 kubelet 仍可能重试，所以单次脚本的预算不是整个 Pod 的预算。Pod 的 `activeDeadlineSeconds` **覆盖应用运行阶段**，不能拿它只限制长期服务的初始化。若要限制一次性任务的总时长，再看 [Job 的执行期限](../controllers/06-Job.md)。

### 7.3 适当的资源配置 {/* #适当的资源配置 */}

为 Init 容器设置合理的资源限制：

```yaml
initContainers:
- name: data-downloader
  image: alpine/curl
  resources:
    requests:
      memory: "64Mi"
      cpu: "100m"
    limits:
      memory: "128Mi"
      cpu: "200m"
```

### 7.4 使用轻量级镜像 {/* #使用轻量级镜像 */}

选择合适的基础镜像以减少启动时间：

- 使用 `alpine` 替代 `ubuntu`
- 构建专用的 Init 容器镜像
- 利用多阶段构建减小镜像大小

## 8. 版本兼容性 {/* #版本兼容性 */}

现代集群使用 `spec.initContainers`。查兼容性时要分清“能创建普通 Init”和“支持它的附加字段”：

| 目标 | 核对项 |
|---|---|
| 有限初始化 | 普通 Init 按顺序成功退出，不配置启动、存活、就绪探针或生命周期回调 |
| 初始化期间启动并持续运行的代理 | 核对[原生 Sidecar](./05-Sidecar容器.md)支持和容器级 `restartPolicy: Always` |
| 部分退出码才重试 | 核对[容器重启规则](./06-Pod生命周期.md)，不要将其误用为原生 Sidecar 的开关 |

混合版本先验证 API 接受并保留了配置，再核对目标节点支持和实际行为。对照[初始化任务示例](https://kubernetes.io/docs/tasks/configure-pod-container/configure-pod-initialization/)。

## 9. 总结 {/* #总结 */}

Init 容器为 Kubernetes Pod 提供了灵活的初始化机制，适用于依赖检查、数据准备、安全配置等多种场景。通过合理设计 Init 容器及其资源配置，可显著提升应用部署的可靠性和自动化水平。建议在实际项目中充分利用 Init 容器，规范初始化流程，提升集群运维效率。

## 10. 参考资料 {/* #参考文献 */}

- [Init Containers - kubernetes.io](https://kubernetes.io/zh/docs/concepts/workloads/pods/init-containers/)
- [Kubernetes 官方文档 - kubernetes.io](https://kubernetes.io/zh/docs/concepts/workloads/pods/)
