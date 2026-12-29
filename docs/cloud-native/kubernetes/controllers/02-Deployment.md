---
title: "Deployment"
sidebar_label: "02. Deployment"
sidebar_position: 2
description: "Deployment 为 Pod 和 ReplicaSet 提供了声明式的部署方案，支持滚动更新、扩缩容、暂停恢复等操作，是 Kubernetes 中管理无状态应用的核心控制器。"
tags: [Kubernetes, 控制器, 学习路线]
---

# Deployment

> Deployment 控制器为 Kubernetes 无状态应用提供了声明式部署、弹性伸缩与高可用保障，是现代云原生架构的核心基石。

## 1. 概述 {/* #概述 */}

Deployment 为 Pod 和 ReplicaSet 提供了声明式定义（declarative）方法，用来替代以前的 ReplicationController 来方便地管理应用。它是 Kubernetes 中管理无状态应用的核心控制器。

### 1.1 主要功能 {/* #主要功能 */}

Deployment 支持多种核心功能，便于高效管理应用生命周期：

- **创建管理**：定义 Deployment 来创建 Pod 和 ReplicaSet
- **滚动更新**：支持应用的滚动升级和回滚
- **弹性伸缩**：支持应用的扩容和缩容
- **暂停控制**：可以暂停和继续 Deployment 的部署过程

### 1.2 快速示例 {/* #快速示例 */}

以下是一个简单的 nginx 应用 Deployment 配置示例：

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: nginx-deployment
spec:
  replicas: 3
  selector:
    matchLabels:
      app: nginx
  template:
    metadata:
      labels:
        app: nginx
    spec:
      containers:
      - name: nginx
        image: nginx:1.20
        ports:
        - containerPort: 80
```

### 1.3 常用操作命令 {/* #常用操作命令 */}

以下是独立操作示例，不要连续执行。示例中的旧镜像标签仅用于区分模板，真实发布应选受维护且已验证的镜像摘要。CPU 利用率模式还要求配置 CPU request 和资源指标，见第 13 节与[自动扩缩容参数](../commands/05-kubectl工作负载发布与节点维护.md)。

```bash
# 扩容应用
kubectl scale deployment nginx-deployment --replicas 10

# 设置自动扩缩容
kubectl autoscale deployment nginx-deployment --min=10 --max=15 --cpu=80%

# 更新镜像
kubectl set image deployment/nginx-deployment nginx=nginx:1.21

