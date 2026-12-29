---
title: "Horizontal Pod Autoscaling"
sidebar_label: "09. Horizontal Pod Autoscaling"
sidebar_position: 9
description: "深入了解 Kubernetes HPA（Horizontal Pod Autoscaling）的工作原理、配置方法和自定义指标支持，包括基于 CPU、内存和自定义指标的自动扩缩容实现。"
tags: [Kubernetes, 控制器, 学习路线]
---

# Horizontal Pod Autoscaling

四个推理副本，监控上 CPU 平均只有 30%，队列却一直增长。该增加几个副本？先确定排队的原因：如果大家都在等同一个下游连接池，继续加副本可能反而放大瓶颈。如果任务可以被不同副本并行处理，积压量往往比 CPU 更能反映需要多少处理能力。

## 1. 概述 {/* #概述 */}

Horizontal Pod Autoscaler（HPA）调的是一组工作负载的**期望副本数**。它不直接调整容器 CPU 配额，不保证节点上还有空位，也不知道新副本需要几分钟才能加载完模型。读 HPA 时先分开三个数：算法建议、控制器实际写入的副本数、当前能接流的副本数。

### 1.1 版本演进 {/* #版本演进 */}

旧清单常见 `autoscaling/v1` 的 `targetCPUUtilizationPercentage`。在 `autoscaling/v2` 中，同一目标由 `metrics[].resource.target` 表达，可以再放入业务指标、指定容器或分别限制扩缩速度。迁移时要翻译字段而不只是替换 `apiVersion`；用 `kubectl explain hpa.spec.metrics --api-version=autoscaling/v2` 核对目标集群的结构。

## 2. 架构原理 {/* #架构原理 */}

HPA 通过目标对象的 `scale` 子资源调整副本数。常见目标有 Deployment、StatefulSet 等，也可以是实现了相应子资源的自定义工作负载；不是只支持 Deployment 和 ReplicaSet。DaemonSet 不以任意副本数表达节点覆盖，不属于同一种伸缩模型。

本文采用 `autoscaling/v2`。控制面参数可能由平台管理，默认值不代表每套集群的实际配置。

下图展示了 HPA 的整体架构：

![HPA 示意图](/images/k8s/controllers/hpa/horizontal-pod-autoscaler.webp)

### 2.1 工作机制 {/* #工作机制 */}

HPA 通过间歇执行的控制循环实现扩缩容，周期由 controller manager 的 `--horizontal-pod-autoscaler-sync-period` 参数指定，官方默认值是 15 秒；实际值以目标集群为准。指标采集、Adapter 查询、Pod 调度、启动和就绪还有各自延迟，因此 15 秒不等于业务容量能在 15 秒内全部到位。

扩容滞后期间会积累多少工作、到位后要多久清空，以及预热对共享后端的影响，见[突发流量与积压恢复](../../../sre/performance/capacity/05-突发流量扩容滞后预热与积压恢复.md)。HPA决策成功与业务恢复到目标SLO是两个检查点。

以 Deployment 为例，控制器先读目标的 `scale`，取得当前规模与选择器；按选择器找到参与计算的 Pod，向各自的指标 API 查询样本。每个指标独立产生建议，随后合并建议、检查错误、按窗口和速率约束调整结果，必要时才写回 `scale.spec.replicas`。Deployment 再通过 ReplicaSet 调整实际 Pod 数。

使用 CPU 的 `Utilization` 时，需要相应容器的 CPU Request 作为分母。缺少 Request 会导致该利用率无法按预期计算。`AverageValue`、自定义指标等有不同的目标语义，不能将这一要求错误推广到所有指标。

## 3. 支持的指标类型 {/* #支持的指标类型 */}

Kubernetes HPA 支持多种指标类型，具体如下：

### 3.1 API 版本对比 {/* #api-版本对比 */}

下表对比了不同 API 版本下 HPA 支持的指标类型。

| API 版本         | 支持的指标                   |
|------------------|-----------------------------|
| autoscaling/v1   | CPU 利用率                  |
| autoscaling/v2   | CPU、内存、自定义指标、多指标组合 |

### 3.2 指标获取方式 {/* #指标获取方式 */}

