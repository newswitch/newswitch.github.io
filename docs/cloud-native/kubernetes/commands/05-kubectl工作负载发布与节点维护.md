---
title: "kubectl rollout、scale、autoscale、cordon 与 drain：发布和节点维护"
sidebar_label: "05. kubectl rollout、scale、autoscale、cordon 与 drain：发布和节点维护"
sidebar_position: 5
description: "掌握 Deployment 发布历史与回滚、手动和自动扩缩容，以及 Cordon、Drain、Uncordon 的驱逐语义和维护验收。"
tags: [Kubernetes, kubectl, rollout, drain, 发布, 节点维护]
---

# kubectl rollout、scale、autoscale、cordon 与 drain：发布和节点维护

发布操作改变工作负载，节点维护则改变调度与驱逐。两者都需要同时观察控制器、Pod、PDB、容量和业务 SLI，不能只以命令退出码为成功标准。

## 1. rollout `[R/W]`

```bash
kubectl rollout status deployment/inference -n ai-prod --timeout=10m
kubectl rollout history deployment/inference -n ai-prod
kubectl rollout history deployment/inference -n ai-prod --revision=12
kubectl rollout pause deployment/inference -n ai-prod
kubectl rollout resume deployment/inference -n ai-prod
kubectl rollout restart deployment/inference -n ai-prod
kubectl rollout undo deployment/inference -n ai-prod --to-revision=11
```

子命令包括 `status`、`history`、`pause`、`resume`、`restart`、`undo`。History 是否保留取决于 `revisionHistoryLimit`；回滚还可能引用已被 Registry 删除的镜像。`restart` 通过修改 Pod Template Annotation 触发新 Revision，不是重启现有容器。

例如 `rollout status` 完成时可能显示如下示意文本：

```text
deployment "inference" successfully rolled out
```

它证明控制器观察到相应发布完成条件，不证明数据库迁移、模型生成质量或真实请求 SLO 正确。`history` 的 Revision 标识 Pod Template 历史，也不包含任意外部 Secret/数据库状态的完整快照。

### 1.1 流水线发布的是第 12 版，等到的却是第 13 版

假设流水线 A 发布模板 v12 后开始等待，流水线 B 随即提交 v13。默认的 [rollout status](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_rollout/kubectl_rollout_status/) 会继续观察最新发布。A 得到成功退出码，并不能证明 v12 曾经完整上线。

```bash
kubectl -n ai-prod rollout history deployment/inference --revision=12
kubectl -n ai-prod rollout status deployment/inference --revision=12 --timeout=5m
kubectl -n ai-prod get deploy inference -o json |
  jq '{uid:.metadata.uid, generation:.metadata.generation,
       observed:.status.observedGeneration,
       revision:.metadata.annotations["deployment.kubernetes.io/revision"],
       images:[.spec.template.spec.containers[].image]}'
```

12 是示例中的目标修订号，不是 generation。应先关联本次提交的模板、镜像摘要和控制器生成的修订号，确认对象 UID 没变，再固定修订号等待。若已被覆盖，停止本次验收；不要自动执行 undo，把另一个发布也撤掉。客户端的五分钟超时只结束观察，不会暂停控制器。

## 2. scale 与 autoscale `[W]`

```bash
kubectl scale deployment/inference -n ai-prod --replicas=8
kubectl scale deployment/inference -n ai-prod --current-replicas=4 --replicas=8
kubectl autoscale deployment/inference -n ai-prod --min=4 --max=20 --cpu=70%
```

`--current-replicas` 和 `--resource-version` 可做前置条件，降低覆盖并发变更风险。HPA 存在时手工修改 Replicas 可能很快被控制器改回；复杂指标和行为策略应使用声明式 HPA Manifest，而不是只靠命令生成。

### 2.1 同一个 70，为什么扩容方向相反

[新版 autoscale](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_autoscale/) 中，`--cpu=70%` 是相对于 CPU request 的平均利用率，`--cpu=70m` 是每个 Pod 的平均用量目标；v1.38 客户端把不带单位的 `70` 也解释为 70m。旧版可能提供 `--cpu-percent`，务必先读本机 `kubectl autoscale --help`。

设 4 个就绪副本各请求 500m、各使用 140m。忽略容差、缺失样本、稳定窗口与速率限制：

