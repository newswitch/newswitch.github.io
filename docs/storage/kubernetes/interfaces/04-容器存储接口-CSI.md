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

### 3.3 这块盘到底交到了谁手里

假设 Pod `trainer-0` 已分配到 `worker-b`，PVC 已绑定。先读一遍映射：Pod 用本命名空间的 PVC 名，PVC 指向集群内的 PV 名，PV 里的 `driver + volumeHandle` 标识驱动认识的卷。节点名也要翻译，驱动用的 `nodeID` 不一定等于主机名。跨系统按名字模糊搜索很容易查错盘。

```bash
kubectl -n demo get pod trainer-0 -o custom-columns='NODE:.spec.nodeName,CLAIM:.spec.volumes[*].persistentVolumeClaim.claimName'
kubectl -n demo get pvc data -o jsonpath='{.spec.volumeName}'
kubectl get pv pv-data -o custom-columns='DRIVER:.spec.csi.driver,HANDLE:.spec.csi.volumeHandle,MODE:.spec.volumeMode'
kubectl get csidriver -o custom-columns='DRIVER:.metadata.name,ATTACH:.spec.attachRequired'
kubectl get csinode worker-b -o jsonpath='{range .spec.drivers[*]}{.name}{" => "}{.nodeID}{"\n"}{end}'
kubectl get volumeattachments -o custom-columns='PV:.spec.source.persistentVolumeName,NODE:.spec.nodeName,DRIVER:.spec.attacher,OK:.status.attached,DELETING:.metadata.deletionTimestamp'
```

下文用 `data` 和 `pv-data` 代指前两步查到的对象。后几条需要集群级读取权限；Forbidden 表示没有观察权限，不能解释成没有卷。向外分享前隐去真实资源 ID。

| 例子 | 已经确认 | 还要查什么 |
|---|---|---|
| `disk.csi.example → true`，对应 PV 在 B 上 `OK=false` | 存在附加请求，尚未报告成功 | 按 PV、节点和驱动一起过滤，读该 [VolumeAttachment](https://kubernetes.io/docs/reference/kubernetes-api/config-and-storage-resources/volume-attachment-v1/) 的 `status.attachError` 和控制器事件 |
| A 上仍是 `true`，B 上报 Multi-Attach | 新旧节点正在争夺访问资格 | 先确认 A 是否仍在写、旧挂载是否释放及后端实际归属。节点失联时要先隔绝旧写者，不能靠删除对象证明断开 |
| `share.csi.example → false`，完全没有附加记录 | [CSIDriver](https://kubernetes.io/docs/reference/kubernetes-api/config-and-storage-resources/csi-driver-v1/) 明确跳过控制器附加 | 转到目标节点，核对驱动注册、网络路径与挂载权限 |
| B 的 [CSINode](https://kubernetes.io/docs/reference/kubernetes-api/config-and-storage-resources/csi-node-v1/) 没有对应驱动，A 有 | 其他节点可用不能证明 B 已注册 | 查 B 上的节点插件、注册容器和 kubelet 日志；有条目也不代表此刻套接字可用 |

### 3.4 同一节点两个 Pod，为什么只坏一个

对支持分阶段挂载的文件系统驱动，`NodeStageVolume` 先把卷准备到节点共用位置，`NodePublishVolume` 再把它交给各 Pod 的目标路径。没有 Stage 能力时，节点可直接走 Publish。卸载方向相反：逐个撤销目标路径，最后一个使用者离开后才有条件撤销节点准备和附加。

假设 A、B 在同一节点使用同一 RWO 卷，A 一直能读，刚创建的 B 报 `FailedMount`。先读 `kubectl -n demo describe pod trainer-1` 中**具体失败的卷名**：可能连不上的是另一份 Secret。若确为数据卷，对齐 B 的 UID 和事件时间去查节点插件的 Publish、挂载选项和子路径。A 的旧挂载仍可读，不能证明现在新建挂载也能成功。若 B 已启动但应用报 `EACCES`，再查容器用户、文件权限和后端 ACL，别继续等 Attach。

进一步按阶段查日志和性能，见[训练数据的 CSI 挂载链路](../../ai-workloads/05-Kubernetes-CSI挂载链路与故障排查.md)。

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
