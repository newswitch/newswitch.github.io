---
title: "容器存储接口（CSI）"
sidebar_label: "04. 容器存储接口（CSI）"
sidebar_position: 4
description: "介绍 Kubernetes 容器存储接口（CSI）的概念、架构、使用方法和最佳实践，包括动态配置、预配置卷和 CSI 驱动程序的开发部署。"
tags: [Kubernetes, 开放接口, 学习路线]
---

# 容器存储接口（CSI）

本文按 Kubernetes 1.37 解释 CSI 的控制链与节点挂载链。CSI 规范版本、Kubernetes API、驱动、Sidecar 与存储服务端
是不同版本坐标，不能从“支持 CSI”推断快照、克隆、扩容和动态属性全部可用。

## 1. 什么是 CSI {/* #什么是-csi */}

容器存储接口（Container Storage Interface，CSI）是一个行业标准接口规范，旨在统一容器编排系统（Container Orchestration，CO）与存储系统之间的交互方式。通过 CSI，存储供应商可以开发一次驱动程序，即可在多个容器编排平台上使用，无需为每个平台单独开发。

CSI 在 Kubernetes 中作为 out-of-tree 插件实现，这意味着存储驱动程序与 Kubernetes 核心代码分离，可以独立开发、测试和部署。

## 2. CSI 发展历程 {/* #csi-发展历程 */}

| 版本           | 里程碑说明                |
| -------------- | ------------------------ |
| v1.9           | Alpha 特性引入            |
| v1.10          | 升级为 Beta 特性          |
| v1.13          | 正式 GA（General Availability） |
| v1.14+         | CSI 成为存储插件标准方式   |

## 3. CSI 架构 {/* #csi-架构 */}

CSI 驱动程序通常包含以下组件：

### 3.1 Controller 组件 {/* #controller-组件 */}

- **CSI Controller**：负责卷的生命周期管理（创建、删除、扩容等）
- **External-provisioner**：监听 PVC 事件，触发卷的创建和删除
- **External-attacher**：协调 ControllerPublish/Unpublish 等 Attach 操作，不负责在 Pod 内执行文件系统挂载
- **External-resizer**：处理卷的扩容操作

### 3.2 Node 组件 {/* #node-组件 */}

- **CSI Node**：在每个节点上运行，负责卷的挂载到具体路径
- **Node-driver-registrar**：向 kubelet 注册 CSI 驱动程序

下图展示了 CSI 架构的核心组件及其交互关系：

```mermaid
flowchart TD
    PVC["PVC 与 StorageClass"] --> P["external-provisioner"]
    P -->|"CreateVolume"| C["CSI Controller / 存储控制接口"]
    P --> PV["PV、绑定与调度约束"]
    PV --> A["需要 Attach 时：VolumeAttachment / external-attacher"]
    A -->|"ControllerPublishVolume"| C
    K["节点 kubelet"] -->|"NodeStage / NodePublish，按能力执行"| N["CSI Node Plugin"]
    R["node-driver-registrar"] -->|"注册插件 Socket"| K
    PV -.-> K
    N --> M["节点或 Pod 卷挂载 / 块设备路径"]
    APP["应用读写"] --> M
    M --> B["文件系统、块设备或网络存储数据路径"]
```

![Kubernetes CSI 架构组件关系](/images/k8s/interfaces/csi/6d7bb10a7950ffc0a3c91bc6fa4fd15b.svg)

组件概览不能代替调用顺序。不是所有驱动都需要 Attach 或独立 Stage；常规业务 I/O 也不通过
external-provisioner、external-attacher 逐条中转。卷 Bound 只表示绑定关系，不表示节点已成功挂载。

## 4. CSI 持久化卷字段 {/* #csi-持久化卷字段 */}

CSI 持久化卷支持以下关键字段：

| 字段名           | 说明                                 |
|------------------|--------------------------------------|
| driver           | 指定 CSI 驱动程序名称（必填，≤63 字符） |
| volumeHandle     | 卷唯一标识，由 CreateVolume 返回      |
| readOnly         | 是否只读模式（可选，默认 false）      |
| fsType           | 文件系统类型（可选）                  |
| volumeAttributes | 传递给驱动程序的额外参数              |

## 5. 使用 CSI {/* #使用-csi */}

Kubernetes 支持动态和静态两种卷配置方式，适应不同业务场景。

### 5.1 动态配置 {/* #动态配置 */}

