---
title: "Horizontal Pod Autoscaling"
sidebar_label: "09. Horizontal Pod Autoscaling"
sidebar_position: 9
description: "深入了解 Kubernetes HPA（Horizontal Pod Autoscaling）的工作原理、配置方法和自定义指标支持，包括基于 CPU、内存和自定义指标的自动扩缩容实现。"
tags: [Kubernetes, 控制器, 学习路线]
---

# Horizontal Pod Autoscaling

> HPA（Horizontal Pod Autoscaler）让 Kubernetes 集群中的 Pod 数量能够根据负载自动扩缩容，实现资源的弹性管理，是自动化运维的核心能力之一。

应用的资源使用率通常都有高峰和低谷的时候，如何削峰填谷，提高集群的整体资源利用率，让 service 中的 Pod 个数自动调整呢？这就有赖于 Horizontal Pod Autoscaling 了，顾名思义，使 Pod 水平自动缩放。

HPA 是最能体现 Kubernetes 相比传统运维价值的功能之一，不再需要手动扩容，真正实现了自动化运维，还可以基于自定义指标进行扩缩容。

## 1. 概述 {/* #概述 */}

HPA 属于 Kubernetes 中的 **autoscaling** SIG（Special Interest Group），其下有两个主要特性：

- [Arbitrary/Custom Metrics in the Horizontal Pod Autoscaler#117](https://github.com/kubernetes/features/issues/117)
- [Monitoring Pipeline Metrics HPA API #118](https://github.com/kubernetes/features/issues/118)

### 1.1 版本演进 {/* #版本演进 */}

Kubernetes HPA 的功能随着版本不断演进，主要里程碑如下：

- **Kubernetes 1.2**：引入 HPA 机制
- **Kubernetes 1.6**：从 kubelet 获取指标转为通过 API server、Heapster 或 kube-aggregator 获取
- **Kubernetes 1.6+**：支持自定义指标
- **现在**：推荐使用 `autoscaling/v2` API

## 2. 架构原理 {/* #架构原理 */}

HPA 通过目标对象的 `scale` 子资源调整副本数。常见目标有 Deployment、StatefulSet 等，也可以是实现了相应子资源的自定义工作负载；不是只支持 Deployment 和 ReplicaSet。DaemonSet 不以任意副本数表达节点覆盖，不属于同一种伸缩模型。

本文采用正式的 `autoscaling/v2` API。机制和参数于 2026-12-10 按官方文档复核；托管集群的控制面参数可能由平台管理，不能假定所有集群都使用同样的可调选项。

下图展示了 HPA 的整体架构：

![HPA 示意图](/images/k8s/controllers/hpa/horizontal-pod-autoscaler.webp)

### 2.1 工作机制 {/* #工作机制 */}

HPA 通过间歇执行的控制循环实现扩缩容，周期由 controller manager 的 `--horizontal-pod-autoscaler-sync-period` 参数指定，官方默认值是 15 秒；实际值以目标集群为准。指标采集、Adapter 查询、Pod 调度、启动和就绪还有各自延迟，因此 15 秒不等于业务容量能在 15 秒内全部到位。

扩容滞后期间会积累多少工作、到位后要多久清空，以及预热对共享后端的影响，见[突发流量与积压恢复](../../../sre/performance/capacity/05-突发流量扩容滞后预热与积压恢复.md)。HPA决策成功与业务恢复到目标SLO是两个检查点。

每个周期内，controller manager 会执行以下步骤：

1. **查询指标**：从 resource metric API 或自定义 metric API 获取指标。
2. **计算利用率**：
   - **Resource metrics**：计算与容器 resource request 的百分比。
   - **自定义 metrics**：使用原始值进行比较。
   - **Object metrics**：获取单个对象的指标与目标值比较。
3. **计算副本数**：基于所有指标计算新的副本数，取最大值。
4. **执行扩缩容**：通过 Scale 子资源调整副本数。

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

以下是常用的 HPA 管理命令：

```bash
# 基本管理命令
kubectl create hpa
kubectl get hpa
kubectl describe hpa
kubectl delete hpa

# 快速创建 HPA
kubectl autoscale deployment nginx --min=2 --max=10 --cpu-percent=80
```

### 4.2 命令参数说明 {/* #命令参数说明 */}

kubectl autoscale 命令的参数说明如下：

```bash
kubectl autoscale (-f FILENAME | TYPE NAME | TYPE/NAME) [--min=MINPODS] --max=MAXPODS [--cpu-percent=CPU] [flags]
```

**示例**：为 Deployment foo 创建 autoscaler，CPU 利用率达到 80% 时扩缩容，副本数在 2-5 之间：

```bash
kubectl autoscale deployment foo --min=2 --max=5 --cpu-percent=80
```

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
- 取所有指标计算结果中的最大值作为最终扩缩容结果
- 某个指标查询失败时，不能简单按零负载处理；当其他可用指标只建议缩容时，错误会阻止这次缩容，可用指标建议扩容时仍可能继续扩容

### 6.1 指标类型说明 {/* #指标类型说明 */}

下表总结了 HPA 支持的指标类型及其用途。

| 指标类型   | 描述                | 用途           |
|------------|---------------------|----------------|
| Resource   | CPU、内存等资源指标 | 基础资源监控   |
| Pods       | Pod 级别的自定义指标 | 应用特定指标   |
| Object     | Kubernetes 对象指标 | 外部资源监控   |
| External   | 外部系统指标        | 云服务指标     |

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
kubectl describe hpa <hpa-name>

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

HPA 是 Kubernetes 自动化运维的核心能力之一，能够根据多种指标实现 Pod 的自动扩缩容。通过合理配置资源请求、自定义指标和扩缩容策略，可以显著提升集群资源利用率和应用弹性。实际生产中，建议结合监控和告警体系，持续优化 HPA 策略，确保系统稳定高效运行。

## 10. 参考资料 {/* #参考资料 */}

- [HPA 官方文档 - kubernetes.io](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/)
- [HPA Walkthrough - kubernetes.io](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale-walkthrough/)
- [自定义指标开发 - github.com](https://github.com/kubernetes/metrics)
- [Prometheus Adapter](https://github.com/kubernetes-sigs/prometheus-adapter)
- [VPA 官方文档](https://kubernetes.io/docs/concepts/workloads/autoscaling/vertical-pod-autoscale/)