# 回滚到上一版本
kubectl rollout undo deployment/nginx-deployment
```

## 2. 架构图解 {/* #架构图解 */}

下图展示了 Deployment 控制器的核心架构与资源关系。

![Kubernetes Deployment Cheatsheet](/images/k8s/controllers/deployment/deployment-cheatsheet.webp)

## 3. 核心概念 {/* #核心概念 */}

Deployment 通过声明式更新能力，自动管理 Pod 和 ReplicaSet 的生命周期。只需描述期望的目标状态，Deployment Controller 会自动驱动实际状态向目标状态收敛。

| 场景         | 说明                                   |
|--------------|----------------------------------------|
| 应用部署     | 创建 ReplicaSet，后台自动创建 Pod      |
| 滚动更新     | 更新 PodTemplateSpec 触发新版本部署    |
| 版本回滚     | 回滚到历史稳定版本                     |
| 应用扩缩容   | 动态调整副本数以应对负载变化           |
| 部署控制     | 支持暂停、恢复、批量修改               |
| 状态监控     | 监控部署进度与健康状态                 |
| 历史清理     | 清理旧 ReplicaSet，节省资源            |

**注意**：不要手动管理由 Deployment 创建的 ReplicaSet，否则会与 Deployment Controller 产生冲突。

## 4. 创建 Deployment {/* #创建-deployment */}

### 4.1 基本创建 {/* #基本创建 */}

使用 kubectl 创建 Deployment：

```bash
kubectl create -f nginx-deployment.yaml
```

不要依赖旧版 `--record`。将非敏感的提交号写入发布清单的变更说明注解 `kubernetes.io/change-cause`，结合镜像摘要和发布记录追溯。单改 Deployment 顶层注解不产生新的 Pod 模板修订。

### 4.2 查看状态 {/* #查看状态 */}

创建后可通过以下命令查看 Deployment 状态：

```bash
kubectl get deployments
kubectl get rs
kubectl get pods --show-labels
```

Deployment 状态字段说明：

| 字段         | 含义                         |
|--------------|------------------------------|
| READY | `status.readyReplicas` / `spec.replicas`，就绪数与目标数 |
| UP-TO-DATE | `status.updatedReplicas`，符合当前模板的副本数 |
| AVAILABLE | `status.availableReplicas`，已满足可用时间的副本数 |

下一节的 DESIRED、CURRENT 是 ReplicaSet 表格的列。Deployment 的 `status.replicas` 统计其管理的非终止副本，滚动期间可大于目标数。

### 4.3 查看关联资源 {/* #查看关联资源 */}

查看 ReplicaSet：

```bash
kubectl get rs
NAME                          DESIRED   CURRENT   READY   AGE
nginx-deployment-2035384211   3         3         3       18s
```

查看 Pod：

```bash
kubectl get pods --show-labels
NAME                                READY   STATUS    RESTARTS   AGE   LABELS
nginx-deployment-2035384211-7ci7o   1/1     Running   0          18s   app=nginx,pod-template-hash=2035384211
nginx-deployment-2035384211-kzszj   1/1     Running   0          18s   app=nginx,pod-template-hash=2035384211
nginx-deployment-2035384211-qqcnn   1/1     Running   0          18s   app=nginx,pod-template-hash=2035384211
```

### 4.4 Pod Template Hash 标签 {/* #pod-template-hash-标签 */}

Deployment Controller 会自动为 Pod 添加 `pod-template-hash` 标签，用于区分不同版本的 ReplicaSet 管理的 Pod，避免冲突。

## 5. 更新 Deployment {/* #更新-deployment */}

### 5.1 触发更新 {/* #触发更新 */}

只有当 Deployment 的 Pod template（`.spec.template`）发生变更（如标签、镜像等）时，才会触发滚动更新（rollout）。

### 5.2 镜像更新 {/* #镜像更新 */}

更新 nginx 镜像版本：

```bash
kubectl set image deployment/nginx-deployment nginx=nginx:1.21
```

或通过编辑方式：

```bash
kubectl edit deployment/nginx-deployment
```

### 5.3 监控更新状态 {/* #监控更新状态 */}

查看 rollout 状态：

```bash
kubectl rollout status deployment/nginx-deployment
```

### 5.4 滚动更新过程 {/* #滚动更新过程 */}

默认策略 RollingUpdate 让控制器在可用性和额外资源之间取舍。下面按默认值计算，假设原副本都健康，未暂停发布：

- `maxUnavailable` 默认 25%，按目标数向下取整；3 个副本时是 0。
- `maxSurge` 默认 25%，向上取整；3 个副本时是 1。

所以先创建第 4 个 Pod，等新副本可用再缩旧组。若 3 个旧 Pod 各占一张卡，只有 3 张卡且不能共享，第四个 Pod 会因无卡而 Pending，旧组又不能先减。可以补临时容量，或确认两个副本能扛住流量后再调整更新预算。要同时评估仍在退出的 Pod；它们可能尚未释放显存，资源峰值不能简单按 4 个副本封顶。

查看更新过程中的 ReplicaSet 变化：

```bash
kubectl get rs
NAME                          DESIRED   CURRENT   READY   AGE
nginx-deployment-1564180365   3         3         3       6s
nginx-deployment-2035384211   0         0         0       36s
```

## 6. Rollover（并行滚动更新） {/* #rollover并行滚动更新 */}

未暂停的 Deployment 再次修改模板时，控制器会为最新模板创建或复用匹配的 ReplicaSet；上一次未完成的版本也成为旧组，按预算缩容，并非立即杀掉所有中间版本的进程。

## 7. Label Selector 更新 {/* #label-selector-更新 */}

`apps/v1` 的 `spec.selector` 在创建后不可变。需要调整选择范围时，先用互不重叠的标签创建新控制器；等新端点可用再切换 Service，保留可回退的旧组。若旧组选择 `app=nginx`，只给新组额外加 `version=v2` 仍会被旧选择器选中。

## 8. 版本回滚 {/* #版本回滚 */}

### 8.1 回滚场景与操作 {/* #回滚场景与操作 */}

当部署出现问题时，可通过以下命令回滚：

```bash
kubectl rollout undo deployment/nginx-deployment
kubectl rollout undo deployment/nginx-deployment --to-revision=2
```

查看历史版本：

```bash
kubectl rollout history deployment/nginx-deployment
kubectl rollout history deployment/nginx-deployment --revision=2
```

通过 `.spec.revisionHistoryLimit` 控制历史版本保留数量：

```yaml
spec:
  revisionHistoryLimit: 10
