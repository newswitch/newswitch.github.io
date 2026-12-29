---
title: "Sidecar 容器"
sidebar_label: "05. Sidecar 容器"
sidebar_position: 5
description: "介绍 Kubernetes 中 Sidecar 容器模式的概念、使用场景和最佳实践"
tags: [Kubernetes, Pod, 学习路线]
---

# Sidecar 容器

> Sidecar 容器模式是实现 Kubernetes 应用关注点分离和增强可观测性的关键手段，广泛应用于日志、监控、服务网格等场景。

## 1. Sidecar 容器的特点 {/* #sidecar-容器的特点 */}

Sidecar 容器（Sidecar Container）是指与主容器（Main Container）共同运行在同一个 Pod 内的辅助容器。它们具有如下特点：

- **共享范围**：同一 Pod 的容器共享网络，只有分别挂载同一卷才能通过它共享文件。各容器有独立的镜像、根文件系统和退出状态。
- **松耦合**：功能独立，可单独更新和维护。
- **透明性**：对主应用透明，无需修改主应用代码。
- **可重用性**：可在多个不同应用中复用。

下图展示了 Sidecar 容器与主容器的协作关系：

```mermaid
flowchart TD
    subgraph P["同一个 Pod"]
        M["业务容器"] -->|"本地端口"| S["代理容器"]
        M -->|"挂载"| V["显式共享的数据卷"]
        S -->|"挂载"| V
    end
```

## 2. 常见使用场景 {/* #常见使用场景 */}

Sidecar 容器模式适用于多种场景，以下为典型用例：

下列三个清单用于识别**普通多容器模式**，镜像名称作示意。共享目录不等于采集器已配置输入输出，声明端口也不会自动把流量导入代理。要看 Kubernetes 原生管理的启动和关闭次序，直接读第 3 节。

### 2.1 日志收集 {/* #日志收集 */}

Sidecar 容器可用于日志收集，将主容器日志转发到日志系统。主容器与日志收集 Sidecar 通过共享卷（如 emptyDir）实现日志文件共享。

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: app-with-sidecar
spec:
  containers:
  - name: app
    image: my-app:latest
    volumeMounts:
    - name: shared-logs
      mountPath: /var/log
  - name: log-collector
    image: fluent/fluent-bit:latest
    volumeMounts:
    - name: shared-logs
      mountPath: /var/log
  volumes:
  - name: shared-logs
    emptyDir: {}
```

### 2.2 服务网格代理 {/* #服务网格代理 */}

在服务网格（Service Mesh）场景中，Sidecar 容器作为代理（如 Envoy、Istio Proxy）部署于每个应用 Pod 内，实现流量管理、可观测性和安全等功能。

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: app-with-proxy
spec:
  containers:
  - name: app
    image: my-app:latest
    ports:
    - containerPort: 8080
  - name: envoy-proxy
    image: envoyproxy/envoy:latest
    ports:
    - containerPort: 9901
```

### 2.3 配置热更新 {/* #配置热更新 */}

Sidecar 容器可用于监听 ConfigMap 变更，实现配置热更新，无需重启主容器。

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: app-with-config-watcher
spec:
  containers:
  - name: app
    image: my-app:latest
    volumeMounts:
    - name: config-volume
      mountPath: /etc/config
  - name: config-watcher
    image: config-watcher:latest
    volumeMounts:
    - name: config-volume
      mountPath: /etc/config
  volumes:
  - name: config-volume
    configMap:
      name: app-config
```

## 3. 与 Init 容器的区别 {/* #与-init-容器的区别 */}

同样叫日志代理，写在不同位置会改变 kubelet 的等待条件。原生 Sidecar 自 Kubernetes v1.33 起稳定，旧环境要核实 API 与节点能力。

| 写在哪里 | 主程序何时可以开始 | 任务结束时 |
|---|---|---|
| 普通 `initContainers` | 等它成功退出 | 已结束 |
| `initContainers` 且本容器 `restartPolicy: Always` | 该容器 started 后继续执行后续初始化 | 普通应用容器结束后，再逆序停止这些 Sidecar |
| 普通 `containers` | 不提供按数组顺序的启动依赖 | 长驻进程可能让 Job 一直无法完成 |

### 3.1 代理已启动、还没就绪，主程序能否运行

下面是 Job 的 Pod 模板片段，使用示意镜像。流量代理先启动，加载配置的脚本需要通过代理访问远端。脚本执行结束后才启动计算进程。

```yaml
spec:
  restartPolicy: Never
  initContainers:
    - name: proxy
      image: registry.example/proxy:v2
      restartPolicy: Always
      startupProbe:
        httpGet: {path: /listener-open, port: 15021}
        periodSeconds: 2
        failureThreshold: 20
      readinessProbe:
        httpGet: {path: /upstream-ready, port: 15021}
    - name: prepare
      image: registry.example/prepare:v2
  containers:
    - name: worker
      image: registry.example/worker:v2
```

```bash
kubectl get pod batch-abc -o json |
  jq '.status.initContainerStatuses[] | {name,started,ready,state,restartCount}'
