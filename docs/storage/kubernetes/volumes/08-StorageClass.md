---
title: "Storage Class"
sidebar_label: "08. Storage Class"
sidebar_position: 8
description: "介绍 Kubernetes 中 StorageClass 的概念、资源定义、分配器类型、参数配置和使用方法，帮助管理员更好地管理集群存储资源。"
tags: [Kubernetes, 存储, 学习路线]
---

# Storage Class

> StorageClass 为 Kubernetes 存储资源管理提供了标准化、自动化和多样化的能力，是实现弹性、分层和高效存储架构的基础。

StorageClass 为管理员提供了描述和管理存储资源的标准化方法。本文将详细介绍 StorageClass 的概念、配置和使用方式。在阅读本文之前，建议先熟悉 [卷](https://kubernetes.io/docs/concepts/storage/volumes) 和 [持久卷](https://kubernetes.io/docs/concepts/storage/persistent-volumes) 的相关概念。

## 1. StorageClass 概述 {/* #storageclass-概述 */}

StorageClass 为管理员提供了描述存储“类”的方法。不同的类可以对应不同的服务质量等级、备份策略、访问模式或地理位置等。Kubernetes 不预设这些类的具体含义，需由集群管理员根据实际需求定义。该机制在其他存储系统中通常被称为“存储配置文件”或“存储策略”。

## 2. StorageClass 资源定义 {/* #storageclass-资源定义 */}

StorageClass 是集群级别的资源对象，包含多个核心字段。以下为典型配置示例：

```yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: fast-ssd
  annotations:
    storageclass.kubernetes.io/is-default-class: "false"
provisioner: pd.csi.storage.gke.io
parameters:
  type: pd-ssd
reclaimPolicy: Delete
allowVolumeExpansion: true
volumeBindingMode: WaitForFirstConsumer
```

### 2.1 核心字段说明 {/* #核心字段说明 */}

- **metadata.name**：StorageClass 名称，PVC 通过此名称引用
- **provisioner**：指定用于动态创建 PV 的存储分配器
- **parameters**：传递给分配器的参数，因分配器而异
- **reclaimPolicy**：PV 的回收策略，可选 `Delete` 或 `Retain`
- **allowVolumeExpansion**：是否允许卷扩容
- **mountOptions**：卷挂载选项
- **volumeBindingMode**：卷绑定模式

## 3. 存储分配器 {/* #存储分配器 */}

存储分配器（Provisioner）决定了如何创建和管理持久卷。Kubernetes 支持内置分配器、CSI 分配器和外部分配器。

### 3.1 内置分配器 {/* #内置分配器 */}

旧清单中的 `kubernetes.io/gce-pd` 等名称来自内置插件路径。检查存量卷时先核实 CSI 迁移与驱动安装情况；新建存储类不应把旧内置名称当成通用配置。下表列的是对应平台常见的 **CSI 驱动名**，并非 Kubernetes 自带的云盘能力。

| 存储类型 | 分配器名称 | 云平台 |
|---------|-----------|--------|
| AWS EBS | ebs.csi.aws.com | Amazon Web Services |
| GCE PD | pd.csi.storage.gke.io | Google Cloud Platform |
| Azure Disk | disk.csi.azure.com | Microsoft Azure |
| Azure File | file.csi.azure.com | Microsoft Azure |
| vSphere | csi.vsphere.vmware.com | VMware vSphere |

### 3.2 CSI 分配器 {/* #csi-分配器 */}

现代 Kubernetes 推荐使用 CSI（Container Storage Interface）分配器，支持更丰富的功能和生态。

```yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: csi-example
provisioner: example.csi.driver.io
parameters:
  csi.storage.k8s.io/provisioner-secret-name: "csi-secret"
  csi.storage.k8s.io/provisioner-secret-namespace: "default"
  type: "fast"
volumeBindingMode: WaitForFirstConsumer
```

### 3.3 外部分配器 {/* #外部分配器 */}

对于不支持内置分配器的存储系统，可使用外部分配器：

- NFS 分配器：`nfs-client-provisioner`
- Longhorn：`driver.longhorn.io`
- OpenEBS：`openebs.io/provisioner-iscsi`

## 4. 配置参数详解 {/* #配置参数详解 */}

StorageClass 支持多种参数配置，提升存储管理灵活性。

### 4.1 回收策略（reclaimPolicy） {/* #回收策略reclaimpolicy */}

- **Delete**（默认）：删除 PVC 时自动删除对应 PV 和底层存储
- **Retain**：保留 PV 和数据，需手动清理

```yaml
reclaimPolicy: Retain  # 数据安全优先
```

### 4.2 卷绑定模式（volumeBindingMode） {/* #卷绑定模式volumebindingmode */}

- **Immediate**（默认）：创建声明即尝试匹配或动态供给，不等待消费 Pod；若无合适卷仍会 Pending。
- **WaitForFirstConsumer**：等到出现消费该声明的 Pod，结合候选节点、卷拓扑和可用容量完成供给或绑定，再完成 Pod 绑定。不是先启动 Pod 再供给卷。

```yaml
volumeBindingMode: WaitForFirstConsumer
```

### 4.3 卷扩容 {/* #卷扩容 */}

允许请求扩大容量，不承诺驱动支持在线扩容。要比较 [PVC 请求、后端盘和文件系统容量](./07-持久化卷.md)：

```yaml
allowVolumeExpansion: true
```

### 4.4 挂载选项 {/* #挂载选项 */}

挂载选项由具体驱动和文件系统解释。以下以网络文件系统的选项为例，不能原样用于所有块卷。无效选项可能到节点挂载时才报错：

```yaml
mountOptions:
  - noatime
  - nodiratime
  - rsize=1048576
  - wsize=1048576
```

### 4.5 需要更多空间、更快的卷，还是预先放好数据

同一个训练任务报“读模型太慢”，不要先把 PVC 从 1 TiB 改成 2 TiB。下面四种需求对应四条不同的控制路径：

| 需求 | 提交的意图 | 谁来兑现，如何核实 |
|---|---|---|
| 新卷放在哪种后端 | PVC 的 `storageClassName` | 供给器依据 StorageClass 调用驱动，核对绑定 PV 的 CSI 驱动和卷标识；改默认类不会迁移已有数据 |
| 已有空间不够 | 调大 PVC 的 `resources.requests.storage` | 类要允许扩容，驱动和后端要支持；对照请求、PVC 状态容量和容器实际文件系统容量 |
| 已有卷更换性能档 | 指向另一份 `volumeAttributesClassName` | 需要支持修改卷属性的 CSI 驱动和相应控制器；看当前属性类、修改状态与后端性能 |
| 新卷首次使用前就要有模型 | 克隆源 PVC、快照或 `dataSourceRef` 引用的自定义数据源 | 恢复或填充控制器负责准备内容，业务读取端核验分片、版本与摘要 |

[VolumeAttributesClass](https://kubernetes.io/docs/concepts/storage/volume-attributes-classes/) 把允许修改的参数组合命名。参数的含义和取值范围由驱动决定。下面的 gold 只是样例名称，不能据此推断任何固定的 IOPS。

```bash
kubectl get pvc weights -n train -o custom-columns='PHASE:.status.phase,WANT:.spec.volumeAttributesClassName,NOW:.status.currentVolumeAttributesClassName,CHANGE:.status.modifyVolumeStatus.status'
kubectl get volumeattributesclass gold -o yaml
kubectl describe pvc weights -n train
```

```text
PHASE   WANT   NOW      CHANGE
Bound   gold   silver   Infeasible
```

绑定依然有效，但驱动认为修改请求不可行。按 [PVC 状态定义](https://kubernetes.io/docs/reference/kubernetes-api/core/persistent-volume-claim-v1/)，Pending 先查缺失的前置条件，InProgress 等待并观察进展，Infeasible 要核对参数组合与后端限制。状态字段为空不能单独证明升级完成，还要比较目标、当前值和真实延迟。

### 4.6 为什么有数据源的 PVC 会一直等待

假设平台定义了一个 `ModelDataset` 自定义资源。PVC 可以在 `dataSourceRef` 中填写该对象的 API 组、类型和名称，但 API Server 不会下载模型。[卷填充器](https://kubernetes.io/docs/concepts/storage/persistent-volumes/#volume-populators-and-data-sources)必须理解该类型，协调新卷供给、写入和交付。仅安装 CRD 不会启动填充工作。

读事件时先看 `WaitForFirstConsumer` 是否还在等消费者和可用拓扑，再看数据源是否存在、哪个控制器认领、它报告的导入状态和错误。正确实现的填充流程应先准备数据再交付目标卷；普通空卷绑定后靠 Init 容器下载是另一条路径，下载失败不会撤销绑定。

**问题：** PVC 已经 Bound、模型目录也存在，但少了最后一个分片，能否判断 CSI 挂载异常？

**答案：** 还不能。核对实际挂载点、子路径、卷标识和预期模型版本，区分填充器交付、Init 下载与恢复出来的旧快照。比较发布清单及每个分片摘要，再决定查数据制作、恢复点还是挂载路径。

如果数据源是 `VolumeSnapshot`，检查的是快照控制器和驱动，而不是模型填充器。对照[两种数据来源的声明和恢复条件](./11-卷快照与一致性恢复.md)，再按 [CSI 挂载阶段](../interfaces/04-容器存储接口-CSI.md)判断数据已经走到哪一步。

## 5. 默认 StorageClass {/* #默认-storageclass */}

集群可设置一个默认 StorageClass，供未指定 `storageClassName` 的 PVC 使用：

```yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: standard
  annotations:
    storageclass.kubernetes.io/is-default-class: "true"
provisioner: pd.csi.storage.gke.io
parameters:
  type: pd-standard
```

### 5.1 省略存储类和填空字符串为什么不等价

假设目标集群最初没有默认类，稍后把 fast 标为默认。没有预绑定卷，也没有其他匹配的 PV。

| PVC 创建时的写法 | 默认类出现后 |
|---|---|
| 省略 `storageClassName` | 现代集群可为仍未指定类的 PVC 补上默认类，进入对应的供给流程 |
| `storageClassName: ""` | 明确要求无类卷，不会追补 fast，需要匹配无类 PV |
| `storageClassName: archive` | 明确选择 archive，即使不存在也不会自动回退到 fast |

```bash
kubectl get storageclass
kubectl -n demo get pvc -o json |
  jq '.items[] | {name:.metadata.name,declared:(.spec|has("storageClassName")),class:.spec.storageClassName,phase:.status.phase}'
```

普通表格的空白列不易区分缺失与空串。命令展示的是**当前存储值**；默认化后如果要知道最初有没有写这个字段，还要比较原始提交清单。短暂存在多个默认类时，未指定类的新声明会使用最近创建的默认类；不要依赖这一点做业务分流。

**问题：** 跨集群恢复时，将源类名统一替换为空字符串，能让目标默认类接管吗？

**答案：** 不能。先确认恢复工具如何重写声明、是否需要保留原绑定、谁搬运数据。若需要目标默认动态供给，生成的新声明应省略该字段而非显式置空；已有卷更不会因此自动搬迁。参见 [StorageClass 默认行为](https://kubernetes.io/docs/concepts/storage/storage-classes/)。

## 6. 使用示例 {/* #使用示例 */}

以下为 StorageClass 和 PVC 的典型使用方法。

### 6.1 创建 StorageClass {/* #创建-storageclass */}

```yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: fast-storage
provisioner: pd.csi.storage.gke.io
parameters:
  type: pd-ssd
  disk-encryption-key: "projects/PROJECT_ID/locations/LOCATION/keyRings/RING_NAME/cryptoKeys/KEY_NAME"
reclaimPolicy: Delete
allowVolumeExpansion: true
volumeBindingMode: WaitForFirstConsumer
```

### 6.2 在 PVC 中使用 {/* #在-pvc-中使用 */}

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: my-pvc
spec:
  accessModes:
    - ReadWriteOnce
  resources:
    requests:
      storage: 100Gi
  storageClassName: fast-storage
```

## 7. 最佳实践 {/* #最佳实践 */}

- **命名规范**：使用描述性名称，如 `ssd-retain`、`hdd-delete`
- **环境区分**：为不同环境创建不同的 StorageClass
- **成本优化**：根据应用需求选择合适的存储类型
- **监控告警**：监控存储使用情况和成本
- **测试验证**：在生产环境使用前充分测试

## 8. 故障排查 {/* #故障排查 */}

常见问题及解决方法：

- **分配失败**：检查分配器是否正确安装和配置
- **挂载失败**：验证挂载选项是否被存储系统支持
- **权限问题**：确认服务账户具有必要的存储权限
- **拓扑约束**：检查节点标签和拓扑域配置

若 `kubectl get sc` 列出的都是云盘，而业务 PV 的 `spec.csi.driver` 指向对象存储，不要按类列表倒推实际数据位置。按[目录、PVC UID 与 PV 卷源的核对步骤](./14-从完整清单追踪静态卷与动态制备.md)查到正在挂载的卷。

## 9. 总结 {/* #总结 */}

StorageClass 为 Kubernetes 存储资源管理提供了标准化、自动化和多样化的能力。通过合理配置分配器、参数和策略，可以实现弹性、高效和安全的存储架构，满足不同业务场景的需求。建议结合实际环境，充分测试和监控存储配置，持续优化集群存储管理。

## 10. 参考资料 {/* #参考文献 */}

- [Kubernetes 官方文档 - Storage Classes](https://kubernetes.io/docs/concepts/storage/storage-classes/)
- [CSI 驱动程序列表 - kubernetes-csi.github.io](https://kubernetes-csi.github.io/docs/drivers.html)
- [持久卷声明 - kubernetes.io](https://kubernetes.io/docs/concepts/storage/persistent-volumes/#persistentvolumeclaims)
