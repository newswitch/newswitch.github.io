---
title: "DaemonSet"
sidebar_label: "04. DaemonSet"
sidebar_position: 4
description: "理解 DaemonSet 的节点筛选、调度绑定和滚动更新，定位代理覆盖不足、主机端口冲突与权限问题。"
tags: [Kubernetes, 控制器, 学习路线]
---

# DaemonSet

> DaemonSet 控制器为 Kubernetes 提供了节点级系统服务的自动化部署能力，是集群可观测性与基础设施运维的关键保障。

## 1. DaemonSet 概述 {/* #daemonset-概述 */}

DaemonSet 为每个符合条件的节点维持一份 Pod。新节点加入或标签变化时，控制器会重新计算覆盖范围。默认级联删除控制器会清理其 Pod，孤儿删除是例外。

## 2. 典型使用场景 {/* #典型使用场景 */}

DaemonSet 适用于需要在每个节点上运行系统级服务的场景。常见用例如下：

- 存储服务：如在每个节点上运行分布式存储守护进程（glusterd、ceph）
- 日志收集：如 fluentd、filebeat、logstash 等日志代理
- 监控代理：如 [Prometheus Node Exporter](https://github.com/prometheus/node_exporter)、collectd、Datadog Agent、New Relic Agent
- 网络组件：如 CNI 网络插件或网络代理

## 3. DaemonSet 配置规范 {/* #daemonset-配置规范 */}

DaemonSet 资源定义包含必需字段和可选字段，合理配置可满足不同节点管理需求。

### 3.1 基本结构 {/* #基本结构 */}

- `apiVersion`：API 版本
- `kind`：资源类型
- `metadata`：元数据信息
- `spec`：规格定义

### 3.2 Pod 模板配置 {/* #pod-模板配置 */}

`.spec.template` 是 DaemonSet 的核心配置，定义要创建的 Pod 模板：

- Pod 模板与标准 Pod 规范相同，但不需要 `apiVersion` 和 `kind`
- 必须指定适当的标签以便选择器匹配
- `restartPolicy` 必须设置为 `Always`（默认值）

### 3.3 Pod 选择器 {/* #pod-选择器 */}

`.spec.selector` 用于选择管理的 Pod，支持 matchLabels 和 matchExpressions 两种方式。选择器必须与 Pod 模板的标签匹配，否则 API 会拒绝创建。

### 3.4 节点选择 {/* #节点选择 */}

可通过以下方式限制 Pod 运行的节点：

- `nodeSelector`：基于节点标签选择
- `nodeAffinity`：更灵活的节点亲和性规则
- `tolerations`：容忍节点污点

如果未指定节点选择条件，DaemonSet 默认在所有节点上创建 Pod。

## 4. 调度机制 {/* #调度机制 */}

### 4.1 控制器选定节点后，谁完成绑定

以一台新加的 GPU 节点为例。控制器发现其标签匹配采集器模板，先创建一份只允许去该节点的 Pod。通常由 kube-scheduler 检查资源、端口等约束，再完成绑定；绑定后才看到 `spec.nodeName`。这与直接在模板里写死 nodeName 不同。

```bash
kubectl -n monitoring get ds gpu-agent -o jsonpath='{.spec.template.spec.nodeSelector}{"\n"}'
kubectl -n monitoring get pod gpu-agent-abc -o json |
  jq '{bound:.spec.nodeName,affinity:.spec.affinity.nodeAffinity,
       scheduled:[.status.conditions[]? | select(.type=="PodScheduled")]}'
```

[DaemonSet 控制器](https://kubernetes.io/docs/concepts/workloads/controllers/daemonset/)评估原模板的节点亲和性后，会在创建出的 Pod 上写入匹配目标节点名的亲和性。若其中 `matchFields` 指向 gpu-07，而 bound 仍为空，先看调度事件；其他机器空闲也无法替 gpu-07 补上这份采集能力。

如果没有对应 Pod，先区分节点是否在目标集合内、控制器创建是否被配额或准入拒绝。已绑定但未就绪才继续查镜像、设备目录、权限和探针。

### 4.2 污点和容忍 {/* #污点和容忍 */}

DaemonSet Pod 自动添加以下容忍配置：

| 污点键                                 | Effect         |
|----------------------------------------|---------------|
| node.kubernetes.io/not-ready           | NoExecute     |
| node.kubernetes.io/unreachable         | NoExecute     |
| node.kubernetes.io/disk-pressure       | NoSchedule    |
| node.kubernetes.io/memory-pressure     | NoSchedule    |
| node.kubernetes.io/unschedulable       | NoSchedule    |
| node.kubernetes.io/pid-pressure        | NoSchedule    |
| node.kubernetes.io/network-unavailable（仅 hostNetwork） | NoSchedule |

容忍某个污点只是去掉对应的排斥条件。自定义污点仍需单独匹配；节点被 cordon 后也可能出现新建的守护 Pod。

## 5. 通信模式 {/* #通信模式 */}

DaemonSet Pod 的通信模式多样，常见方式如下：

- Push 模式：Pod 主动向外部服务推送数据（如监控指标）
- NodeIP + 固定端口：通过 `hostNetwork: true` 或 `hostPort`，结合节点 IP 和端口访问服务
- DNS 发现：通过 Headless Service 进行 DNS 查询，获取所有 Pod 的 IP
- Service 负载均衡：通过普通 Service 随机访问某节点上的 Pod（无法指定特定节点）

## 6. 更新和维护 {/* #更新和维护 */}

DaemonSet 支持多种更新与维护策略，便于系统级服务的平滑升级。

### 6.1 滚动更新 {/* #滚动更新 */}

Kubernetes 1.6+ 支持 DaemonSet 滚动更新：

```yaml
spec:
  updateStrategy:
    type: RollingUpdate
    rollingUpdate:
      maxUnavailable: 1
```

### 6.2 更新触发条件 {/* #更新触发条件 */}

修改模板会生成新修订，RollingUpdate 会推进替换，OnDelete 则等待旧 Pod 被移除后再用新模板补齐。节点标签改变可能让节点加入或退出覆盖集合，不等于发布新模板。`apps/v1` 的 `spec.selector` 创建后不可变。

### 6.3 手动管理 {/* #手动管理 */}

可通过 `--cascade=orphan` 选项删除 DaemonSet 但保留 Pod，便于后续手动管理。

### 6.4 所有节点都可用，为什么新代理上不去

假设 6 台节点都被旧版代理覆盖，模板显式请求独占同一个 TCP hostPort。更新时设置 `maxSurge: 1`、`maxUnavailable: 0`，想先启动新代理再停旧代理。

```bash
kubectl -n monitoring get ds gpu-agent -o custom-columns='WANT:.status.desiredNumberScheduled,HAVE:.status.currentNumberScheduled,NEW:.status.updatedNumberScheduled,AVAIL:.status.numberAvailable,MISS:.status.numberMisscheduled'
kubectl -n monitoring get pods -l app=gpu-agent -o wide
kubectl -n monitoring describe pod gpu-agent-new
```

```text
WANT   HAVE   NEW   AVAIL   MISS
6      6      0     6       0
新 Pod 事件摘要：目标节点没有所请求的空闲端口
```

这些是示意的**节点覆盖数**，不是容器总数。旧代理仍可用，调度器又不能把请求相同宿主端口的新 Pod 绑定到目标节点。`MISS=0` 只说明没有不该运行却运行了代理的节点，不证明每个新 Pod 都能绑定。

**问题：** 改成 `maxSurge: 2` 会解除冲突吗？

**答案：** 不会。每个目标节点都有同样的端口冲突。能容忍短暂空窗的代理可评估逐节点先退旧再建新；不能中断的组件要先设计可并存的监听或交接方式。即使没有声明 hostPort，若进程都在 hostNetwork 上绑定同一端口，故障也可能后移到进程启动阶段。对照 [DaemonSet 状态和更新预算](https://kubernetes.io/docs/reference/kubernetes-api/apps/daemon-set-v1/)。

### 6.5 节点正常，为什么新增节点连代理 Pod 都没有

假设现有 6 台都有代理，新增第 7 台，DaemonSet 期望数变成 7，实际仍是 6。之前模板用 `hostPath` 读取宿主日志，后来命名空间开始执行 Baseline。旧 Pod 不会被自动移走；新增节点需要创建新 Pod，才暴露不符合要求的模板。

```bash
kubectl -n monitoring get events --field-selector involvedObject.kind=DaemonSet,involvedObject.name=gpu-agent,reason=FailedCreate
kubectl get namespace monitoring --show-labels
```

这次应查 DaemonSet 自己的事件，不是 ReplicaSet。若提示 `hostPath` 违规，即使改成只读仍然是宿主卷。与上节对比，端口冲突的示例已经有可查询的 Pod；准入拒绝则没有新的 Pod 对象。若期望数根本没变，先检查节点选择和污点等条件。

先判断能否改成不依赖宿主路径的采集方式。确有宿主需求的节点组件，应划分专用权限边界、限制发布主体和可用路径，同时核对其他验证器；不能为整个业务空间放开限制。详见[命名空间策略与豁免](../security/cluster/13-Pod安全准入与CEL校验.md)。

## 7. 最佳实践 {/* #最佳实践 */}

- 为 DaemonSet Pod 设置适当的资源请求和限制：

  ```yaml
  resources:
    requests:
      memory: "64Mi"
      cpu: "250m"
    limits:
      memory: "128Mi"
      cpu: "500m"
  ```

- 普通代理优先使用非特权的容器安全上下文。`hostNetwork`、`hostPID` 是 Pod spec 字段，不属于 securityContext。确需主机访问时逐项核对权限与隔离风险，不默认开启。

  ```yaml
  securityContext:
    allowPrivilegeEscalation: false
    capabilities:
      drop: ["ALL"]
  ```

- 配置存活探针和就绪探针，提升服务可用性：

  ```yaml
  livenessProbe:
    httpGet:
      path: /health
      port: 8080
    initialDelaySeconds: 30
  readinessProbe:
    httpGet:
      path: /ready
      port: 8080
    initialDelaySeconds: 5
  ```

## 8. 与其他控制器的比较 {/* #与其他控制器的比较 */}

下表对比了 DaemonSet 与其他常见控制器的适用场景和特性。

| 控制器类型      | 主要特性                   | 适用场景           |
|----------------|----------------------------|--------------------|
| DaemonSet      | 每节点一个 Pod，节点覆盖    | 系统级守护进程     |
| Deployment     | 指定副本数，高可用与分担    | 无状态服务         |
| StaticPod      | kubelet 直接管理，配置简单  | 特殊场景、功能有限 |
| Job/CronJob    | 一次性/定时任务             | 批处理、定时任务   |

## 9. 总结 {/* #总结 */}

DaemonSet 控制器为 Kubernetes 提供了节点级服务的自动化部署能力，适用于日志收集、监控、网络等系统级场景。合理配置和管理 DaemonSet，有助于提升集群的可观测性、可维护性和基础设施弹性。
