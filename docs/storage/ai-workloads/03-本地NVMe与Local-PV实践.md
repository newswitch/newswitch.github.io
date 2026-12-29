---
title: "本地 NVMe 与 Local PV 实践"
sidebar_label: "03. 本地 NVMe 与 Local PV 实践"
sidebar_position: 3
description: "GPU 节点上有高速 NVMe，怎样把它安全地交给 Kubernetes 工作负载，并让调度器知道“数据和磁盘在哪台节点”？"
tags: [Kubernetes, GPU, NVMe, Local PV, 存储]
date: 2026-08-06 17:00:00
categories: 云原生
---

# 本地 NVMe 与 Local PV 实践

本篇解决一个具体问题：

> GPU 节点上有高速 NVMe，怎样把它安全地交给 Kubernetes 工作负载，并让调度器知道“数据和磁盘在哪台节点”？

本地 NVMe 很快，但它不是共享存储，也不会因为 Pod 漂移而自动跟着移动。理解这个限制，比记住一份 YAML 更重要。

## 1. 学习目标

完成本文后，你应该能够：

- 区分 NVMe、SSD、文件系统、`hostPath`、`emptyDir` 和 Local PV。
- 解释 Local PV 为什么必须带 `nodeAffinity`。
- 理解 `WaitForFirstConsumer` 怎样协调磁盘、GPU 和节点调度。
- 创建 StorageClass、PV、PVC 和测试 Pod。
- 设计“对象存储/共享存储 + 节点 NVMe 缓存”的模型分发方案。
- 排查 PVC Pending、Pod Pending、挂载失败、磁盘写满和节点故障。

## 2. NVMe 到底是什么

NVMe 是主机访问非易失性存储设备的一套协议，常见设备通过 PCIe 连接。它不是文件系统，也不等于某一种 NAND 介质。

```text
应用 read()
  → 文件系统（ext4 / XFS）
  → Linux 块层
  → NVMe 驱动
  → PCIe
  → NVMe SSD
```

对 AI 工作负载，常关注：

| 指标 | 影响 |
|------|------|
| 顺序读带宽 | 模型权重、大分片数据集加载 |
| 随机读 IOPS | 随机采样、大量小块访问 |
| 读延迟 | 高频、小批量同步读取 |
| 写带宽与尾延迟 | Checkpoint、缓存回写 |
| 容量 | 可缓存多少模型和数据 |
| 写入寿命 | 高频 Checkpoint、反复淘汰缓存 |

NVMe 快不代表应用一定快。大量小文件仍可能被元数据、目录遍历、反序列化和 CPU 处理限制。

## 3. 四种“使用节点磁盘”的方式

### 3.1 容器可写层

容器直接写根文件系统最简单，但数据随容器重建而变化，容量和回收难治理，不适合作为模型仓库。

### 3.2 emptyDir

`emptyDir` 与 Pod 生命周期绑定。Pod 在同一节点内重启容器时数据还在；Pod 被删除或重新创建后不能依赖数据继续存在。

适合：

- 临时解压目录。
- 推理进程的临时文件。
- 从对象存储下载的可重建缓存。

### 3.3 hostPath

`hostPath` 把节点目录直接暴露给 Pod。它绕过 PV/PVC 生命周期和存储调度，路径、权限、容量与安全都需要人工保证。

适合受控实验和系统组件，不建议让普通业务随意声明。

### 3.4 Local PersistentVolume

Local PV 用标准 PV/PVC 抽象表示节点本地磁盘或目录，并用 `nodeAffinity` 告诉调度器该卷属于哪台节点。

```text
Local PV = 本地介质 + PV 生命周期 + 节点拓扑约束
```

它解决了“让 Kubernetes 看见本地盘”的问题，但不提供跨节点复制和高可用。

## 4. 为什么本地卷推荐 WaitForFirstConsumer

假设：

- `gpu-node-01` 有空闲 A100。
- `gpu-node-02` 有模型数据所在的 Local PV。

如果 PVC 先随意绑定到 `gpu-node-02`，而 Pod 又因为 GPU 条件只能去 `gpu-node-01`，任务就无法运行。

`WaitForFirstConsumer` 会推迟绑定，让调度器同时考虑：

- GPU 资源请求。
- NodeSelector / NodeAffinity。
- Taint / Toleration。
- PodAffinity / PodAntiAffinity。
- Local PV 的节点位置。

