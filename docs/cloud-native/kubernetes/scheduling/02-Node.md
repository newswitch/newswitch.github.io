---
title: "Node"
sidebar_label: "02. Node"
sidebar_position: 2
description: "Kubernetes 集群中的工作节点管理，包括节点状态监控、资源管理和维护操作等核心概念和实践。"
tags: [Kubernetes, 集群资源管理, 学习路线]
---

# Node

> 节点（Node）是 Kubernetes 集群资源管理的基础环节，合理运维节点可保障集群稳定与高效。

在 Kubernetes 集群中，节点（Node）是负责运行 Pod 和容器化应用的基础计算单元。每个节点可以是物理服务器或虚拟机，通过 kubelet 组件与集群控制平面通信，实现资源调度与健康监控。

## 1. 节点状态信息 {/* #节点状态信息 */}

了解节点的状态信息有助于管理员及时发现和排查问题，保障集群的稳定运行。每个节点都包含以下关键状态信息：

### 1.1 地址信息（Address） {/* #地址信息address */}

节点的地址信息用于标识和通信，主要包括：

- **HostName**：节点主机名，可通过 kubelet 的 `--hostname-override` 参数覆盖。
- **ExternalIP**：集群外部可路由访问的 IP 地址。
- **InternalIP**：集群内部通信使用的 IP 地址，外部无法直接访问。

### 1.2 节点条件（Condition） {/* #节点条件condition */}

节点条件反映节点的健康和可调度状态，常见类型如下：

- **Ready**：节点是否准备就绪接受 Pod 调度。
  - `True`：节点就绪，但可能被标记为不可调度、带有污点或剩余资源不够。
  - `False`：节点存在问题，不可调度。
  - `Unknown`：控制面在配置的监测宽限期内没有收到有效心跳，需核对节点 Lease 与状态更新时间。
- **MemoryPressure**：节点内存资源紧张时为 `True`。
- **DiskPressure**：节点可用空间或 inode 等信号触发磁盘压力时为 `True`。
- **PIDPressure**：节点进程数接近限制时为 `True`。
- **NetworkUnavailable**：节点网络配置异常时为 `True`。

### 1.3 容量信息（Capacity） {/* #容量信息capacity */}

[节点状态](https://kubernetes.io/docs/reference/node/node-status/)中的 `capacity` 是节点报告的总量，`allocatable` 是可供 Pod 分配的上限。用一条命令把两列放在一起：

```bash
kubectl get node worker-a -o json |
  jq '{ready:[.status.conditions[] | select(.type=="Ready") | .status],
       cordoned:(.spec.unschedulable // false),
       capacity:.status.capacity, allocatable:.status.allocatable}'
```

例如内存总量 126 GiB，可分配 120 GiB。再启动一个请求 8 GiB 的 Pod，通常不会把 `allocatable.memory` 改成 112 GiB；变化的是已分配请求合计。`pods` 是数量维度，`ephemeral-storage` 是本地临时空间，也不是 PVC 总容量。详见[从节点预留到 Pod 可调度容量](./15-从节点预留到Pod可调度容量.md)。

### 1.4 节点信息（NodeInfo） {/* #节点信息nodeinfo */}

节点信息包含系统和组件版本，便于运维管理：

- 操作系统版本
- Kubernetes 版本
- 容器运行时版本（如 containerd、Docker）
- kubelet 版本
- kube-proxy 版本

## 2. 节点管理操作 {/* #节点管理操作 */}

合理的节点管理操作有助于保障业务连续性和集群健康。以下是常用的节点管理命令及说明。

### 2.1 禁止调度 {/* #禁止调度 */}

当需要维护节点或避免新 Pod 调度时，可使用如下命令：

```bash
kubectl cordon <node-name>
```

### 2.2 驱逐 Pod {/* #驱逐-pod */}

安全地将节点上的 Pod 迁移到其他节点，常用于节点维护或故障恢复：

```bash
kubectl drain <node-name> --ignore-daemonsets --delete-emptydir-data
```

常用选项说明：

- `--ignore-daemonsets`：忽略 DaemonSet 管理的 Pod。
- `--delete-emptydir-data`：删除使用 emptyDir 卷的 Pod。
- `--force`：强制删除不受控制器管理的 Pod。
- `--grace-period=<seconds>`：设置优雅终止时间。

### 2.3 恢复调度 {/* #恢复调度 */}

节点维护完成后，重新允许 Pod 调度：

```bash
kubectl uncordon <node-name>
```

## 3. 节点维护最佳实践 {/* #节点维护最佳实践 */}

在实际运维过程中，建议遵循以下节点维护最佳实践，以提升集群的稳定性和可维护性：

- **计划维护**：使用 `cordon` 和 `drain` 命令确保应用服务不中断。
- **监控资源**：定期检查节点的 CPU、内存和磁盘使用情况。
- **更新管理**：制定节点系统和 Kubernetes 组件的更新策略。
- **故障恢复**：准备节点故障时的应急响应流程。

## 4. 查看节点信息 {/* #查看节点信息 */}

日常运维中，及时掌握节点的基本信息和资源使用情况对于集群健康管理至关重要。Kubernetes 提供了多种命令用于查看节点状态、详细配置以及实时资源消耗。

以下命令可用于节点信息查询：

```bash
# 查看所有节点
kubectl get nodes

# 查看节点详细信息
kubectl describe node <node-name>

# 查看节点资源使用情况
kubectl top node <node-name>
```

## 5. 总结 {/* #总结 */}

本章节介绍了 Kubernetes 节点（Node）的核心概念、状态信息、管理操作及维护最佳实践。合理运维节点是保障集群高可用和业务稳定的基础，后续章节将进一步深入探讨节点相关高级功能与实战经验。
