---
title: "Pod 的生命周期"
sidebar_label: "06. Pod 的生命周期"
sidebar_position: 6
description: "详细介绍 Kubernetes Pod 的生命周期管理，包括 Pod 状态阶段、容器探针配置、重启策略以及生命周期的各种实际应用场景。"
tags: [Kubernetes, Pod, 学习路线]
---

# Pod 的生命周期

容器退出后，Pod 可能仍是 Running。先学会读阶段和条件，再沿[kubelet 同步循环](./13-kubelet同步循环与节点重启.md)看谁发现变化、谁决定重启、谁把结果写回 API。

## 1. Pod 阶段（Phase） {/* #pod-阶段phase */}

Pod 的 `status` 字段包含一个 PodStatus 对象，其中的 `phase` 字段表示 Pod 在生命周期中的当前状态。Pod 的阶段（phase）是对 Pod 在其生命周期中状态的高层次概括，并非容器或 Pod 状态的详细汇总。

### 1.1 阶段类型 {/* #阶段类型 */}

下表总结了 Pod `phase` 字段的所有可能取值及其含义：

| 阶段         | 描述                                                                 |
|--------------|----------------------------------------------------------------------|
| Pending      | Pod 已被 Kubernetes 接受，但一个或多个容器尚未创建完成。包括调度等待时间和镜像拉取时间 |
| Running      | Pod 已绑定到节点，所有容器已创建，至少有一个容器正在运行、启动或重启 |
| Succeeded    | Pod 中所有容器已成功终止，且不会重启                                 |
| Failed       | Pod 中所有容器已终止，至少有一个容器因失败而终止（退出码非零或被系统终止） |
| Unknown      | 无法获取 Pod 状态，通常因与 Pod 所在节点通信失败导致                 |

### 1.2 重启的是容器，还是整个任务

下图只画普通 Pod 的常见路径。一个 Pod 的身份由 UID 确定。容器崩溃后仍允许重启时，Pod 可能一直处在 Running；进入 Failed 或 Succeeded 终态后，控制器如需接替会创建**另一个 UID**。

```mermaid
flowchart LR
    P["Pending"] -->|创建业务容器| R["Running"]
    P -->|初始化失败且不再重试| F["Failed"]
    R -->|仍可重启容器| R
    R -->|正常完成且不再重启| S["Succeeded"]
    R -->|最终失败且不再重启| F
```

`CrashLoopBackOff` 是某个容器等待重启时的原因，`Terminating` 常由删除时间戳推导。两者都不是新的 phase。

## 2. Pod 状态（Status） {/* #pod-状态status */}

Pod 具有 PodStatus 对象，包含 PodCondition 数组。每个 PodCondition 包含：

- **`type`**：条件类型，可能值包括：
  - `PodScheduled`：Pod 是否已被调度
  - `Ready`：Pod 是否准备好接收流量
  - `Initialized`：普通 Init 是否成功结束、原生 Sidecar 是否已按顺序启动
  - `ContainersReady`：Pod 中所有容器是否就绪
- **`status`**：条件状态，值为 `True`、`False` 或 `Unknown`

## 3. 容器探针（Probes） {/* #容器探针probes */}

探针（Probe）是 kubelet 对容器执行的定期健康检查。kubelet 通过调用容器实现的处理程序来执行诊断。

### 3.1 探针类型 {/* #探针类型 */}

下表按检测手段分类。何时触发、怎样累计失败以及 gRPC 版本限制见[探针详解](./09-存活与就绪探针.md)。

| 探针类型        | 描述           | 成功条件           |
|-----------------|----------------|--------------------|
| ExecAction      | 执行指定命令    | 命令退出码为 0     |
| TCPSocketAction | TCP 端口检查    | 端口可连接         |
| HTTPGetAction   | HTTP GET 请求   | 响应状态码 200-399 |
| GRPCAction | 标准 gRPC 健康检查 | 服务返回 SERVING |

每次探测返回以下结果之一：

- **Success（成功）**：容器通过诊断
- **Failure（失败）**：容器未通过诊断
- **Unknown（未知）**：诊断失败，不采取行动

### 3.2 探针种类 {/* #探针种类 */}

#### 3.2.1 存活探针（Liveness Probe） {/* #存活探针liveness-probe */}

- 检测容器是否正在运行
- 连续失败达到阈值后，kubelet 停止该容器，按重启策略处理
- 未配置时默认为 `Success`

#### 3.2.2 就绪探针（Readiness Probe） {/* #就绪探针readiness-probe */}

- 检测容器是否准备好接收流量
- 达到失败阈值后更新就绪状态；普通 Service 的 EndpointSlice 可以保留地址但标记未就绪
- 未配置时默认为 `Success`

