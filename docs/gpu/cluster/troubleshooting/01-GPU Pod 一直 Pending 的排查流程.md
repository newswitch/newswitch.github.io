---
title: "GPU Pod 一直 Pending 的排查流程"
sidebar_label: "01. GPU Pod 一直 Pending 的排查流程"
sidebar_position: 1
description: "Pod 处于 Pending，表示已被 API 接受，但一个或多个容器尚未创建并启动。可能是调度失败，也可能是镜像拉取、存储挂载、Sandbox 创建等后续阶段问题。先判断是否已分配到节点。"
tags: ["Kubernetes", "GPU", "排障", "Pending", "学习路线"]
date: 2026-07-22 16:00:00
categories: 云原生
---

# GPU Pod 一直 Pending 的排查流程

Pod 处于 `Pending`，表示已被 API 接受，但一个或多个容器尚未创建并启动。可能是调度失败，也可能是镜像拉取、存储挂载、Sandbox 创建等后续阶段问题。**先判断是否已分配到节点**。

GPU Pod 常见原因：GPU 不足、Device Plugin 异常、节点未暴露 `nvidia.com/gpu`、资源名写错、标签/污点不匹配、CPU/内存不足、Volcano 队列或 PodGroup 限制、镜像或 Runtime 异常。

前置：[GPU Pod 配置详解](../device-management/04-Kubernetes%20GPU%20Pod%20配置详解.md)、[Device Plugin](../device-management/01-Kubernetes%20如何识别和管理%20GPU.md)。

## 1. 总体流程

```text
Pod Pending
  ↓
查看 nodeName
  ├─ 为空 → 调度阶段：GPU / CPU / 内存 / 标签 / 污点 / 队列 / 亲和性
  └─ 已有 → 节点启动阶段：镜像 / Runtime / Device Plugin / 挂载 / Sandbox
```

## 2. 查看 Pod 状态

本文所有命令中的 `demo`、`infer-a`、`gpu-a`、组件 Pod 名、队列等均为示意值，请替换为实际查询对象。Pod 还未绑定时，`gpu-a` 是候选节点，不是已经选定的节点。

```bash
NS=demo
POD=infer-a

kubectl get pod "$POD" -n "$NS" -o wide
kubectl get pod "$POD" -n "$NS" \
  -o jsonpath='{.spec.nodeName}{"\n"}'
```

`nodeName` 为空，先查调度门控、调度事件和其他约束；有值只说明已指定节点，也可能是直接设置的。不能仅凭这个字段证明 kubelet 已准入或 GPU 已交付。

## 3. 查看 Events

```bash
kubectl describe pod "$POD" -n "$NS"

kubectl events -n "$NS" --for pod/"$POD" --types=Warning,Normal
```

常见：`FailedScheduling`、`Insufficient nvidia.com/gpu`、`Insufficient cpu/memory`、亲和/污点不匹配、`unbound immediate PersistentVolumeClaims`、`FailedCreatePodSandBox`、`ErrImagePull` / `ImagePullBackOff`。

### 3.1 哪一层写下了失败

以下是三个不同 Pod 的简化快照。不要把同名 Pod 重建前后的事件拼成一条时间线。

```text
A  node=-      PodScheduled=False  FailedScheduling  Insufficient nvidia.com/gpu
B  node=gpu-a  phase=Failed        TopologyAffinityError
C  node=gpu-b  phase=Pending       app.waiting=ContainerCreating
```

- A：调度器未找到满足条件的节点。先确认请求的资源名和每个候选节点的有效余量，不要从总空闲显存倒算能否调度。
- B：节点侧已经拒绝准入，Pod 甚至可能不再是 Pending。对照[NUMA 约束](../scheduling/12-GPU%20集群拓扑感知调度.md)和上层控制器新建的 Pod UID，不能期待原对象继续排队。
- C：这个等待原因不能区分卷、网络和设备。若有 DRA 请求，先对照[分配、准备与运行时事件](../dra/02-DRA%20集群安装与设备分配实践（v1.34+）.md)；普通插件则查设备选择、Allocate 返回和运行时错误。

## 4. 检查 GPU 资源声明

```bash
kubectl get pod "$POD" -n "$NS" -o yaml
```

正确写法（扩展设备应在 `limits`；仅设 `limits` 时会作为请求量；若同时设 `requests` 与 `limits` 则必须相等）：