当前主线通过指标 API 获取数据：`metrics.k8s.io` 提供资源指标，通常由 Metrics Server 实现；`custom.metrics.k8s.io` 和 `external.metrics.k8s.io` 由相应 Adapter 提供。Heapster 属于历史架构，不作为当前部署路径。

## 4. 基本使用 {/* #基本使用 */}

在实际运维中，HPA 的使用非常灵活，支持命令行和 YAML 配置两种方式。

### 4.1 kubectl 命令 {/* #kubectl-命令 */}

```bash
kubectl get hpa -n demo
kubectl describe hpa nginx-hpa -n demo
kubectl autoscale --help
kubectl autoscale deployment nginx -n demo --min=2 --max=10 --cpu=80% \
  --dry-run=client -o yaml
```

最后一条只预览对象，不持久化 HPA；客户端仍可能需要连接集群读取资源信息。示例按[当前 kubectl 参数](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_autoscale/)编写。旧客户端可能只有 `--cpu-percent`，先看本机帮助。带百分号的示例按 Bash 展示。

### 4.2 命令参数说明 {/* #命令参数说明 */}

假设每个 Pod 只有一个业务容器，请求 250m CPU：

| 参数 | 目标含义 | 每份副本达到目标时的用量 |
|---|---|---|
| `--cpu=80%` | 相对 CPU Request 的平均利用率 | 200m |
| `--cpu=200m` | 每个 Pod 平均消耗的 CPU 绝对量 | 200m |

若 VPA 把请求提高到 500m，前者对应的目标变成 400m，后者仍是 200m。`--min` 与 `--max` 约束副本数，不是 CPU 上下限。

### 4.3 YAML 配置示例 {/* #yaml-配置示例 */}

通过 YAML 文件可以更灵活地配置 HPA，支持多指标扩缩容。

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: nginx-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: nginx
  minReplicas: 2
  maxReplicas: 10
  metrics:
  - type: Resource
    resource:
      name: cpu
      target:
        type: Utilization
        averageUtilization: 80
  - type: Resource
    resource:
      name: memory
      target:
        type: Utilization
        averageUtilization: 80