```

设置为 0 则不保留历史版本，但会失去回滚能力。

## 9. 扩缩容操作 {/* #扩缩容操作 */}

### 9.1 手动扩缩容 {/* #手动扩缩容 */}

扩容到 10 个副本：

```bash
kubectl scale deployment nginx-deployment --replicas 10
```

### 9.2 自动扩缩容 {/* #自动扩缩容 */}

设置基于 CPU 使用率的自动扩缩容：

```bash
kubectl autoscale deployment nginx-deployment --min=10 --max=15 --cpu=80%
```

删除自动扩缩容：

```bash
kubectl get hpa
kubectl delete hpa nginx-deployment
```

### 9.3 比例扩容 {/* #比例扩容 */}

滚动更新期间扩容，Deployment Controller 会按比例在新旧 ReplicaSet 之间分配新增副本，降低风险。

例如：

- 当前有 10 个副本，maxSurge=3，maxUnavailable=2
- 如果此时扩容到 15 个副本，控制器会综合活跃组的规模、滚动预算和取整结果分配新增副本，并非保证每组平均增加。

## 10. 暂停和恢复 {/* #暂停和恢复 */}

### 10.1 暂停 Deployment {/* #暂停-deployment */}

在需要进行多次修改时，可以先暂停 Deployment：

```bash
kubectl rollout pause deployment/nginx-deployment
```

### 10.2 进行修改 {/* #进行修改 */}

暂停期间可以进行多次修改而不触发滚动更新：

```bash
# 更新镜像
kubectl set image deployment/nginx-deployment nginx=nginx:1.21

# 更新资源限制
kubectl set resources deployment nginx-deployment -c=nginx --limits=cpu=200m,memory=512Mi
```

### 10.3 恢复 Deployment {/* #恢复-deployment */}

完成所有修改后恢复 Deployment：

```bash
kubectl rollout resume deployment/nginx-deployment
```

恢复后会一次性应用所有修改，触发一次滚动更新。

## 11. Deployment 状态 {/* #deployment-状态 */}

### 11.1 进行中（Progressing） {/* #进行中progressing */}

当 Deployment 执行以下任务之一时标记为 *progressing* 状态：

- 正在创建新的 ReplicaSet
- 正在扩容已有的 ReplicaSet
- 正在缩容已有的 ReplicaSet
- 有新的可用 Pod 出现

### 11.2 如何判断发布完成 {/* #完成complete */}

这里的完成是对滚动进度的判断，不是 Job 那样的 `Complete=True` 条件。先确认 `observedGeneration` 已跟上目标代次，再检查：

- 可用副本数等于或超过期望副本数
- 所有副本都已更新到指定版本
- 没有旧组的活跃副本；仍在执行退出清理的 Pod 需另查

检查完成状态：

```bash
kubectl rollout status deployment/nginx-deployment
deployment "nginx-deployment" successfully rolled out
echo $?  # 返回 0 表示成功
```

### 11.3 发布停滞的原因 {/* #失败failed */}

Deployment 可能因为以下原因失败：

- 无效的镜像引用
- 健康检查失败
- 镜像拉取错误
- 权限不足
- 资源限制
- 应用配置错误

### 11.4 进度超时 {/* #进度超时 */}

设置进度超时时间：

```bash
kubectl patch deployment/nginx-deployment -p '{"spec":{"progressDeadlineSeconds":600}}'
```

默认进度期限是 600 秒，设置时必须大于 `minReadySeconds`。长时间没有进展时，控制器报告 `Progressing=False, reason=ProgressDeadlineExceeded`，仍会继续调谐，不自动执行回滚。暂停期间不评估进度。

### 11.5 有三个可用副本，为什么发布仍然超时

```bash
kubectl get deploy nginx-deployment -o json |
  jq '{g:.metadata.generation,seen:.status.observedGeneration,
       target:.spec.replicas,updated:.status.updatedReplicas,
       ready:.status.readyReplicas,available:.status.availableReplicas,
       conditions:[.status.conditions[] | [.type,.status,.reason]]}'