```yaml
resources:
  limits:
    nvidia.com/gpu: 1
```

错误示例：只写 `requests` 不写 `limits`。资源名以集群实际暴露为准，也可能是 `nvidia.com/gpu.shared`、`hami.io/gpu`、`volcano.sh/vgpu-number` 等。

## 5. 检查节点是否暴露 GPU

```bash
kubectl get nodes \
  -o custom-columns='节点:.metadata.name,GPU容量:.status.capacity.nvidia\.com/gpu,GPU可分配:.status.allocatable.nvidia\.com/gpu'

NODE=gpu-a
kubectl describe node "$NODE"
```

先区分资源键缺失、键存在但为零、总量正常却没有余量。节点可能发布的是 MIG、共享资源或 DRA 库存。确认预期为传统整卡后，再查驱动、插件覆盖范围、注册与健康上报。见[四卡节点的可分配量变化](../../../cloud-native/kubernetes/ai-native/12-设备插件.md)。

## 6. 确认 GPU 是否已分完

```bash
kubectl describe node "$NODE"

key=nvidia.com/gpu
kubectl get pods -A --field-selector "spec.nodeName=$NODE" -o json |
  jq -r --arg key "$key" '
  .items[]
  | select(.status.phase != "Failed" and .status.phase != "Succeeded")
  | . as $pod
  | .spec.containers[]
  | (.resources.requests[$key] // .resources.limits[$key] // "0") as $q
  | select($q != "0")
  | [$pod.metadata.namespace,$pod.metadata.name,.name,$q] | @tsv'

# 无 jq 时
kubectl describe node "$NODE" | sed -n '/Allocated resources:/,/Events:/p'
```

事件 `Insufficient nvidia.com/gpu` 表示可分配不足，**不一定是** Device Plugin 故障。

### 6.1 为什么过滤了节点仍不宜直接求和

上面的明细只列普通应用容器，适合找到大户，不是调度器的完整资源核算。假设一个普通初始化容器申请 2 张整卡，完成后退出，随后主容器要 1 张。没有常驻初始化容器、其他资源变更或额外开销时，同一资源的有效请求取初始化峰值与并行应用之和的较大值，即 2；不是 3，也不是上面明细里的 1。初始化完成并不会让调度器把该 Pod 的有效请求自动改为 1。