```

若 proxy 的 `started=true, ready=false`，kubelet 已能启动 prepare，但这不证明上游可达。prepare 成功后主程序也可启动，代理的 readiness 仍会影响 Pod Ready。若 prepare 必须访问上游，应该把必要条件纳入启动检查或让 prepare 自己有限重试，且上游不能反过来等待本 Pod 就绪。

**问题：** worker 已经成功退出，为什么 Job 还在运行？

**答案：** 先看常驻代理是不是仍写在普通 containers 中，再查其他普通容器是否结束、Job 还缺几个成功分片。原生 Sidecar 不会单独阻止任务完成。若有两个原生代理 A、B 依次声明，正常结束顺序是应用、B、A；它们仍共享剩余退出时间。参见 [Sidecar 状态与终止顺序](https://kubernetes.io/docs/concepts/workloads/pods/sidecar-containers/)。

### 3.2 业务请求正常，为什么 Pod 不接新流量

同一个 Pod 中，`log-agent` 是原生 Sidecar，`prepare` 是普通 Init，`engine` 是主容器。按容器名关联声明和状态，不能只取数组第一个元素：

```bash
kubectl get pod inference-0 -n demo -o json | jq '
  {init:[.status.initContainerStatuses[]? | {name,started,ready,state}],
   app:[.status.containerStatuses[]? | {name,started,ready,state}],
   pod:[.status.conditions[]? | {type,status,reason}]}'
```

```text
log-agent   running     started=true   ready=false
prepare     terminated  exitCode=0
engine      running     started=true   ready=true
Initialized=True   ContainersReady=False   Ready=False
```

代理已通过启动门槛，初始化没有被阻塞。若代理的 readiness 依赖远端日志仓库，仓库短时不可用就可能让整批推理副本离开常规就绪后端。主容器能直接响应，与 Service 暂无可用后端可以同时成立。

如果代理是每个请求必经的安全或转发组件，失效时停止接流有理由。如果只是异步发送非关键日志，应先明确能否本地缓冲、缓冲满了怎么办、如何监控积压；不要默认把整个外部日志链路作为所有业务副本的接流条件。

### 3.3 两个原生 Sidecar，谁应该先声明

假设日志转发器需要本地代理才能上传最后一批记录。正常启动时，先启动代理并通过其 startup，再启动转发器，最后启动主程序。正常终止时，kubelet 等普通应用容器结束后，按原生 Sidecar 声明的逆序发送停止信号：

```text
启动：proxy → log-agent → engine
关停：engine → log-agent → proxy
```

若总宽限期 30 秒，主程序用了 27 秒，转发器和代理共享剩余约 3 秒，并没有各自的 30 秒。倒序只能保留依赖关系，不能证明远端已经确认接收。Job 中的原生 Sidecar 不会像普通常驻容器那样阻止主任务完成，判断业务成功应先看主容器和产物，再看辅助进程是运行中异常还是随 Pod 收尾。参见 [Sidecar 使用和排查](https://kubernetes.io/docs/tutorials/configuration/pod-sidecar-containers/)。

## 4. 最佳实践 {/* #最佳实践 */}

在实际应用中，建议遵循以下最佳实践以提升 Sidecar 容器的可维护性和稳定性。

### 4.1 资源管理 {/* #资源管理 */}

为 Sidecar 容器合理分配资源，避免影响主业务容器：

```yaml
containers:
- name: sidecar
  image: sidecar:latest
  resources:
    requests:
      memory: "64Mi"
      cpu: "50m"
    limits:
      memory: "128Mi"
      cpu: "100m"
```

### 4.2 健康检查 {/* #健康检查 */}

下面是普通多容器模式的存活检查片段。原生 Sidecar 要把探针写在对应的 `initContainers` 条目里；是否再设 readiness 取决于上面的故障影响：

```yaml
containers:
- name: sidecar
  image: sidecar:latest
  livenessProbe:
    httpGet:
      path: /health
      port: 8080
    initialDelaySeconds: 30
    periodSeconds: 10
```

### 4.3 优雅关闭 {/* #优雅关闭 */}

给普通辅助容器配置 `preStop: sleep` 只能延迟该容器收到停止信号，不能保证另一个进程此时已刷完数据。若需要日志完整性，应用退出前应完成必要的写入确认，采集端还要处理重试与去重。参见[退出时间预算](./10-Pod终止与EndpointSlice摘流.md)。

## 5. 注意事项 {/* #注意事项 */}

在设计和使用 Sidecar 容器时需关注以下问题：

- **资源消耗**：每个 Sidecar 容器都会消耗额外的 CPU 和内存资源。
- **复杂性提升**：增加 Pod 复杂性，调试和监控难度提升。
- **网络通信**：需考虑容器间网络通信和端口冲突。
- **版本管理**：需协调主容器与 Sidecar 容器的版本更新。

## 6. 总结 {/* #总结 */}

Sidecar 容器模式是 Kubernetes 实现关注点分离和增强应用能力的重要方式。通过合理设计 Sidecar 容器，可将日志、监控、安全等横切关注点从主应用中解耦，提升系统的模块化和可维护性。在实际应用中需权衡其带来的灵活性与复杂性，结合最佳实践实现高效的云原生架构。