```

示例要求名为 `nginx` 的 Deployment 已存在，并配置了对应资源 Request。HPA 调整 Deployment 的期望副本数，Deployment 控制器再管理 ReplicaSet；HPA 自身不负责发布版本或创建新镜像。多个控制器、GitOps 和人工操作若持续写同一个副本数字段，应事先明确所有权。

## 5. 自定义指标配置 {/* #自定义指标配置 */}

HPA 支持基于自定义指标的扩缩容，需满足一定的前提条件。

### 5.1 前提条件 {/* #前提条件 */}

首先让应用或 Exporter 产生有明确单位和对象归属的指标，再由 Prometheus 等后端采集。Adapter 负责把查询结果映射为 Kubernetes 指标 API，API Aggregation Layer 将请求转给 Adapter。

Prometheus、Prometheus Operator 和 Metrics Server 都不等于自定义指标 Adapter。应单独确认 Adapter 版本、查询规则、对象标签映射、RBAC、服务证书和 APIService 健康。不要恢复旧文档中的不安全 API 端口，也不需要为当前路径添加历史 `use-rest-clients` 开关。

### 5.2 APIService 配置 {/* #apiservice-配置 */}

通常由所选 Adapter 的受控安装清单创建 APIService，不手工复制一个缺少服务端实现的空壳。先检查注册与实际数据：

```bash
kubectl get apiservice
kubectl get --raw "/apis/custom.metrics.k8s.io/v1beta1"
kubectl get --raw "/apis/external.metrics.k8s.io/v1beta1"
```

API 版本以实际注册结果为准。`Available=True` 仅证明聚合服务当前可用；还要查询目标 namespace、资源和指标，核对数值、时间窗口与标签映射。TLS 使用受信任 CA 和服务证书，不把 `insecureSkipTLSVerify` 当作默认解决方案。

### 5.3 Prometheus 集成 {/* #prometheus-集成 */}

Prometheus Operator 可以管理监控资源和采集配置，但将 Prometheus 查询结果暴露给 HPA 仍需 Adapter。

1. **部署并验证采集与 Adapter**：按各自固定版本部署，确保目标指标先能在 Prometheus 中查询，再确认 Adapter 的资源映射。本文不提供未经配套的通用安装文件。

2. **验证自定义指标 API**：

   ```bash
   kubectl get --raw="/apis/custom.metrics.k8s.io/v1beta1" | jq .
   ```

3. **自定义指标 HPA 示例**：

   ```yaml
   apiVersion: autoscaling/v2
   kind: HorizontalPodAutoscaler
   metadata:
     name: nginx-custom-hpa
   spec:
     scaleTargetRef:
       apiVersion: apps/v1
       kind: Deployment
       name: nginx
     minReplicas: 2
     maxReplicas: 10
     metrics:
     - type: Pods
       pods:
         metric:
           name: http_requests_per_second
         target:
           type: AverageValue
           averageValue: "100"
     - type: Object
       object:
         metric:
           name: requests-per-second
         describedObject:
           apiVersion: networking.k8s.io/v1
           kind: Ingress
           name: main-route
         target:
           type: Value
           value: "10k"
   ```

## 6. 多指标支持 {/* #多指标支持 */}

`autoscaling/v2` 支持多个指标共同决策。

- HPA 会根据每个指标分别计算所需副本数
- 将最大有效建议作为候选值，再受伸缩行为和副本范围约束
- 某个指标查询失败时，不能简单按零负载处理；当其他可用指标只建议缩容时，错误会阻止这次缩容，可用指标建议扩容时仍可能继续扩容

### 6.1 指标类型说明 {/* #指标类型说明 */}

下表总结了 HPA 支持的指标类型及其用途。

| 指标类型   | 描述                | 用途           |
|------------|---------------------|----------------|
| Resource   | CPU、内存等资源指标 | 基础资源监控   |
| ContainerResource | 指定名称的容器资源指标 | 将业务容器与同 Pod 的代理分开 |
| Pods       | Pod 级别的自定义指标 | 应用特定指标   |
| Object     | Kubernetes 对象指标 | 外部资源监控   |
| External   | 外部系统指标        | 云服务指标     |

### 6.2 一个指标缺一条样本，和整个指标查询失败

沿用第 5 节的 `Pods` 指标。假设有四个已就绪、应上报的 Pod，目标每个 100 请求/秒，三个返回 160，第四个没有样本。忽略上下限、稳定窗口和速率限制：

1. 有样本部分的平均值是 160，方向是扩容。直接把 160 当作四个 Pod 的均值会算出 `ceil(4 × 1.6) = 7`。
2. 对此类按 Pod 计量的指标，扩容方向把缺失样本按 0 保守补算，总量是 `160 × 3 + 0 = 480`，建议 `ceil(480 / 100) = 5`。
3. 如果三个样本都是 40，方向改为缩容。缺的那一份按目标值 100 补入，得到 `ceil((120 + 100) / 100) = 3`，而不是假定四份都是 40 后直接缩到 2。

这是 *Pods 类型的平均值* 算例，不要套到 CPU 利用率、外部总量或未就绪容器上。若补算后方向反转或进入容忍区间，本轮不会按该建议伸缩。状态里展示的原平均值并不一定包含保守补算。参见[HPA 算法细节](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/)。

再把另一个指标加入决策。当一个指标完全查询失败时，已经没有可补算的那个候选值了。

| 当前 4 份 | CPU 建议 | 业务指标建议 | 不计后续限制的判断 |
|---|---:|---:|---|
| 两条正常 | 3 | 5 | 候选为 5 |
| 业务指标查不到 | 3 | 错误 | 保持 4，避免在未知压力下缩容 |
| 业务指标查不到 | 6 | 错误 | 仍可按 6 扩容 |
| 两条都失败 | 错误 | 错误 | 没有有效建议，查获取指标的错误 |

**问题：** 自定义指标消失以后副本数不降，是稳定窗口太长吗？

**答案：** 先看每条指标是否成功。若只剩缩容建议且另一项报错，连缩容候选都没通过；缩短稳定窗口不会恢复指标。

### 6.3 同一条队列，为什么多副本后还在加副本

队列有 450 个待处理任务，希望每份副本分担 100 个。Adapter 只返回一个队列总量，忽略容忍区间等限制。当前有 4 个副本：

- `External + AverageValue: 100` 表达每份副本目标，建议约为 `ceil(450 / 100) = 5`。
- `External + Value: 100` 表达整个指标的目标，按总量与目标的比率乘当前规模，简化示例为 `ceil(4 × 450 / 100) = 18`。若总量没有及时回落，还可能继续扩容。

若已经在查询表达式里除以副本数，又选择平均值目标，就可能重复做除法。先写清单位、返回序列数和总量归属，再选[指标源和目标类型](https://kubernetes.io/docs/reference/kubernetes-api/workload-resources/horizontal-pod-autoscaler-v2/)。若使用 `ContainerResource` 单独看业务容器，发布时还要确认新旧版本保留了同一个容器名。

### 6.4 九点要接流，何时发起扩容

假设峰值在 09:00 到来，按过去同规模扩容的记录，从改变目标到足额后端接流需要 11 分钟，再留 2 分钟误差，最晚应在 08:47 发起。若只在 09:00 看到 CPU 上升后才扩，即使 HPA 立即决策，前 11 分钟仍靠旧容量支撑。这里用的是整批端到端耗时，不是把各阶段独立的 P99 直接相加。

| 信号 | 影响哪一步 | 失效时怎样识别 |
|---|---|---|
| 固定日程，如 ACK CronHPA | 在已知时刻提前调整容量 | 对照时区、最近执行记录、目标引用和实际副本数 |
| 历史周期，如 ACK AHPA | 从历史指标预测需求，结合实时反馈 | 比较预测量、实测需求与 Ready 曲线，特别看新业务、节假日和突发 |
| 队列事件，如 KEDA ScaledObject | 从零激活后，由配套 HPA 继续调节 | 零副本先看触发器和认证；已有副本看外部指标、HPA 条件和上限 |

**定时和实时控制器会不会打架？** 如果两个控制器独立改同一个 Deployment 的 `scale`，完全可能。以 ACK 文档中的兼容模式为例，CronHPA 指向 **HPA 对象**，HPA 再指向业务。下列是三次独立的计算，不是连续执行：

| 原 HPA 下限/上限 | 当前 | 定时目标 | 本次调整后 |
|---|---:|---:|---|
| 1 / 10 | 5 | 6 | 下限提到 6，目标调到 6 |
| 5 / 10 | 5 | 4 | 下限降到 4，当前保留 5，后续由 HPA 按负载调节 |
| 5 / 10 | 5 | 11 | 示例规则把上下限一同改到 11，需确认后续恢复计划 |

这不是原生 HPA 的定时语义。迁到没有该组件的集群，要保留“提前抬高下限、峰后恢复边界、实时指标接管”的意图，明确谁能改哪些字段，检查 GitOps 是否会立刻覆盖。若选 KEDA 生成 HPA，也不要再加一个独立 HPA 抢写同一个目标。

```bash
kubectl -n demo get hpa -o json | jq '.items[] |
  {hpa:.metadata.name,owner:.metadata.ownerReferences,
   target:.spec.scaleTargetRef,min:.spec.minReplicas,max:.spec.maxReplicas,
   desired:.status.desiredReplicas,current:.status.currentReplicas}'