#### 3.2.3 启动探针（Startup Probe） {/* #启动探针startup-probe */}

适用于慢启动容器：

- 检测容器是否已启动
- 启动探针成功前，其他探针被禁用
- 适用于启动时间较长的应用

### 3.3 探针使用指南 {/* #探针使用指南 */}

- **存活探针**：适用于进程无法自愈或需自动重启的场景
- **就绪探针**：用于控制流量路由，适合需预热或加载数据的应用
- **启动探针**：为慢启动容器提供更长启动窗口

### 3.4 探针配置示例 {/* #探针配置示例 */}

以下是探针配置示意，假设示例应用已实现 `/`、`/health` 与 `/ready`。只声明端口不会自动提供这些路径。

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: probe-example
spec:
  containers:
  - name: app
    image: registry.example/app:v1
    ports:
    - containerPort: 80
    startupProbe:
      httpGet:
        path: /
        port: 80
      initialDelaySeconds: 10
      periodSeconds: 5
      failureThreshold: 12  # 约 60 秒的探测预算，另有首次延迟
    livenessProbe:
      httpGet:
        path: /health
        port: 80
      initialDelaySeconds: 15
      periodSeconds: 10
      timeoutSeconds: 5
      failureThreshold: 3
    readinessProbe:
      httpGet:
        path: /ready
        port: 80
      initialDelaySeconds: 5
      periodSeconds: 5
      timeoutSeconds: 3
      successThreshold: 1
      failureThreshold: 3
```

## 4. 就绪门控（Readiness Gates） {/* #就绪门控readiness-gates */}

自 Kubernetes 1.14 起，Pod 支持扩展就绪检测机制。可在 PodSpec 中设置 `readinessGates`，指定额外的就绪条件：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: readiness-gate-example
spec:
  readinessGates:
    - conditionType: "example.com/load-balancer-ready"
  containers:
  - name: app
    image: nginx:1.20
```

Pod 被认为就绪需满足：

1. 所有容器状态为 Ready
2. 所有 `readinessGates` 条件为 True

### 4.1 容器全部就绪，为什么 Pod 仍未就绪

上面的 YAML 只声明需要一个条件，并没有安装写入它的控制器。kubelet 把缺失的门控条件当作未满足。典型做法是外部控制器观察负载均衡后端健康状况，再通过 Pod 的 status 子资源写回自定义条件。

```bash
kubectl get pod readiness-gate-example -o json |
  jq '{gates:.spec.readinessGates,containers:[.status.containerStatuses[]? | [.name,.ready]],
       conditions:[.status.conditions[]? | [.type,.status,.reason]]}'
```

若看到 `ContainersReady=True`、`Ready=False`，且条件列表没有 `example.com/load-balancer-ready`，先查门控名称、负责写入的控制器和它对 `pods/status` 的权限。如果控制器又坚持只注册 Ready 的 Pod，就可能形成“没有注册不能就绪、没有就绪不能注册”的相互等待。延长探针时间解决不了。

**问题：** 能在创建清单里直接填 `status.conditions` 解决吗？