kubectl get rs -l app=nginx
kubectl get pods -l app=nginx -L pod-template-hash
```

设控制器已观察到第 9 代，目标为 3，以下是从连续观测中抽出的两行示意：

```text
g  seen  updated  ready  available  Available  Progressing
9  9     1        3      3          True       True
9  9     1        3      3          True       False (ProgressDeadlineExceeded)
```

**问题：** 哪一列能证明新版本可以接流量？

**答案：** 单独哪一列都不能。三个可用副本可能全是旧组；updated 只说明新模板已用上。先用哈希找到新组，再查它的调度事件、容器状态与探针。即使刚 Ready，若 `minReadySeconds=30`，还要稳定就绪 30 秒才计入可用。若 seen 落后于 g，先查控制器是否看到了本次变更。最后核对端点和实际响应中的版本。参见 [Deployment API](https://kubernetes.io/docs/reference/kubernetes-api/apps/deployment-v1/)。

## 12. 高级用例 {/* #高级用例 */}

### 12.1 金丝雀发布 {/* #金丝雀发布 */}

通过多个 Deployment 实现金丝雀发布：

```yaml
# 稳定版本
apiVersion: apps/v1
kind: Deployment
metadata:
  name: nginx-stable
spec:
  replicas: 9
  selector:
    matchLabels:
      app: nginx
      version: stable
  template:
    metadata:
      labels:
        app: nginx
        version: stable
    spec:
      containers:
      - name: nginx
        image: nginx:1.20

---
# 金丝雀版本
apiVersion: apps/v1
kind: Deployment
metadata:
  name: nginx-canary
spec:
  replicas: 1
  selector:
    matchLabels:
      app: nginx
      version: canary
  template:
    metadata:
      labels:
        app: nginx
        version: canary
    spec:
      containers:
      - name: nginx
        image: nginx:1.21
```

## 13. Deployment Spec 详解 {/* #deployment-spec-详解 */}

### 13.1 必需字段 {/* #必需字段 */}

- `.spec.template`：Pod 模板，包含标签和容器定义，重启策略为 Always。
- `.spec.selector`：必填，必须匹配模板标签，不能创建后再变更。

### 13.2 可选字段 {/* #可选字段 */}

- `.spec.replicas`：期望 Pod 数量，默认 1
- `.spec.strategy`：更新策略，支持 `Recreate` 和 `RollingUpdate`
- `maxUnavailable`、`maxSurge`：滚动更新参数
- `progressDeadlineSeconds`、`minReadySeconds`、`revisionHistoryLimit`、`paused` 等高级配置

**完整配置示例：**

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: nginx-deployment
spec:
  replicas: 3
  selector:
    matchLabels:
      app: nginx
  template:
    metadata:
      labels:
        app: nginx
    spec:
      containers:
      - name: nginx
        image: nginx:1.20
        ports:
        - containerPort: 80
        resources:
          limits:
            cpu: 100m
            memory: 128Mi
          requests:
            cpu: 50m
            memory: 64Mi
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxUnavailable: 25%
      maxSurge: 25%
  progressDeadlineSeconds: 600
  minReadySeconds: 5
  revisionHistoryLimit: 10
```

## 14. 最佳实践 {/* #最佳实践 */}

- 为 Deployment 和 Pod 设置清晰、语义化的标签，避免选择器冲突
- 合理配置 CPU、内存 requests/limits，设置健康检查
- 保留发布清单、变更原因与可拉取的镜像，按恢复需要设置 `revisionHistoryLimit`
- 监控 Deployment 状态，建立自动告警和健康检查机制

## 15. 总结 {/* #总结 */}

Deployment 控制器为 Kubernetes 提供了声明式、自动化的无状态应用管理能力。通过合理配置和最佳实践，可实现高可用、弹性伸缩、平滑升级与快速回滚，助力云原生架构的持续演进。