通过 StorageClass 实现卷的动态创建。以下 YAML 示例展示了 StorageClass 和 PVC 的配置方法：

`csi.example.com` 和下列 `type/replication/fsType` 参数都是驱动相关示意，安装 Kubernetes 不会自动获得这套驱动。
生产使用厂商同版本清单；拓扑受限卷还需考虑 `WaitForFirstConsumer`，避免在确定 Pod 落点前创建到不可用区域。

```yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: fast-ssd-storage
provisioner: csi.example.com
parameters:
  type: ssd
  replication: "3"
  fsType: ext4
allowVolumeExpansion: true
reclaimPolicy: Delete
```

创建 PVC 触发动态配置：

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: app-storage-claim
spec:
  accessModes:
  - ReadWriteOnce
  resources:
    requests:
      storage: 10Gi
  storageClassName: fast-ssd-storage
```

### 5.2 静态配置 {/* #静态配置 */}

手动创建 PV 来使用已存在的卷。以下 YAML 示例展示了静态 PV 的配置：

```yaml
apiVersion: v1
kind: PersistentVolume
metadata:
  name: existing-volume-pv
spec:
  capacity:
    storage: 10Gi
  volumeMode: Filesystem
  accessModes:
  - ReadWriteOnce
  persistentVolumeReclaimPolicy: Retain
  csi:
    driver: csi.example.com
    volumeHandle: existing-volume-id
    readOnly: false
    fsType: ext4
    volumeAttributes:
      storage.kubernetes.io/csiProvisionerIdentity: csi.example.com
```

### 5.3 Pod 中使用 CSI 卷 {/* #pod-中使用-csi-卷 */}

以下 YAML 展示了 Pod 通过 PVC 挂载 CSI 卷的方式：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: app-pod
spec:
  containers:
  - name: app-container
    image: nginx:1.20
    volumeMounts:
    - name: app-storage
      mountPath: /data
  volumes:
  - name: app-storage
    persistentVolumeClaim:
      claimName: app-storage-claim
```

## 6. 开发 CSI 驱动程序 {/* #开发-csi-驱动程序 */}

### 6.1 实现 CSI 接口 {/* #实现-csi-接口 */}

CSI 驱动程序需实现以下三个主要接口：

- **Identity Service**：提供驱动程序身份信息
- **Controller Service**：管理卷的生命周期
- **Node Service**：处理节点级别的卷操作

### 6.2 推荐的 Sidecar 容器 {/* #推荐的-sidecar-容器 */}

Kubernetes 社区提供了多种 sidecar 容器，简化 CSI 驱动开发和运维：

| Sidecar 容器           | 功能描述                 |
|-----------------------|--------------------------|
| external-provisioner  | 监听 PVC 事件            |
| external-attacher     | 监听 VolumeAttachment 事件|
| external-resizer      | 处理 PVC 扩容请求        |
| external-snapshotter  | 管理卷快照功能           |
| node-driver-registrar | 向 kubelet 注册 CSI 驱动  |
| livenessprobe         | 监控 CSI 驱动健康状态    |

### 6.3 部署最佳实践 {/* #部署最佳实践 */}

- **使用 DaemonSet 部署 Node 组件**：确保每个节点都有 CSI Node 服务
- **使用 StatefulSet 或 Deployment 部署 Controller 组件**：通常只需 1~3 个副本
- **配置适当的 RBAC 权限**：确保 sidecar 容器有权限操作 Kubernetes 资源
- **实现健康检查**：使用 liveness/readiness 探针保障服务可用性

## 7. CSI 功能特性 {/* #csi-功能特性 */}

CSI 定义了多种可选能力，是否可用取决于驱动声明、Sidecar、控制器与后端实现。

### 7.1 卷快照 {/* #卷快照 */}

CSI 支持卷快照功能，允许用户创建卷的时间点副本。以下 YAML 示例展示了 VolumeSnapshot 的用法：

