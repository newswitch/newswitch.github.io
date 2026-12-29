---
title: "Kubernetes 原生 Serverless 模式"
sidebar_label: "05. Kubernetes 原生 Serverless 模式"
sidebar_position: 5
description: "使用 Kubernetes 原生功能实现 Serverless 模式，包括 HPA、KEDA 和 Job 模式"
tags: [Kubernetes, Serverless, PartIII, 学习路线]
---

# Kubernetes 原生 Serverless 模式

> 本文系统梳理了如何利用 Kubernetes 原生能力实现 Serverless 模式，涵盖 HPA、KEDA、Job、CronJob 及事件驱动等典型场景，帮助你在无需专用 Serverless 平台的情况下，构建高弹性、自动化的云原生工作负载。

## 1. Kubernetes 原生 Serverless 模式 {/* #kubernetes-原生-serverless-模式-1 */}

Kubernetes 虽非为 Serverless 场景而生，但凭借其强大的控制器和扩展机制，已能实现许多 Serverless 的核心特性。本章将详细介绍如何通过 Kubernetes 原生功能构建 Serverless 工作负载，并结合最佳实践进行总结。

### 1.1 普通 Service 能唤醒零副本的 Deployment 吗

只给 Deployment 配一个选择器匹配的 ClusterIP Service，再把期望副本数改成零。Service 地址通常还在，但没有可接收新流量的就绪业务端点，Service 本身不会记录请求并回写 Deployment。连接可能失败或超时，不能据此预言固定的 HTTP 状态码。

```bash
kubectl -n demo get deploy quote -o json | jq '
  {target:.spec.replicas,ready:.status.readyReplicas,labels:.spec.template.metadata.labels}'
kubectl -n demo get svc quote -o json | jq '
  {ip:.spec.clusterIP,selector:.spec.selector,ports:.spec.ports}'
kubectl -n demo get endpointslice -l kubernetes.io/service-name=quote -o wide
```