kubectl api-resources | grep -Ei 'cronhpa|cronhorizontalpodautoscaler|scaledobject|horizontalpodautoscaler'
```

如果 08:48 期望数已经达到 6，09:00 仍只有 3 份可用，继续查[副本创建、排队、供给和预热](../operations/cluster/09-节点池与自动扩缩容.md)，而不是继续提前定时器。

### 6.5 从零唤醒和从六缩到三，为什么看不同的日志

设 KEDA 的最小副本数为零，触发器能从进程外部读到待处理量。先问：业务副本为零时，谁还在生产指标？若唯一数据源是待唤醒进程自己的 HTTP 接口，零副本时就可能没有可观测信号。使用外部队列或数据库时，应在应用没有运行时仍能独立查询，且空结果和查询失败必须区分。

```bash
kubectl -n demo get scaledobjects.keda.sh -o json | jq '
  .items[] | {name:.metadata.name,target:.spec.scaleTargetRef.name,
    hpa:.status.hpaName,signals:[.status.conditions[]? | {type,status,reason}]}'
kubectl -n demo get hpa
```

| 现场 | 先验证 |
|---|---|
| 目标为零，上游有数据，触发器未激活 | 查询范围、访问身份、轮询时间、激活阈值和组件错误，不能只看 HPA |
| 已有六份，要缩到三份 | 指标读数、HPA 缩容策略与稳定窗口；`cooldownPeriod` 不是所有缩容的全局延迟 |
| 积压清空，最后一份还在 | 最小副本、其他触发器、最后活跃时间和回零冷却 |

事件源恢复后，若副本目标已经变大、Pod 却卡在 Pending，就从指标层切换到调度与节点供给层。别把“事件处理积压”一律归咎于触发器。

**换成没有队列的同步接口呢？** 将一个普通 Web Deployment 的副本降为零，即使 Service 还能解析，也没有进程提供 CPU 样本或代替调用方保留本次请求。若入口能独立观测请求速率，指标可以用于扩容，但指标本身不会保存请求。对照 [Knative 代理路径](../../serverless-edge/serverless/08-从零副本到首个响应.md) 与 [KEDA 的 HTTP 扩展](../../serverless-edge/serverless/05-Kubernetes原生Serverless模式.md)，分别指出谁暂存输入、谁写副本数、哪一层决定等待时限。

[工作负载自动伸缩](https://kubernetes.io/docs/concepts/workloads/autoscaling/) · [CronHPA](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/cronhpa) · [兼容模式计算规则](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/make-cronhpa-compatible-with-hpa) · [AHPA 预测](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/ahpa-overview-1/) · [ACK KEDA](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/ack-keda) · [ScaledObject](https://keda.sh/docs/2.21/reference/scaledobject-spec/)

## 7. 最佳实践 {/* #最佳实践 */}

在实际生产环境中，建议遵循以下最佳实践：

### 7.1 资源请求设置 {/* #资源请求设置 */}

合理设置 Pod 的资源请求和限制，有助于 HPA 精确扩缩容。

```yaml
resources:
  requests:
    cpu: 100m
    memory: 128Mi
  limits:
    cpu: 500m
    memory: 512Mi