**答案：** 不行。状态由实际观察结果驱动，不由创建请求指定。查[Pod API 的字段定义](https://kubernetes.io/docs/reference/kubernetes-api/core/pod-v1/)后，还需核对外部控制器到底有没有注册后端、读到健康结果并成功回写。

## 5. 重启策略（Restart Policy） {/* #重启策略restart-policy */}

没有容器级覆盖规则时，普通 Init 和业务容器遵循 PodSpec 的 `restartPolicy`。原生 Sidecar 有自己的 `Always`。下表总结了三种重启策略及其适用场景：

| 策略         | 描述           | 适用场景         |
|--------------|----------------|------------------|
| Always       | 总是重启（默认）| 长期运行的服务   |
| OnFailure    | 失败时重启     | 批处理任务       |
| Never        | 从不重启       | 一次性任务       |

- **重启延迟**：常见默认退避为 10、20、40、80、160、300 秒，具体取决于节点配置和启用的特性。
- **重置条件**：容器成功运行 10 分钟后重置延迟
- **节点限制**：容器只能在同一节点重启

### 5.1 退出码相同，为什么一个重启、另一个不重启

先看生成后的 Pod，不能只看 Deployment 模板上的 `Always`。按 Kubernetes v1.38 文档，`ContainerRestartRules` 自 v1.35 起为默认启用的 Beta。启用后，普通 Init 和应用容器可以定义自己的重启策略。下面是某个计算容器的字段片段：

```yaml
name: engine
image: registry.example/engine:v3
restartPolicy: Never
restartPolicyRules:
  - action: Restart
    exitCodes:
      operator: In
      values: [75]
```

假设 75 是应用规定的瞬时错误，42 表示输入损坏。规则从上到下取第一个匹配项，未命中回退到**这个容器**的策略。因此退出 75 后会重启；退出 42 后不会按此规则重启。定义规则要同时指定容器级策略，数字没有 Kubernetes 内置业务含义。Pod 未进入终态时，其他容器仍可能继续运行。

### 5.2 UID 没变，为什么三个容器都重新启动了

假设训练进程之间有本地会话状态，监督进程发现状态无法恢复，按约定退出 88。启用 `RestartAllContainersOnContainerExits`（自 v1.36 起默认启用的 Beta）后，可以给监督容器配置下面的规则：

```yaml
restartPolicy: Always
restartPolicyRules:
  - action: RestartAllContainers
    exitCodes:
      operator: In
      values: [88]
```

这里的 88 才触发整组重启，其他退出码回到这个容器的 `Always`。对照三种情况：

| 观察点 | 常规单容器重启 | 规则触发的整组原地重启 | 上层控制器另建 Pod |
|---|---|---|---|
| Pod UID | 相同 | 相同 | 不同，即使名字不变 |
| 初始化 | 通常不重跑已完成的 Init | 重新执行初始化序列 | 新 Pod 重新初始化 |
| 本地数据 | 同一 `emptyDir` 仍在 | 保留沙箱、设备和卷，临时卷也未清空 | 新的 `emptyDir`，持久卷另看绑定 |
| 终止语义 | 取决于主动退出或 kubelet 停止的原因 | 快速终止，不走正常的 preStop 和终止宽限期 | 新旧 Pod 的终止和创建是两件事 |

```bash
kubectl explain pod.spec.containers.restartPolicyRules
kubectl get pod inference-0 -n demo -o json | jq '
  {uid:.metadata.uid, node:.spec.nodeName,
   policy:[(.spec.initContainers[]?,.spec.containers[]) |
     {name,restartPolicy,restartPolicyRules}],
   transition:[.status.conditions[]? | select(.type=="PodRestartInPlace")],
   attempts:[(.status.initContainerStatuses[]?,.status.containerStatuses[]?) |
     {name,containerID,restartCount,previous:.lastState.terminated}]}'
```

在整组重启过程中可能观察到 `PodRestartInPlace=True`，进入新的启动序列时变回 False。事后只拍一张快照容易错过它。对齐之前保存的容器 ID、监督进程退出码、普通 Init 起止时间以及节点记录。只看多个计数同时变化，仍不能排除沙箱异常等其他原因。

**为什么不用这个机制替代正常发布？** 它保留本地数据和节点位置，省去重新放置的等待，却不能让坏节点变好，也不给应用正常退出的时间。依赖 `preStop` 保存进度的任务要先设计周期性检查点，重跑的 Init 还要识别旧文件。见[配置重启规则的版本与语义](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/)和[特性门控](https://kubernetes.io/docs/reference/command-line-tools-reference/feature-gates/)。

## 6. Pod 生命周期管理 {/* #pod-生命周期管理 */}

Kubernetes 通过控制器实现 Pod 生命周期的自动化管理。下表总结了常见控制器类型及其重启策略要求：

| 控制器                | 适用场景         | 重启策略要求      |
|-----------------------|------------------|-------------------|
| Deployment/ReplicaSet | 无状态应用       | Always            |
| StatefulSet           | 有状态应用       | Always            |
| DaemonSet             | 节点级服务       | Always            |
| Job                   | 批处理任务       | OnFailure/Never   |
| CronJob               | 定时任务         | OnFailure/Never   |

### 6.1 生命周期事件 {/* #生命周期事件 */}

Pod 生命周期主要包括以下阶段：

1. **创建阶段**
   - API Server 验证并存储 Pod 规格
   - 调度器选择节点
   - kubelet 拉取镜像并创建容器
2. **运行阶段**
   - 容器启动并运行
   - 探针持续检查健康状态
   - 根据检查结果更新 Pod 状态
3. **终止阶段**
   - 正常终止时开始计算宽限期（默认 30 秒），在适用时先执行配置的 `preStop`
   - 请求运行时停止进程，Linux 常用 SIGTERM；钩子与应用退出共享宽限期
   - 到期仍未退出的进程可能被强制终止；[端点摘流与连接排空](./10-Pod终止与EndpointSlice摘流.md)并行发生

### 6.2 PostStart 返回前，主进程是否已经开始工作

[容器生命周期钩子](https://kubernetes.io/docs/concepts/containers/container-lifecycle-hooks/)与应用入口不是一条顺序脚本。运行时启动进程后，kubelet 发起 PostStart；应用的 ENTRYPOINT 可能已经读了配置。把必须先写完的配置交给 PostStart，可能出现有时成功、有时文件不存在。

| 需求 | 选什么 | 失败时看什么 |
|---|---|---|
| 配置文件存在后才能执行主程序 | 普通 Init 写入双方挂载的卷 | 初始化状态和文件校验 |
| 进程已能启动，但预热期间不接请求 | 就绪探针；若要避免过早存活检查，再加启动探针 | 容器是否 started、ready 以及对应事件 |
| 创建容器后做可重复的附加动作 | PostStart | 钩子失败事件与重启次数，区分主程序主动退出 |

**问题：** 看到进程启动日志后又看到 FailedPostStartHook，两个结果矛盾吗？

**答案：** 不矛盾。进程可以先写日志，钩子失败又会导致容器被停止。用 `kubectl describe pod` 对齐事件，再看上一个容器的日志。钩子须容忍重复投递，不应把非幂等的数据库操作只放在这里。

## 7. 实际应用场景 {/* #实际应用场景 */}

Pod 生命周期管理和重启策略的选择需结合实际业务需求。以下为典型场景示例：

### 7.1 场景 1：Web 应用部署 {/* #场景-1web-应用部署 */}

适用于 Deployment 控制器，长期运行服务，重启策略为 Always：

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web-app
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web-app
  template:
    metadata:
      labels:
        app: web-app
    spec:
      containers:
      - name: web
        image: registry.example/web-with-health:v1
        ports:
        - containerPort: 80
        livenessProbe:
          httpGet:
            path: /health
            port: 80
          initialDelaySeconds: 30
          periodSeconds: 10
        readinessProbe:
          httpGet:
            path: /ready
            port: 80
          initialDelaySeconds: 5
          periodSeconds: 5
        resources:
          requests:
            memory: "64Mi"
            cpu: "250m"
          limits:
            memory: "128Mi"
            cpu: "500m"
```

### 7.2 场景 2：批处理任务 {/* #场景-2批处理任务 */}

适用于 Job 控制器，一次性或有限次数运行的任务，重启策略为 OnFailure：

```yaml
apiVersion: batch/v1
kind: Job
metadata:
  name: data-processing
spec:
  template:
    spec:
      restartPolicy: OnFailure
      containers:
      - name: processor
        image: data-processor:latest
        command: ["python", "process.py"]
        resources:
          requests:
            memory: "512Mi"
            cpu: "1"
          limits:
            memory: "1Gi"
            cpu: "2"
```

## 8. 故障排查 {/* #故障排查 */}

先按[调试集群中的 Pod](../troubleshooting/03-调试Kubernetes.md)确认对象 UID、节点归属和上一次退出。以下命令按名称初筛，复核时再按[事件中的 UID](../commands/02-kubectl资源查询与事件诊断.md)排除同名旧实例。

- **Pod 一直处于 Pending 状态**
  - 检查节点资源是否充足
  - 验证镜像是否可拉取
  - 确认 PVC 是否可用
- **容器频繁重启**
  - 检查探针配置是否合理
  - 查看容器日志和事件
  - 验证资源限制设置
- **Pod 无法接收流量**
  - 检查就绪探针状态
  - 验证 Service 配置
  - 确认网络策略设置

常用调试命令如下：

```bash
# 查看 Pod 状态
kubectl get pods -o wide

# 查看 Pod 详细信息
kubectl describe pod <pod-name>

# 查看 Pod 日志
kubectl logs <pod-name> -c <container-name>

# 查看 Pod 事件
kubectl get events --field-selector involvedObject.name=<pod-name>

# 进入容器调试
kubectl exec -it <pod-name> -c <container-name> -- /bin/bash
```

## 9. 最佳实践 {/* #最佳实践 */}

- **合理配置探针**：根据应用特性设置合适的超时和重试参数，避免探针过于频繁或宽松
- **优化启动时间**：使用启动探针为慢启动应用提供缓冲，优化镜像和启动流程
- **资源管理**：设置合理的资源请求和限制，监控资源使用
- **优雅终止**：处理 SIGTERM 信号，设置合适的 `terminationGracePeriodSeconds`

## 10. 总结 {/* #总结 */}

Pod 生命周期管理是 Kubernetes 自动化运维和高可用的基础。通过合理配置探针、重启策略和生命周期事件，能够有效提升应用的健壮性和弹性。建议结合实际业务场景，灵活运用生命周期管理机制，保障集群稳定运行。

## 11. 参考资料 {/* #参考文献 */}

- [Pod Lifecycle - kubernetes.io](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/)
- [Configure Liveness, Readiness and Startup Probes - kubernetes.io](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/)
- [Pod API 参考](https://kubernetes.io/docs/reference/kubernetes-api/core/pod-v1/)