若存在可重启的常驻初始化容器，还要计算它与各后继阶段的重叠。终止中的 Pod、调度器已假定但 API 尚未反映的分配，也可能使快照偏离实际判断。对照 [资源管理](https://kubernetes.io/docs/concepts/resource-management/effective-pod-requests-limits/)、节点汇总与事件；DRA 的显式 Claim 要另查，不能从上述列表推断空闲数。

## 7. 检查 Device Plugin

```bash
kubectl get pods -A -o wide | grep -Ei 'nvidia-device-plugin|gpu-operator'
kubectl logs -n gpu-system device-plugin-example --tail=300
kubectl get daemonset -A | grep -i nvidia
```

关注：NVML 初始化失败、驱动未加载、找不到 `libnvidia-ml.so`、设备发现失败、Runtime 配置错误。部署细节：[Device Plugin 部署与配置](../device-management/02-NVIDIA-Device-Plugin部署与配置.md)。

## 8. 检查节点驱动

```bash
ssh root@"$NODE"
nvidia-smi
ls -l /dev/nvidia*
lsmod | grep nvidia
dmesg -T | grep -Ei 'nvidia|nvrm|xid' | tail -100
```

宿主机 `nvidia-smi` 都失败时，先修驱动，不要继续纠结调度器。

## 9. 检查标签与亲和性

```bash
kubectl get pod "$POD" -n "$NS" -o yaml | grep -A30 -E 'nodeSelector:|affinity:'
kubectl get nodes --show-labels
kubectl get nodes -L nvidia.com/gpu.product,nvidia.com/gpu.present
```

常见错误：`nodeSelector` 写 `Tesla-T4`，实际标签是 `NVIDIA-T4`。

## 10. 检查 Taint / Toleration

```bash
kubectl describe node "$NODE" | grep -A5 Taints
kubectl get node "$NODE" -o jsonpath='{.spec.taints}{"\n"}'
```

Pod 需匹配容忍，例如：

```yaml
tolerations:
  - key: nvidia.com/gpu
    operator: Equal
    value: "true"
    effect: NoSchedule
```

未容忍的 `NoSchedule` 污点会挡住默认调度器。

## 11. 检查 CPU、内存与 PVC

GPU 空闲 ≠ 节点一定可调度。看 Pod 的 CPU/内存请求与节点剩余；常见事件：`Insufficient cpu/memory`、`Too many pods`。

```bash
kubectl get pvc -n "$NS"
kubectl describe pvc model-data -n "$NS"
```

`unbound immediate PersistentVolumeClaims` → 先修 PVC。

## 12. 检查 Volcano 等调度器

```bash
kubectl get pod "$POD" -n "$NS" \
  -o jsonpath='{.spec.schedulerName}{"\n"}'
```

若为 `volcano`：

```bash
kubectl get podgroup -A
kubectl get queue
kubectl describe podgroup train-group -n "$NS"
kubectl describe queue training
```

关注：队列资源、`minMember` / Gang、队列是否关闭、优先级与抢占。见：[Volcano GPU 调度器入门](../scheduling/04-Volcano%20GPU%20调度器入门.md)。

## 13. 已分配节点仍 Pending

```bash
kubectl describe pod "$POD" -n "$NS"
journalctl -u kubelet -n 300 --no-pager
journalctl -u containerd -n 300 --no-pager
```

常见：镜像拉取失败、NVIDIA Runtime 未配置、`FailedCreatePodSandBox`、CNI / PVC / 设备挂载失败。链路：[Pod 如何使用上 GPU](../device-management/03-Pod如何使用上GPU：Device%20Plugin与Container%20Toolkit.md)。

### 13.1 已绑定但应用没启动，先认报错组件

| 事件或状态 | 优先确认 | 不要误判为 |
| --- | --- | --- |
| 调度器报 `Insufficient nvidia.com/gpu` | 可分配数量、已有请求和候选节点 | 应用分配显存失败 |
| kubelet 报 `TopologyAffinityError` | 各域 CPU、设备、内存和大页的共同候选 | GPU 驱动一定坏了 |
| kubelet 报 `SMTAlignmentError` | 完整物理核策略、独占请求和兄弟线程 | 缺少 GPU 配额 |
| 应用日志里出现 CUDA OOM | 模型、批次、缓存和设备实际使用 | 调度器拒绝创建 Pod |

节点侧拒绝有时会直接留下 Failed 实例，控制器随后创建新 UID。看板若只筛 Pending，就会漏掉这条线索。按[同一 UID 的准入事件](../../../cloud-native/kubernetes/scheduling/16-从节点绑定到NUMA拓扑准入.md)复核，再用[设备 ID 与拓扑信息](../../../cloud-native/kubernetes/ai-native/12-设备插件.md)校验实际卡。

## 14. 一键采集

```bash
NS=demo
POD=infer-a

echo "=== POD ==="
kubectl get pod "$POD" -n "$NS" -o wide

echo "=== NODE ==="
kubectl get pod "$POD" -n "$NS" -o jsonpath='{.spec.nodeName}{"\n"}'

echo "=== EVENTS ==="
kubectl describe pod "$POD" -n "$NS" | sed -n '/Events:/,$p'

echo "=== GPU NODES ==="
kubectl get nodes \
  -o custom-columns='节点:.metadata.name,GPU:.status.allocatable.nvidia\.com/gpu'

echo "=== DEVICE PLUGIN ==="
kubectl get pods -A -o wide | grep -Ei 'nvidia-device-plugin|gpu-operator'
```

## 15. 本篇总结

推荐顺序：

```text
nodeName → Events → GPU 声明 → Allocatable → 已分配
→ Device Plugin → 驱动 → 标签/亲和 → 污点
→ CPU/内存/PVC → Volcano → kubelet/Runtime
```

下一篇：[NVIDIA GPU Operator 架构与组件说明](../device-management/05-NVIDIA%20GPU%20Operator%20架构与组件说明.md)。

## 16. 参考与致谢 {/* #参考与致谢 */}

- [Debug Pods | Kubernetes](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/)
- [Schedule GPUs | Kubernetes](https://kubernetes.io/docs/tasks/manage-gpus/scheduling-gpus/)
- [Assigning Pods to Nodes | Kubernetes](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/)
- [污点和容忍度 | Kubernetes](https://kubernetes.io/zh-cn/docs/concepts/scheduling-eviction/taint-and-toleration/)

本文按官方排障与 GPU 调度文档整理，并按本系列做了交叉链接。