若期望是 0，先问哪个控制器负责从零唤醒；若期望是 3、Ready 是 0，先查副本创建与启动；若已有三个 Ready Pod 却没有对应端点，对照选择器、命名空间和端口。这里读的是普通 Service，不能用 Knative 的代理端点来解释。见[暴露应用](https://kubernetes.io/docs/tutorials/kubernetes-basics/expose/expose-intro/)与[扩展副本](https://kubernetes.io/docs/tutorials/kubernetes-basics/scale/scale-intro/)。

### 1.2 四种工作，四个触发点

| 输入 | 由谁观察 | 副本为零时，输入在哪里 |
|---|---|---|
| 已有 Web 副本的 CPU | 资源指标链路与 HPA | 普通 CPU 型 HPA 没有业务进程可以采样 |
| 消息队列待处理数 | KEDA 的 scaler 与控制器 | 在外部队列，能否保留取决于队列策略 |
| 一条要求同步响应的 HTTP 请求 | Knative 入口和 Activator，或另行部署的 HTTP 拦截层 | 有限等待，客户端可能先放弃 |
| 每晚一次汇总 | CronJob 控制器按计划创建 Job | 时间到了才创建执行对象，不需要上一次的 Pod 存活 |

HPA、Job、CronJob 是 Kubernetes API 的一部分；KEDA 和 Knative 需要另行部署。不要用“原生模式”推导出集群一定具备所有 CRD。

### 1.3 期望数已经是三，为什么仍然只有两个后端

沿 `Deployment → ReplicaSet → Pod` 读对象。下面是假设标签为 `app=quote` 的普通 Deployment，先用属主 UID 排除同名重建和同标签的其他服务。

```bash
kubectl -n demo get deploy quote -o json | jq '
  {uid:.metadata.uid,want:.spec.replicas,created:.status.replicas,
   updated:.status.updatedReplicas,ready:.status.readyReplicas}'
kubectl -n demo get rs,pods -l app=quote -o json | jq '
  .items[] | {name:.metadata.name,uid:.metadata.uid,
   owner:[.metadata.ownerReferences[]? | select(.controller==true) | .uid],
   desired:.spec.replicas,phase:.status.phase}'
```

假设新旧 ReplicaSet 目标分别为 2 和 1，且属于同一个 Deployment。旧的一份就绪，新的一份就绪，另一份 Pending。此时三个 Pod 都存在，只有两个能接流。若新 ReplicaSet 的目标为 2 但只出现一份，先查它的 `FailedCreate` 事件；若两份都已出现，才继续查调度和就绪。不要向旧 ReplicaSet 手工补副本来对冲上层控制器的发布目标。

普通发布用 ReplicaSet 维持副本，Service 按标签选取后端。Knative 的流量权重则是额外的版本路由规则。参见 [Deployment](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/)、[ReplicaSet](https://kubernetes.io/docs/concepts/workloads/controllers/replicaset/) 和[切流与回退](./03-Knative-Serving.md)。

## 2. HPA：自动扩缩容控制器 {/* #hpa自动扩缩容控制器 */}

HPA（Horizontal Pod Autoscaler）是 Kubernetes 内置的自动扩缩容控制器，能够根据资源利用率或自定义指标自动调整 Pod 副本数量，实现弹性伸缩。

```mermaid
graph TD
    subgraph "监控层"
        METRICS_SERVER["Metrics Server"]
        PROMETHEUS["Prometheus<br/>自定义指标"]
        EXTERNAL_METRICS["外部指标<br/>KEDA"]
    end

    subgraph "控制层"
        HPA_CONTROLLER["HPA Controller"]
        TARGET["目标资源<br/>Deployment/StatefulSet"]
    end

    subgraph "执行层"
        SCALE_UP["扩容操作"]
        SCALE_DOWN["缩容操作"]
        PODS["Pod 实例"]
    end

    METRICS_SERVER --> HPA_CONTROLLER
    PROMETHEUS --> HPA_CONTROLLER
    EXTERNAL_METRICS --> HPA_CONTROLLER

    HPA_CONTROLLER --> SCALE_UP
    HPA_CONTROLLER --> SCALE_DOWN

    SCALE_UP --> PODS
    SCALE_DOWN --> PODS

    HPA_CONTROLLER -.-> TARGET
```

![HPA 工作原理](/images/k8s/serverless/kubernetes-patterns/97e84e350760c562672ca58d6587826f.svg)

### 2.1 基于 CPU 的扩缩容 {/* #基于-cpu-的扩缩容 */}

以下示例展示如何基于 CPU 利用率自动扩缩容：

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: cpu-based-hpa
  namespace: default
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: my-app
  minReplicas: 1
  maxReplicas: 10
  metrics:
  - type: Resource
    resource:
      name: cpu
      target:
        type: Utilization
        averageUtilization: 70
  behavior:
    scaleDown:
      stabilizationWindowSeconds: 300
      policies:
      - type: Percent
        value: 50
        periodSeconds: 60
    scaleUp:
      stabilizationWindowSeconds: 0
      policies:
      - type: Percent
        value: 100
        periodSeconds: 60
      - type: Pods
        value: 4
        periodSeconds: 60
      selectPolicy: Max
```

### 2.2 基于内存与多指标扩缩容 {/* #基于内存与多指标扩缩容 */}

支持多指标联合决策：

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: memory-based-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: memory-intensive-app
  minReplicas: 1
  maxReplicas: 20
  metrics:
  - type: Resource
    resource:
      name: memory
      target:
        type: Utilization
        averageUtilization: 80
  - type: Resource
    resource:
      name: cpu
      target:
        type: Utilization
        averageUtilization: 60
```

### 2.3 基于自定义指标扩缩容 {/* #基于自定义指标扩缩容 */}

可结合业务指标实现更智能的弹性：

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: custom-metrics-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: queue-consumer
  minReplicas: 1
  maxReplicas: 50
  metrics:
  - type: Pods
    pods:
      metric:
        name: queue_depth
      target:
        type: AverageValue
        averageValue: "10"
  - type: Object
    object:
      metric:
        name: requests_per_second
      describedObject:
        apiVersion: networking.k8s.io/v1
        kind: Ingress
        name: main-ingress
      target:
        type: Value
        value: "100"
```

## 3. KEDA：事件驱动自动扩缩容 {/* #keda事件驱动自动扩缩容 */}

以 ScaledObject 控制 Deployment 为例，ScaledObject 是**配置**，不是让消息流经的进程。消费者仍自己读队列、做业务提交并确认。

```mermaid
flowchart TD
  O["ScaledObject：目标、阈值与触发器"] -.-> K["KEDA 控制器与 scaler"]
  Q["外部队列"] -->|"待处理量"| K
  K -->|"从零激活、空闲回零"| D["Deployment 的 scale"]
  K -->|"外部指标"| M["KEDA 指标服务"]
  M --> H["配套 HPA"]
  H -->|"活跃阶段调副本"| D
  D --> P["消费者 Pod"]
  Q -->|"业务消息"| P
```

若外部指标不可读取，不要把查询错误解释成空队列。对照 ScaledObject 条件、生成的 HPA 与实际消费者。如果两个 HPA 都盯着同一个对象，就先解决控制权冲突。

### 3.1 KEDA 安装与配置 {/* #keda-安装与配置 */}

使用 Helm 快速安装 KEDA：

```bash
helm repo add kedacore https://kedacore.github.io/charts
helm repo update

helm install keda kedacore/keda \
  --namespace keda-system \
  --create-namespace \
  --wait
```

### 3.2 Kafka 事件驱动扩缩容示例 {/* #kafka-事件驱动扩缩容示例 */}

```yaml
apiVersion: keda.sh/v1alpha1
kind: ScaledObject
metadata:
  name: kafka-consumer-scaler
  namespace: default
spec:
  scaleTargetRef:
    name: kafka-consumer
  pollingInterval: 30
  cooldownPeriod: 300
  minReplicaCount: 0
  maxReplicaCount: 100
  triggers:
  - type: kafka
    metadata:
      bootstrapServers: kafka-cluster.kafka.svc.cluster.local:9092
      consumerGroup: my-consumer-group
      topic: orders
      lagThreshold: '10'
      offsetResetPolicy: latest
  advanced:
    horizontalPodAutoscalerConfig:
      behavior:
        scaleDown:
          stabilizationWindowSeconds: 300
          policies:
          - type: Percent
            value: 50
            periodSeconds: 60
```

上例只声明伸缩器，目标 Deployment 要预先存在于同一命名空间。假设消费组总积压 120 条，`lagThreshold=10`，粗算需要 12 个消费者。若主题只有 4 个分区、每个副本一个同组消费者，默认不启用空闲消费者时，不能期待 12 个副本并行读这 4 个分区。即使 4 份已经起来，若 120 条都在同一个热点分区，瓶颈仍在一份消费者。还要区分从未提交过偏移量和真实积压为零。

`pollingInterval` 对从零激活的检查尤其重要；`cooldownPeriod` 主要影响回零；多副本降到较少副本还要看 HPA 的稳定窗口。具体见 [Kafka scaler](https://keda.sh/docs/2.21/scalers/apache-kafka/) 和 [HPA 的事件唤醒分析](../../kubernetes/controllers/09-HPA.md)。

### 3.3 其他事件源与定时扩缩容 {/* #其他事件源与定时扩缩容 */}

RabbitMQ、Cron 和 Redis 分别观察队列、时间窗与列表等信号。若要保留同步 HTTP 请求，还需要 [HTTP Add-on](https://keda.sh/http-add-on/) 等拦截组件及对应流量路径；安装 KEDA 核心不会自动接管现有 Service 的请求。

## 4. Job 与 CronJob：批处理与定时任务 {/* #job-与-cronjob批处理与定时任务 */}

Kubernetes Job 适用于一次性任务，CronJob 用于周期性任务。结合 KEDA 可实现事件驱动的批处理。

### 4.1 Job 示例 {/* #job-示例 */}

```yaml
apiVersion: batch/v1
kind: Job
metadata:
  name: data-processor-job
  namespace: serverless
spec:
  parallelism: 1
  completions: 1
  activeDeadlineSeconds: 300
  backoffLimit: 3
  template:
    spec:
      containers:
      - name: processor
        image: data-processor:latest
        command: ["python", "process.py"]
        args: ["--input", "$(INPUT_DATA)", "--output", "$(OUTPUT_BUCKET)"]
        env:
        - name: INPUT_DATA
          value: "s3://input-bucket/data.json"
        - name: OUTPUT_BUCKET
          value: "s3://output-bucket/"
        resources:
          requests:
            cpu: 500m
            memory: 1Gi
          limits:
            cpu: 2000m
            memory: 4Gi
      restartPolicy: Never
```

### 4.2 CronJob 示例 {/* #cronjob-示例 */}

```yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: daily-report-generator
  namespace: serverless
spec:
  schedule: "0 2 * * *"
  jobTemplate:
    spec:
      template:
        spec:
          containers:
          - name: report-generator
            image: report-generator:latest
            command: ["python", "generate_report.py"]
            env:
            - name: DB_HOST
              value: "postgres.serverless.svc.cluster.local"
            - name: REPORT_DATE
              value: "$(date +%Y-%m-%d)"
            - name: OUTPUT_PATH
              value: "/reports/$(date +%Y-%m-%d).pdf"
            volumeMounts:
            - name: reports-volume
              mountPath: /reports
          volumes:
          - name: reports-volume
            persistentVolumeClaim:
              claimName: reports-pvc
          restartPolicy: OnFailure
  successfulJobsHistoryLimit: 3
  failedJobsHistoryLimit: 1
```

### 4.3 事件驱动 Job（ScaledJob） {/* #事件驱动-jobscaledjob */}

结合 KEDA ScaledJob，实现事件触发的批处理：

```yaml
apiVersion: keda.sh/v1alpha1
kind: ScaledJob
metadata:
  name: event-driven-processor
  namespace: serverless
spec:
  jobTargetRef:
    parallelism: 1
    completions: 1
    activeDeadlineSeconds: 600
    backoffLimit: 3
    template:
      spec:
        containers:
        - name: processor
          image: event-processor:latest
          command: ["python", "process_events.py"]
        restartPolicy: Never
  pollingInterval: 30
  successfulJobsHistoryLimit: 5
  failedJobsHistoryLimit: 5
  maxReplicaCount: 10
  triggers:
  - type: kafka
    metadata:
      bootstrapServers: kafka-cluster.kafka.svc.cluster.local:9092
      consumerGroup: processor-group
      topic: events
      lagThreshold: '100'
```

## 5. 工作队列与异步处理模式 {/* #工作队列与异步处理模式 */}

假设已有生产者向 Redis 的 `job-queue` 列表写入，以下示例展示伸缩器与消费者，使用同一命名空间中已创建的 `redis-credentials` Secret。伸缩器连接 Redis 的凭据与消费者自己的连接配置分别生效。示例镜像和地址需按环境替换。

```yaml
apiVersion: keda.sh/v1alpha1
kind: TriggerAuthentication
metadata:
  name: redis-auth
  namespace: serverless
spec:
  secretTargetRef:
    - parameter: password
      name: redis-credentials
      key: password
---
apiVersion: keda.sh/v1alpha1
kind: ScaledObject
metadata:
  name: redis-consumer-scaler
  namespace: serverless
spec:
  scaleTargetRef:
    name: job-consumer
  minReplicaCount: 0
  maxReplicaCount: 20
  triggers:
  - type: redis
    metadata:
      address: redis.serverless.svc.cluster.local:6379
      listName: job-queue
      listLength: "5"
    authenticationRef:
      name: redis-auth

---
# 消费者 Deployment
apiVersion: apps/v1
kind: Deployment
metadata:
  name: job-consumer
  namespace: serverless
spec:
  selector:
    matchLabels:
      app: job-consumer
  template:
    metadata:
      labels:
        app: job-consumer
    spec:
      containers:
      - name: consumer
        image: registry.example.com/jobs/consumer:v1
        env:
        - name: REDIS_URL
          valueFrom:
            secretKeyRef:
              name: redis-credentials
              key: url
        - name: QUEUE_NAME
          value: "job-queue"
```

[KEDA Redis Lists](https://keda.sh/docs/2.21/scalers/redis-lists/) 的 `authenticationRef` 引用 TriggerAuthentication，由后者映射 Secret。假如列表长 23，目标每份 5 条，简化估算约 `ceil(23/5)=5` 份；若已经取走 20 条但还没做完，列表只剩 3 条，监控却可能低估在途工作。伸缩器观察列表长度，不替消费者保留任务。要考虑领取后崩溃如何重新认领、重投是否重复写、终止时如何停止领取。

同一份工作若改用 [ScaledJob](https://keda.sh/docs/2.21/reference/scaledjob-spec/)，控制器创建的是 Job；实际处理哪条消息仍由任务程序决定。不要把创建 Job 的次数当成完成的业务数。

## 6. Serverless 存储模式 {/* #serverless-存储模式 */}

`emptyDir` 可在同一 Pod 内跨容器重启保留临时文件，但不能跨 Pod 重建。缩零之后还要读取的结果应在确认任务前提交到持久化存储，并保留可核对的对象版本或校验信息。

### 6.1 临时存储卷示例 {/* #临时存储卷示例 */}

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: temp-storage-app
spec:
  selector:
    matchLabels:
      app: temp-storage-app
  template:
    metadata:
      labels:
        app: temp-storage-app
    spec:
      containers:
      - name: app
        image: temp-storage-app:latest
        volumeMounts:
        - name: temp-volume
          mountPath: /tmp/data
      volumes:
      - name: temp-volume
        emptyDir: {}
```

### 6.2 对象存储集成示例 {/* #对象存储集成示例 */}

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: object-storage-app
spec:
  selector:
    matchLabels:
      app: object-storage-app
  template:
    metadata:
      labels:
        app: object-storage-app
    spec:
      containers:
      - name: app
        image: object-storage-app:latest
        env:
        - name: S3_ENDPOINT
          value: "https://minio.serverless.svc.cluster.local"
        - name: S3_ACCESS_KEY
          valueFrom:
            secretKeyRef:
              name: minio-secret
              key: access-key
        - name: S3_SECRET_KEY
          valueFrom:
            secretKeyRef:
              name: minio-secret
              key: secret-key
```

## 7. 监控与调试 {/* #监控与调试 */}

为保障 Serverless 工作负载的稳定性，需关注 HPA、KEDA、Job 等对象的状态与事件。

```bash
# 先列出实际对象，以下名字按示例填写，需用当前环境的查询结果替换
kubectl -n serverless get hpa,scaledobjects.keda.sh,jobs
kubectl -n serverless describe hpa keda-hpa-redis-consumer-scaler
kubectl -n serverless get events --field-selector involvedObject.kind=HorizontalPodAutoscaler
kubectl -n serverless describe scaledobject redis-consumer-scaler
kubectl get apiservice v1beta1.external.metrics.k8s.io

# 一次性任务：先查事件，再读任务日志
kubectl -n serverless describe job data-processor-job
kubectl -n serverless logs job/data-processor-job
```

## 8. 最佳实践 {/* #最佳实践 */}

在实际生产环境中，建议遵循以下优化建议：

### 8.1 HPA 配置优化 {/* #hpa-配置优化 */}

- 选择增加副本确实可以缓解的指标，依赖变慢造成的延迟未必适合驱动扩容
- 设置合理的副本上下限，避免冷启动和资源浪费
- 优化扩缩容行为，防止抖动

### 8.2 KEDA 配置优化 {/* #keda-配置优化 */}

- 针对业务场景选择合适的事件源和阈值
- 合理设置 pollingInterval、cooldownPeriod 等参数
- 充分利用 scale-to-zero 降低成本

### 8.3 Job/CronJob 优化 {/* #jobcronjob-优化 */}

- 合理配置资源请求与限制
- 设置 backoffLimit、activeDeadlineSeconds 等容错参数
- 配置 ttlSecondsAfterFinished 自动清理历史任务

### 8.4 成本优化建议 {/* #成本优化建议 */}

- 精确设置 requests/limits，提升资源利用率
- 利用抢占式节点降低成本
- 结合 KEDA 自动休眠，空闲时缩容到 0

## 9. 总结 {/* #总结 */}

Kubernetes 原生 Serverless 模式通过 HPA、KEDA、Job/CronJob 及事件驱动等机制，已能满足大部分弹性伸缩和自动化处理需求。虽然功能不及专用 Serverless 平台丰富，但对于大多数云原生场景而言，已是轻量、灵活且易于集成的选择。