```

### 7.2 合理的扩缩容参数 {/* #合理的扩缩容参数 */}

通过配置 behavior 字段，可以优化扩缩容的平滑性，避免频繁波动。

```yaml
behavior:
  scaleDown:
    stabilizationWindowSeconds: 300
    policies:
    - type: Percent
      value: 10
      periodSeconds: 60
  scaleUp:
    stabilizationWindowSeconds: 60
    policies:
    - type: Percent
      value: 50
      periodSeconds: 60
```

上面的 `behavior` 放在 `spec` 下。假设当前 10 个副本，最近 300 秒出现过建议值 10、8、4。缩容稳定窗口先保留最高建议 10，此时不缩；等 10 和 8 都离开窗口，若建议仍为 4，且前 60 秒没有其他伸缩，10% 的策略本次只允许从 10 降到 9。窗口记的是历史建议，限速看的是实际变更，二者都不是“每隔几分钟固定执行一次”。

```bash
kubectl -n demo get hpa nginx-hpa -o json |
  jq '.status | {currentReplicas,desiredReplicas,currentMetrics,lastScaleTime,conditions}'
kubectl -n demo get deploy nginx -o json |
  jq '{want:.spec.replicas,ready:.status.readyReplicas,available:.status.availableReplicas}'
```

先读条件的 `reason` 和 `message`：取不到指标时查 `ScalingActive`，写不进目标时查 `AbleToScale`，建议受到限制时查 `ScalingLimited` 和配置。若期望已经增加但可用量没动，跟到调度和启动阶段。可对照[官方伸缩示例](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale-walkthrough/)区分 HPA 与被伸缩对象。

### 7.3 监控和告警 {/* #监控和告警 */}

- 监控 HPA 状态和扩缩容事件
- 设置合理的告警阈值
- 定期检查指标的准确性

## 8. 故障排除 {/* #故障排除 */}

在使用 HPA 过程中，常见问题及排查方法如下：

### 8.1 常见问题 {/* #常见问题 */}

1. **HPA 不生效**
   - 检查 Pod 是否设置了 resource requests
   - 验证 metrics-server 是否正常运行
   - 确认 HPA 配置正确

2. **自定义指标无法获取**
   - 检查自定义指标 API 是否注册
   - 验证 APIService 配置
   - 确认指标数据源正常

3. **频繁扩缩容**
   - 调整 `stabilizationWindowSeconds`
   - 优化指标阈值设置
   - 检查应用负载模式

### 8.2 调试命令 {/* #调试命令 */}

以下命令可用于排查 HPA 相关问题：

```bash
# 查看 HPA 状态
kubectl describe hpa nginx-hpa -n demo