还需要安装匹配的快照 CRD、公共 snapshot-controller、驱动侧 external-snapshotter 与 VolumeSnapshotClass。
仅创建 YAML 不会让不支持快照的驱动获得能力。快照通常不自动包含数据库事务一致性、异地副本和独立故障域，
应与应用冻结/备份机制配合。[Snapshot 与 Restore](https://kubernetes-csi.github.io/docs/snapshot-restore-feature.html)。

```yaml
apiVersion: snapshot.storage.k8s.io/v1
kind: VolumeSnapshot
metadata:
  name: my-snapshot
spec:
  volumeSnapshotClassName: csi-snapclass
  source:
    persistentVolumeClaimName: app-storage-claim
```

### 7.2 卷克隆 {/* #卷克隆 */}

在驱动支持、源卷满足条件且 Namespace、卷模式与容量约束允许时，可从现有 PVC 创建新卷：

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: cloned-pvc
spec:
  dataSource:
    name: app-storage-claim
    kind: PersistentVolumeClaim
  accessModes:
  - ReadWriteOnce
  resources:
    requests:
      storage: 10Gi
```

### 7.3 卷扩容 {/* #卷扩容 */}

仅在 StorageClass 允许扩容、驱动及后端支持相关 Controller/Node 扩容能力时，才能按相应模式扩容。
修改 PVC 请求后还要观察后端容量和文件系统状态；不是所有驱动都能在线完成，也不支持靠此方式缩容。

```yaml
# 修改 PVC 的存储请求大小
spec:
  resources:
    requests:
      storage: 20Gi  # 从 10Gi 扩容到 20Gi
```

## 8. 故障排查 {/* #故障排查 */}

### 8.1 当前能力与版本配套

| 能力 | 必须分清的边界 |
| --- | --- |
| ReadWriteOnce | 单节点访问约束，不等于只允许一个 Pod |
| ReadWriteOncePod | 集群范围单 Pod 语义，需要 CSI 与相应 Sidecar 支持 |
| VolumeAttributesClass | 动态选择受支持的性能/服务属性类，不是随意修改 StorageClass 参数 |
| VolumeSnapshot | 快照 API 与驱动能力，不等于数据库原生备份 |

VolumeAttributesClass 自 1.34 进入 GA，使用它还需要驱动实现 `MODIFY_VOLUME`，并使用兼容的
external-provisioner/external-resizer。对象自身 parameters 不可变，PVC 可以改选另一个属性类；它也不会把任意磁盘变成支持动态 IOPS 的云盘。
[属性类支持表](https://kubernetes-csi.github.io/docs/volume-attributes-class.html)、[Kubernetes 属性类](https://kubernetes.io/docs/concepts/storage/volume-attributes-classes/)。

CSI 相关问题应分别查 CreateVolume、Attach、NodeStage、NodePublish 与应用数据路径，而不只查一个 CSI Pod。

### 8.2 常见问题 {/* #常见问题 */}

- **驱动程序注册失败**：检查 node-driver-registrar 日志
- **卷挂载失败**：查看 CSI driver 和 kubelet 日志
- **动态配置失败**：检查 external-provisioner 和 StorageClass 配置

### 8.3 调试命令 {/* #调试命令 */}

以下命令有助于定位和排查 CSI 相关问题：

```bash
# 查看 CSI 驱动程序状态
kubectl get csidrivers

# 查看 CSI 节点信息
kubectl get csinodes

# 查看卷挂载状态
kubectl get volumeattachments

# 查看存储类
kubectl get storageclass
```

## 9. 总结 {/* #总结 */}

CSI 作为 Kubernetes 存储扩展的标准接口，极大提升了存储生态的可扩展性和兼容性。通过合理设计和部署 CSI 驱动，结合社区 Sidecar 工具，可实现高效、稳定的云原生存储解决方案。

### 9.1 练习与答案

**问题：PVC 已 Bound，为什么 Pod 还可能挂载失败？**

答案：绑定完成不等于 Attach、节点 Stage/Publish、认证、网络和文件系统均成功，应继续看后续阶段的事件与日志。

**问题：RWO 能保证只运行一个数据库 Pod 吗？**

答案：不能。RWO 是单节点语义，同节点可能有多个 Pod；需要单 Pod 语义时，按驱动与 Sidecar 支持选择 RWOP，并另外考虑应用故障恢复。

**问题：升级 Kubernetes 就能修改所有卷的 IOPS 吗？**

答案：不能。VolumeAttributesClass 只提供控制契约，实际修改还依赖驱动能力、兼容 Sidecar 和存储服务支持。

## 10. 参考资料 {/* #参考文献 */}

- [CSI 规范文档 - github.com](https://github.com/container-storage-interface/spec)
- [Kubernetes CSI 文档 - kubernetes-csi.github.io](https://kubernetes-csi.github.io/docs/)
- [CSI Sidecar 容器 - github.com](https://github.com/kubernetes-csi)
- [CSI 驱动程序示例 - github.com](https://github.com/kubernetes-csi/drivers)