```text
创建 PVC
  → 暂不绑定
  → 创建消费 PVC 的 Pod
  → 调度器综合 GPU 与 Local PV 位置
  → 选出可行节点
  → PVC 绑定对应节点上的 PV
```

### 4.1 延迟绑定能选盘，不能移动已有数据

先把条件写成集合。如果只有 01 有空闲 GPU，只有 02 有符合要求的盘，交集就是空。推迟绑定能避免选错已有的候选卷，却不能把 02 的数据搬到 01。再加入一块空盘也未必有用：如果任务需要指定的预置内容，容量和介质相同不代表内容相同。

```bash
kubectl -n train get pvc scratch -o wide
kubectl get storageclass local-nvme -o yaml
kubectl get pv nvme-02 -o jsonpath='{.spec.nodeAffinity}{"\n"}'
kubectl -n train describe pod train-0
```

按以下顺序读结果：

1. PVC 还没有消费者时，先看 [StorageClass 的绑定模式](https://kubernetes.io/docs/reference/kubernetes-api/storage/storage-class-v1/)。未设置时默认立即绑定；延迟绑定时没有消费者可以是正常等待。别用 `spec.nodeName` 绕过调度器来“帮忙”绑定。
2. 消费者出现却仍然 Pending，对照 Pod 事件里的 GPU 不足、卷拓扑冲突，以及可选 PV 的类型、容量、访问模式和节点亲和。对静态 [local 卷](https://kubernetes.io/docs/reference/storage/volume-types/#local)，卷必须带节点亲和约束。动态 CSI 供给下，只有驱动启用容量上报等条件满足时，调度器才可能用 [CSIStorageCapacity](https://kubernetes.io/docs/concepts/storage/storage-capacity/) 提前排除容量不足的拓扑；这不是静态本地盘的内容索引。
3. PVC 已绑定时，删除并重建消费者不会重新挑选任意一块盘。若节点不可用，先辨别盘中是可从 Manifest 重建的缓存，还是唯一一份尚未持久化的输出。前者可以设计独立的新缓存路径，后者应先确认数据恢复路径。

### 4.2 名字里都有临时，删除 Pod 以后谁负责回收

同一任务在新节点以原名字启动，但 Pod UID 变了。此时要问旧数据由谁拥有：

| 卷 | 同一 Pod 内应用容器重启 | 替换为新 Pod |
| --- | --- | --- |
| 磁盘型 `emptyDir` | 仍在，可校验后接着用 | 新目录；启动预算要算重新下载 |
| 通用临时卷 `ephemeral.volumeClaimTemplate` | 继续使用该 Pod 的 PVC | 新 Pod 需要自己的声明；旧声明由垃圾收集机制回收，底层卷看回收策略 |
| 独立 PVC 绑定 Local PV | 可继续使用 | 引用原 PVC 仍受原节点约束 |

[通用临时卷](https://kubernetes.io/docs/concepts/storage/ephemeral-volumes/)适合需要指定存储类或容量的任务工作区，制备也可能需要等待。比如 Pod 叫 `train-0`、卷叫 `scratch`，生成的 PVC 名为 `train-0-scratch`。同名 Pod 重建后若旧 PVC 尚未清理，要比较 PVC 的 `ownerReferences[].uid` 和当前 Pod UID，不能把同名当作同一个所有者。即便后端设置 `Retain`，也不等于新 Pod 自动接管旧盘。对于容器日志、临时下载和内存盘，另看[Pod 临时存储预算](../training-data-plane/06-本地NVMe缓存小文件元数据与数据加载雪崩.md)。

## 5. 实验前盘点

### 5.1 查看设备

```bash
lsblk -o NAME,MODEL,SIZE,TYPE,FSTYPE,MOUNTPOINTS
findmnt
df -hT
sudo nvme list
```

重点确认：

- 设备名称和容量。
- 是否已经有分区、文件系统或挂载点。
- 是否被系统、容器运行时或其他业务使用。
- NVMe 与 GPU、CPU NUMA 的物理关系。

```bash
lspci -tv
nvidia-smi topo -m
numactl -H
```

### 5.2 准备挂载目录

格式化磁盘会清除原有数据，生产操作前必须再次核对设备标识和备份。本文假设管理员已经把目标文件系统稳定挂载到：

```text
/mnt/local-nvme/models
```

应通过 `/etc/fstab`、systemd mount unit 或节点初始化系统保证重启后仍能挂载。不能只手工 `mount` 一次。

### 5.3 先测节点，不要先测 Pod

```bash
fio --name=seqread \
  --directory=/mnt/local-nvme/models \
  --rw=read --bs=1M --size=8G \
  --direct=1 --iodepth=32 --numjobs=1 \
  --runtime=60 --time_based --group_reporting
```

测试文件会占用空间；不要在包含唯一模型副本的目录中随意执行写测试。记录带宽、IOPS、平均延迟和高分位延迟。

## 6. 创建 Local PV

### 6.1 StorageClass

```yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: local-nvme
provisioner: kubernetes.io/no-provisioner
volumeBindingMode: WaitForFirstConsumer
reclaimPolicy: Retain
```

这里的 `no-provisioner` 表示 Kubernetes 不会自动创建实际磁盘。管理员仍需准备目录或使用外部 Local Volume Static Provisioner 管理发现过程。

### 6.2 PersistentVolume

```yaml
apiVersion: v1
kind: PersistentVolume
metadata:
  name: local-nvme-models-gpu-node-01
  labels:
    storage.example.com/media: nvme
    storage.example.com/purpose: model-cache
spec:
  capacity:
    storage: 1Ti
  volumeMode: Filesystem
  accessModes:
    - ReadWriteOnce
  persistentVolumeReclaimPolicy: Retain
  storageClassName: local-nvme
  local:
    path: /mnt/local-nvme/models
  nodeAffinity:
    required:
      nodeSelectorTerms:
        - matchExpressions:
            - key: kubernetes.io/hostname
              operator: In
              values:
                - gpu-node-01
```

注意：

- `path` 必须在对应节点真实存在。
- `nodeAffinity` 是 Local PV 的核心，不要省略。
- PV 声明容量不会自动限制目录实际使用量。
- `Retain` 能减少误删数据风险，但回收需要管理员介入。

### 6.3 PersistentVolumeClaim

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: model-cache
  namespace: ai
spec:
  accessModes:
    - ReadWriteOnce
  storageClassName: local-nvme
  resources:
    requests:
      storage: 500Gi
  selector:
    matchLabels:
      storage.example.com/purpose: model-cache
```

PVC 创建后暂时处于 `Pending` 不一定是故障。使用 `WaitForFirstConsumer` 时，要等消费它的 Pod 出现。

### 6.4 GPU Pod

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: model-reader
  namespace: ai
spec:
  restartPolicy: Never
  containers:
    - name: app
      image: ubuntu:24.04
      command: ["bash", "-lc"]
      args:
        - |
          set -e
          echo "node=$NODE_NAME"
          df -hT /models
          find /models -maxdepth 2 -type f | head
          sleep 3600
      env:
        - name: NODE_NAME
          valueFrom:
            fieldRef:
              fieldPath: spec.nodeName
      resources:
        limits:
          nvidia.com/gpu: 1
      volumeMounts:
        - name: models
          mountPath: /models
          readOnly: true
  volumes:
    - name: models
      persistentVolumeClaim:
        claimName: model-cache
        readOnly: true
```

验证：

```bash
kubectl -n ai get pvc,pod -o wide
kubectl get pv local-nvme-models-gpu-node-01
kubectl -n ai describe pod model-reader
kubectl -n ai exec model-reader -- df -hT /models
```

## 7. RWO 不等于“只允许一个 Pod”

`ReadWriteOnce` 的含义是卷可由一个节点以读写方式挂载。同一节点上的多个 Pod 是否能同时使用，还取决于驱动和挂载方式。

如果必须保证全群只有一个 Pod 写，应研究 CSI 支持的 `ReadWriteOncePod`，并在应用侧继续做好锁和原子提交。

模型权重通常应只读挂载：

```yaml
volumeMounts:
  - name: models
    mountPath: /models
    readOnly: true
```

只读能够降低误改风险，但模型版本管理仍应使用独立目录或不可变 revision。

## 8. 推荐的两级缓存架构

Local NVMe 最适合作为缓存层，而不是唯一数据源。

```text
对象存储 / CephFS / NFS（权威副本）
             │
             ▼
预下载 Job / 节点缓存 DaemonSet
             │ 校验 SHA256 / manifest
             ▼
节点 Local NVMe（可重建缓存）
             │
             ▼
同节点 GPU Pod 只读加载
```

推荐流程：

1. 模型以 revision 目录存储，例如 `/models/Qwen/rev-20260806`。
2. 下载到临时目录。
3. 校验文件数量、总容量和校验和。
4. 同文件系统原子重命名为正式目录。
5. 写入 `.complete` 标记。
6. 给节点增加对应模型缓存标签。
7. 推理 Pod 同时请求 GPU、PVC 和缓存标签。

不要先写 `.complete`，也不要让业务读取正在下载的目录。

## 9. 调度上的真实代价

Local PV 会把 Pod 约束到特定节点：

```text
可调度节点
= 有目标 Local PV
∩ 有所需 GPU
∩ 满足污点容忍
∩ 满足 CPU/内存
∩ 满足其他亲和条件
```

约束过多时，集群明明有空闲 GPU，Pod 仍会 Pending。

生产设计建议：

- 每个 GPU 节点准备结构一致的缓存盘。
- 把模型缓存当作“可重建资源”，不要只留单副本。
- 用节点标签表达缓存状态，不要用模糊的人工备注。
- 缓存标签必须由自动化程序在校验成功后写入。
- 调度失败时同时检查 GPU 和卷，不要只看 `nvidia.com/gpu`。

## 10. 容量与淘汰

容量规划：

```text
需要容量
= 热模型权重
+ 版本并存空间
+ 下载临时空间
+ 解压/转换空间
+ 运行时缓存
+ 安全余量
```

如果一个 200 GiB 模型采用“临时目录下载后原子切换”，升级期间至少要允许旧版、新版和下载临时文件同时存在。

淘汰策略应记录：

- 模型 revision。
- 最后访问时间。
- 文件总量和校验结果。
- 是否有运行中的 Pod 使用。
- 可否从权威存储重新下载。

不要只用 `rm -rf` 按目录名字猜测是否可删。

## 11. 监控指标

节点侧至少采集：

- 文件系统使用率和 inode 使用率。
- NVMe 设备读写吞吐、IOPS、延迟和队列深度。
- NVMe 健康状态、温度、介质错误、可用备用空间。
- 模型缓存命中率和下载耗时。
- Pod 冷启动分段耗时。

常用检查：

```bash
iostat -x 1
pidstat -d 1
df -hT
df -ih
sudo nvme smart-log /dev/nvme0
```

判断思路：

- `%util` 高、延迟升高：设备或队列饱和。
- 设备不忙、应用仍慢：检查小文件、CPU 解码、锁或页缓存。
- 磁盘读很低、GPU 空闲：应用可能在网络下载或元数据阶段。
- 第一次慢、第二次快：可能是 Linux 页缓存，不一定是 NVMe 本身变快。

## 12. 故障排查

### 12.1 PVC 一直 Pending

```bash
kubectl -n ai describe pvc model-cache
kubectl get pv -o wide
kubectl get sc local-nvme -o yaml
```

检查：

- StorageClass 名称。
- PV 容量、AccessMode、标签选择器。
- 是否因为 `WaitForFirstConsumer` 尚未创建 Pod。

### 12.2 Pod 一直 Pending

```bash
kubectl -n ai describe pod model-reader
kubectl get nodes -L kubernetes.io/hostname
```

重点看事件中是否同时存在：

- GPU 不足。
- PV node affinity conflict。
- 节点标签不匹配。
- 未容忍 GPU 节点污点。

### 12.3 FailedMount

在目标节点检查：

```bash
findmnt /mnt/local-nvme/models
ls -ld /mnt/local-nvme/models
journalctl -u kubelet --since "30 min ago"
```

常见根因：

- 节点重启后磁盘没有重新挂载。
- 路径不存在。
- 权限或 SELinux/AppArmor 限制。
- 底层文件系统损坏或只读。

### 12.4 节点故障

Local PV 数据留在故障节点，Pod 不能简单漂移到其他节点继续使用同一份卷。

恢复策略只能来自预先设计：

- 从权威存储重建另一节点缓存。
- 在其他节点准备相同模型 revision。
- 对不可重建数据使用共享或复制存储，而不是单机 Local PV。

## 13. 什么时候不应该用 Local PV

以下场景通常不合适：

- 数据必须随 Pod 自动跨节点恢复。
- 多节点需要同时读写同一个 POSIX 目录。
- Checkpoint 只有这一份且不能丢失。
- 团队没有节点磁盘巡检、缓存重建和容量回收能力。
- 工作负载常在节点间漂移，又无法提前缓存。

Local PV 的优势是低延迟和高带宽，代价是位置绑定与运维复杂度。

## 14. 与整条 GPU 链路的关系

```text
对象/共享存储
  → 下载到节点 NVMe
  → Local PV 暴露给 Pod
  → CPU read / mmap
  → pinned memory
  → PCIe H2D
  → HBM
  → GPU 计算
```

如果使用受支持的 GPUDirect Storage，部分场景可以缩短 CPU 主存中转路径，但 Local PV、文件系统、驱动和 GPU 拓扑仍需逐层验证。

## 15. 本篇总结

记住四句话：

1. NVMe 是高速介质和协议，不自动等于 Kubernetes 存储。
2. Local PV 用 `nodeAffinity` 把卷的位置告诉调度器。
3. `WaitForFirstConsumer` 让 GPU 和本地盘参与同一次放置决策。
4. 本地盘适合可重建缓存，不应默认承担唯一持久副本。

上一篇：[GPUDirect Storage 原理与实践](./02-GPUDirect-Storage原理与实践.md)。下一篇：[NFS 在 AI 集群中的使用与性能分析](../nfs/01-NFS在AI集群中的使用与性能分析.md)。

## 16. 课后练习

1. `hostPath` 和 Local PV 的核心区别是什么？
2. 为什么 Local PV 必须设置节点亲和性？
3. `WaitForFirstConsumer` 解决了什么调度冲突？
4. 为什么模型缓存适合 Local PV，唯一 Checkpoint 不适合？
5. 创建一个 10 GiB 实验 Local PV，并验证 Pod 被调度到正确节点。
6. 人为修改 Pod 的节点选择器，让它与 PV 冲突，记录调度事件。
7. 测量共享存储首次加载和 NVMe 缓存命中后的加载时间。

### 16.1 参考答案 {/* #参考答案 */}

1. `hostPath`直接暴露任意节点路径，缺少PV对象、容量与调度约束；Local PV是Kubernetes持久卷资源，显式描述容量、访问模式和节点亲和性，仍不提供跨节点复制。
2. Local PV的数据只存在于特定节点。节点亲和性让Scheduler把使用该PV的Pod放到同一节点，否则会出现卷可见但数据路径不存在的错误放置。
3. `WaitForFirstConsumer`把卷选择/绑定推迟到Pod调度时，使Scheduler能够同时考虑Pod CPU/GPU约束和PV节点拓扑，避免先绑定到错误节点。
4. 模型缓存可从对象/共享存储重新下载，丢失只影响启动时间；唯一Checkpoint包含不可重建训练状态，节点或盘故障会造成永久数据损失，因此必须有持久事实来源和复制/备份。
5. 创建带`local.path`与`nodeAffinity`的10Gi PV、匹配PVC和Pod；验收为PVC Bound、Pod落在指定节点、挂载点可读写且重建Pod后数据仍在。删除PV前应先清理实验数据。
6. 将Pod `nodeSelector`指向其他节点，预期事件包含`volume node affinity conflict`；恢复为PV节点后应成功调度。记录PVC/PV状态和Scheduler事件作为答案。
7. 首次从共享存储下载并校验到NVMe，记录下载、校验和模型加载时间；第二次确认缓存revision/hash一致后直接加载。性能提升应分解为远端读取节省和本地读取耗时，避免把Page Cache误认为NVMe缓存收益。

## 17. 参考与致谢 {/* #参考与致谢 */}

- [Kubernetes Volumes](https://kubernetes.io/docs/concepts/storage/volumes/)
- [Kubernetes Persistent Volumes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/)
- [Kubernetes Storage Classes — Local](https://kubernetes.io/docs/concepts/storage/storage-classes/#local)
- [Kubernetes Storage Capacity](https://kubernetes.io/docs/concepts/storage/storage-capacity/)

本文根据 Kubernetes 官方文档整理，示例中的节点名、容量、路径和镜像应按实际环境调整。