# 查看 HPA 事件
kubectl get events --field-selector involvedObject.kind=HorizontalPodAutoscaler

# 查看可用指标
kubectl get --raw "/apis/metrics.k8s.io/v1beta1/nodes" | jq .
kubectl get --raw "/apis/custom.metrics.k8s.io/v1beta1" | jq .
```

### 8.3 算法与资源分母

在不考虑容忍区间、缺失指标、未就绪 Pod、稳定窗口和变更速率限制时，核心比例为：

```text
建议副本数 = ceil(当前副本数 × 当前指标值 ÷ 目标指标值)
```

教学算例：4 个副本平均 CPU 利用率 80%，目标 50%，原始建议为 `ceil(4 × 80 / 50) = 7`。最终还需受 `minReplicas/maxReplicas`、行为策略和可调度资源约束，不是每次都立即变成 7 个 Ready 副本。

CPU 实际使用 200m，Request 为 250m 时，利用率为 80%；若 Request 改为 500m，使用量不变，利用率就变成 40%。因此 VPA 调整 Request 会改变 CPU 百分比 HPA 的输入，见 [VPA 与 HPA 协作](./11-VPA推荐更新模式与HPA协作.md)。

### 8.4 从指标到就绪容量的延迟

```text
负载增加 → 指标采样 → Adapter 查询 → HPA 决策
         → 调度 → 拉镜像/启动 → Readiness → 入口接纳流量
```

HPA 对 CPU 无明显反应但 P99 已超标时，应检查排队、锁、下游连接池或单请求串行瓶颈。指标必须能反映可被增加副本缓解的负载；否则只是把等待搬到更多副本。

模型服务还要考虑权重加载、图捕获、预热和 GPU 配额。提高 `maxReplicas` 不会凭空创造 GPU，也不会让未就绪副本提前提供容量。应结合积压量、TTFT、有效吞吐和预热时间，而非只盯平均 GPU Util。

### 8.5 自检与解答

**问题：目标 CPU 为 80%，是否表示达到节点 CPU 的 80% 才扩容？**

不是。`Utilization` 通常按目标 Pod 中相应资源使用与 Request 的比例计算，不是整台节点使用率，也不是 Limit 的百分比。

**问题：HPA 显示期望 10 个副本，为什么服务仍超载？**

检查实际 Ready 数、调度失败、启动与预热、Readiness、入口分流和下游瓶颈。期望副本数不是已提供的吞吐。

**问题：指标取不到，直接当成零再缩容是否合理？**

不合理。未知不等于零负载。应排查采集、Adapter、标签与权限，同时保留足够容量；错误数据驱动缩容会放大故障。

## 9. 总结 {/* #总结 */}

遇到副本数与预期不一致，依次记录原始样本、每个指标的建议、最终写入的期望值和已就绪副本。若前三项相符但最后一项没跟上，排查重点就应转向调度、初始化和入口接流。

## 10. 参考资料 {/* #参考资料 */}

- [HPA 官方文档](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/)
- [HPA Walkthrough - kubernetes.io](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale-walkthrough/)
- [自定义指标开发 - github.com](https://github.com/kubernetes/metrics)
- [Prometheus Adapter](https://github.com/kubernetes-sigs/prometheus-adapter)
- [VPA 官方文档](https://kubernetes.io/docs/concepts/workloads/autoscaling/vertical-pod-autoscale/)