- 70% 目标：当前利用率 28%，原始建议 `ceil(4 × 28 / 70) = 2`，再被最小值限制为 4。
- 70m 目标：原始建议 `ceil(4 × 140 / 70) = 8`。

用 `kubectl -n ai-prod get hpa inference -o yaml` 对照 `spec.metrics` 中的 Utilization 或 AverageValue、`status.currentMetrics` 与 `status.desiredReplicas`。本节开头的两条 scale 命令是备选写法；第一条若把目标改成了 8，第二条要求目标仍为 4 的检查就不会通过。

## 3. cordon、drain、uncordon

### 3.1 预检：哪些 Pod 会被影响

```bash
kubectl get node gpu-01
kubectl get pods -A --field-selector spec.nodeName=gpu-01 -o wide
kubectl get pdb -A
```

确认集群上下文、节点身份、数据去向和权限后，可单独向服务端发起预演。它需要相应的变更权限，但不持久化这次变更。不是只读权限下的普通查询，也不会实际创建替代副本来验证调度。

```bash
kubectl drain gpu-01 --ignore-daemonsets --dry-run=server
```

### 3.2 变更：先停止接收新任务，再排空

以下是获批后分步执行的写操作。先用 `kubectl cordon gpu-01` 设置 `spec.unschedulable=true`，已有 Pod 仍运行。再读 `kubectl get node gpu-01`，显示 `Ready,SchedulingDisabled` 并不矛盾，前者是就绪条件，后者反映了调度限制。DaemonSet、直接指定 `nodeName` 等路径不能由此保证隔离。

确认剩余容量、预算和检查点后，才考虑下一步：

```bash
kubectl drain gpu-01 --ignore-daemonsets --timeout=30m
```

`drain` 本身也会先标记节点不可调度。服务器支持时默认使用 Eviction API；忽略 DaemonSet 不会把其 Pod 清走，静态 Pod 的镜像对象也不是普通可驱逐副本。这里保留各 Pod 自己的终止宽限期，不默认同意丢弃本地数据。

### 3.3 恢复：超时不等于回滚

若排到一半超时，已经获准的驱逐不会撤销。先查节点是否仍被隔离、哪些副本还在终止、替代副本在哪、[预算还剩多少](../pods-workloads/08-Pod中断预算.md)。有状态服务还要确认旧写入者和卷的状态。不能因为命令退出就直接断电。

**只有机器要继续留在池中且验收通过时**，才用 `kubectl uncordon gpu-01` 恢复调度，并核对 `spec.unschedulable` 不再为真。还要看 Ready、污点、网络、设备和实际分配情况。恢复调度不回迁原 Pod，也不负责清除其他控制器施加的隔离。准备永久移除的机器不应在释放前重新开放。

## 4. Drain 参数与风险 `[D]`

| 参数 | 语义与风险 |
|---|---|
| `--ignore-daemonsets` | 忽略 DaemonSet Pod；通常必需，但 Pod 仍留在节点 |
| `--delete-emptydir-data` | 允许驱逐使用 emptyDir 的 Pod，本地数据会丢失 |
| `--force` | 允许处理没有 Controller 的 Pod，不等于忽略 PDB |
| `--disable-eviction` | 改用 Delete，可能绕过 PDB，风险高 |
| `--pod-selector` | 只选择部分 Pod，可能不形成真正空节点 |
| `--skip-wait-for-delete-timeout` | 跳过长期 Terminating Pod 的等待 |
| `--grace-period` | 覆盖 Pod Grace Period；过短可能损坏状态 |
| `--timeout` | 整个 Drain 的等待上限 |

GPU 训练节点还要处理 Checkpoint、Gang/Queue、Local PV、HostPath、RDMA 设备、MIG 切分和 Device Plugin。单纯 Drain 不保证分布式任务能安全恢复。

## 5. 维护前检查

```bash
kubectl get pod -A --field-selector spec.nodeName=gpu-01 -o wide
kubectl get pdb -A
kubectl describe node gpu-01
kubectl get pv,pvc -A
kubectl auth can-i create pods --subresource=eviction -n ai-prod
```

确认替代容量、PDB、单副本、有状态工作负载、Local Storage、维护窗口和回滚。对于控制面节点，还需保证 etcd Quorum 和 API Server 可用副本。

### 5.1 分别预演两台节点都通过，能一起排空吗

同一服务在 A、B、C 各有一个健康副本，PDB 要求 `minAvailable: 2`，当前 `disruptionsAllowed: 1`。A、B 的独立预演都看不到另一台未来的实际驱逐。预演不预留预算；第一个实际驱逐获准后，第二个可能收到 429 并等待。

```bash
kubectl -n ai-prod get pdb -o custom-columns='NAME:.metadata.name,OK:.status.currentHealthy,MIN:.status.desiredHealthy,ALLOW:.status.disruptionsAllowed'
kubectl -n ai-prod get pod -l app=inference -o wide
```

**问题：** 如果 A 上的替代副本因 GPU 规格不足一直 Pending，B 的维护会怎样？

**答案：** 假定没有其他副本补足健康数，B 就没有新的中断预算。先看替代 Pod 的调度事件与可用卡型。`--force` 不提供额外预算，绕过驱逐也不会创造容量。上面的权限检查只覆盖 ai-prod，维护整台节点还要核对其他命名空间、Node 修改权限和不可移动的工作负载。参见[安全排空节点](https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/)。

### 5.2 排空工具没有拦住，数据就能跟着走吗

```bash
kubectl get pods -A --field-selector spec.nodeName=gpu-01 -o json | jq '
  .items[] | {ns:.metadata.namespace, name:.metadata.name,
  owner:[.metadata.ownerReferences[]?.kind],
  volumes:[.spec.volumes[]? | {name, local:has("emptyDir"),
    host:has("hostPath"), pvc:.persistentVolumeClaim.claimName}]}'
```

| 读到的线索 | 换一台节点的后果 | 排空前要明确 |
|---|---|---|
| `emptyDir` | 旧 Pod 移除后数据丢失，内存介质也一样 | 是可重新生成的缓存，还是唯一一份未上传的结果 |
| `hostPath` | 新机器同名路径可能为空，甚至内容不同 | 路径由谁准备，有无机器外副本 |
| PVC 绑定 Local PV | 盘还在原机，节点亲和性可能阻止替代 Pod 换机 | 看 PV 的 `local` 与 `nodeAffinity`，确认复制或恢复方案 |
| PVC 绑定远端卷 | 可能受可用区、挂载模式和旧附件限制 | 查允许拓扑、实际挂载与存储端状态 |

`--delete-emptydir-data` 仅表示接受相应的数据损失。它不会复制上述任何数据。自动缩容控制器可能在发起驱逐前就因迁移不可行而拒绝选中这台节点；手工排空不一定做同样的模拟。

## 6. 发布/维护验收

观察 Generation/ObservedGeneration、Updated/Available/Unavailable Replicas、Pod Ready/Restart、调度事件、业务延迟错误率、GPU/网络/存储容量。节点恢复后检查 Ready、Runtime、CNI/CSI/Device Plugin、时间同步和关键 DaemonSet，再 Uncordon。

## 7. 常见失败

| 现象 | 排查 |
|---|---|
| rollout 卡住 | ProgressDeadline、探针、配额、镜像、调度与更新预算；PDB 不直接限制 Deployment 的滚动更新 |
| undo 后仍失败 | Revision Manifest 本身、镜像是否存在、外部配置/Schema 是否兼容 |
| scale 被改回 | HPA、Operator、GitOps 或其他 Field Manager |
| drain 被 PDB 阻止 | 先恢复副本/容量或经审批调整 PDB，不要默认绕过 |
| Pod 长期 Terminating | Finalizer、PreStop、Volume、kubelet/节点连通性 |
| Uncordon 后无 Pod | 调度器按当前约束决策，不承诺回迁 |

## 8. 掌握标准

能从 Revision 和 Pod Template 解释一次发布；能安全回滚并验证业务；能说明 Scale 与 HPA 的所有权；能在节点维护前识别 PDB、Local Data、单副本和 GPU 分布式任务风险。

## 9. 官方参考 {/* #官方参考 */}

- [kubectl rollout](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_rollout/)
- [kubectl scale](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_scale/)
- [cordon](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_cordon/)、[drain](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_drain/)、[uncordon](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_uncordon/)
- [Safely Drain a Node](https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/)
