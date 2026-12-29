---
title: "训练数据从对象存储到 GPU 的一次完整路径"
sidebar_label: "01. 数据到 GPU 的完整路径"
sidebar_position: 1
description: "逐层追踪远端对象、网络、缓存、VFS、DataLoader、Pinned Memory 与 DMA，并建立等待时间模型。"
tags: [对象存储, DataLoader, H2D, GPU, 数据路径]
---

# 训练数据从对象存储到 GPU 的一次完整路径

## 1. 数据路径不是一次 `read()`

```text
Sampler选择Sample ID
→ Shard索引定位对象和Range
→ DNS/TCP/TLS/HTTP请求
→ 对象存储网关和磁盘读取
→ 网络返回节点
→ 本地缓存或页缓存
→ 用户态Buffer
→ Decode/Tokenize/Transform
→ Collate为Batch
→ Pinned Memory
→ PCIe/NVLink H2D
→ GPU Stream消费
```

任何阶段的尾延迟都可能让整个同步训练 Step 等待最慢 Rank。

## 2. 时间模型

一个 Batch 的准备时间可近似拆成：

```text
T_batch = T_lookup + T_remote + T_local_io
        + T_decode + T_transform + T_collate + T_h2d
```

若通过多 Worker 和预取与 GPU 计算重叠，关键不是总和，而是流水线最慢阶段能否持续低于 GPU 每 Step 消费时间。平均吞吐足够但 P99 超标，仍会周期性制造 Bubble。

## 3. 对象存储路径

对象存储没有 POSIX 目录语义。直接挂载成文件系统可能引入额外元数据和一致性转换。原生客户端通常通过 Range GET、Multipart、连接池和重试读取 Shard。

需要记录请求次数、对象大小、Range 大小、首字节延迟、重试、429/5xx、连接复用和实际接收带宽。重复下载与过小 Range 会消耗大量 QPS，而不是带宽。

### 3.1 先确认训练进程读的是哪个目录

访问对象存储有两条常见路径。SDK 直读时核对进程使用的端点、对象键、版本与身份。经文件系统读时，多了“声明 → 卷 → 容器内挂载点 → 文件名”这层翻译。以下以后一种为例：训练容器 `trainer` 要读 `/data/v13/index.json`，同一 Pod 的日志容器可以完全看不见这个目录。

```bash
kubectl -n train get pvc corpus-v13 -o wide
kubectl -n train get pod train-0 -o wide
kubectl -n train describe pod train-0
kubectl -n train get pod train-0 -o jsonpath='{range .spec.containers[*]}{.name}{" "}{.volumeMounts}{"\n"}{end}'
```

[卷的定义和容器挂载是两处配置](https://kubernetes.io/docs/tasks/configure-pod-container/configure-volume-storage/)。从训练容器的 `volumeMounts[].name` 找到 `spec.volumes[].name`，顺着 `persistentVolumeClaim.claimName` 找 PVC。`mountPath` 是容器内路径，`subPath` 如果存在则改变可见的起点。PVC 为 `Bound` 只说明声明和 PV 已绑定；Pod 若还在 `FailedMount`，先核对事件、节点插件与存储连接，训练脚本此时可能根本没运行。

假设容器已经启动，以下是**在相同挂载命名空间、以训练进程身份**查看的示例。精简镜像可能没有 `findmnt` 或 `namei`，可对照 `/proc/self/mountinfo` 和逐级 `stat`。目录元数据查询可能触发远端访问，先选单个已知文件。

```bash
id
findmnt -T /data -o TARGET,FSTYPE
namei -l /data/v13/index.json
stat -c '%a %u:%g %s %n' /data /data/v13 /data/v13/index.json
```

```text
uid=1000(train) gid=1000(train) groups=1000(train),3000(reader)
TARGET FSTYPE
/data  nfs4
755 0:0 /data                  # 以下为权限与属主摘录
750 0:4000 /data/v13
stat: cannot statx '/data/v13/index.json': Permission denied
```

只看传统 Unix 权限、无额外 ACL 时，进程既不是目录所有者也不在 4000 组，缺少穿过 `v13` 的执行权限。文件即使可读也到不了。目录的 `r` 用于列出名字，`x` 用于按名字查找。反过来，能列目录也不代表能打开文件。还要区分存储服务端身份映射、客户端凭据和容器内 UID；用管理员身份读通不能证明训练进程读得通。

### 3.2 改了 fsGroup，为什么新 Pod 仍然慢或被拒绝

`runAsUser` 和 `runAsGroup` 设定进程身份，Pod 的 `fsGroup` 可提供补充组，并对支持该机制的卷影响组属主和权限。先查进程实际组列表，再确定谁处理挂载：

```bash
kubectl -n train get pod train-0 -o jsonpath='{.spec.securityContext}{"\n"}'
kubectl get csidriver -o custom-columns='DRIVER:.metadata.name,POLICY:.spec.fsGroupPolicy'
```

- **kubelet 负责时**，检查或修改海量文件可能延长启动。`fsGroupChangePolicy: OnRootMismatch` 根据卷根目录决定是否递归处理。根目录已符合、子目录权限却有偏差时，它可能直接跳过，不是子树修复工具。
- **CSI 驱动负责时**，如果驱动声明 `VOLUME_MOUNT_GROUP`，组挂载交给驱动，Pod 的 `fsGroupChangePolicy` 不再控制这一步。`CSIDriver.spec.fsGroupPolicy` 是判断 kubelet 如何对待该卷的线索，不等于节点插件报告了上述能力。对照驱动文档与节点日志。
- **后端负责鉴权时**，给进程附加组不会授予对象存储访问权限。只有在确认授权模型后，才决定是修复组映射、访问策略还是数据发布时的目录权限。只读挂载也不会自动授予读权限。

见 [Pod 安全上下文](https://kubernetes.io/docs/tasks/configure-pod-container/security-context/)与 [CSIDriver 字段](https://kubernetes.io/docs/reference/kubernetes-api/storage/csi-driver-v1/)。最后用同一身份读出小型 Manifest，核对摘要，再按它指向的路径读一条实际样本。若经 Fluid 挂载，继续核对[源路径、缓存路径和版本](./08-Fluid数据集编排预热与缓存故障定位.md)。

## 4. Cache 层

缓存键必须绑定 Dataset Version、Object ETag/Checksum 和 Range。只按文件名缓存会在数据更新后返回旧内容。缓存状态包括：Missing、Downloading、Complete、Corrupt、Evicting；只有校验完成后才能发布给其他 Worker。

## 5. CPU 与内存路径

压缩解码、图片增强、Tokenization 可能受 CPU、内存带宽或 Python 调度限制。页缓存命中不代表数据已经能被 GPU 使用，仍要经过用户态处理、Batch 拼接和 H2D。

Pinned Memory 可以提高异步 DMA 效率，但不可换页，过量会挤压系统内存。`non_blocking=True` 只有在源 Buffer、Stream 和后续依赖满足时才可能与计算重叠。

## 6. 分布式训练放大效应

每个 Rank 独立读取相同 Shard 会放大回源；每个 Rank 速度不同时，Collective 会等待最慢者。Sampler 要保证：

- Rank 间分片不重复或重复可解释；
- Epoch 和 Shuffle Seed 可复现；
- Worker/World Size 改变后恢复语义明确；
- Checkpoint 保存数据迭代位置；
- 最后不完整 Batch 的处理一致。

## 7. 分层验证

```text
纯存储顺序读基线
→ 单Worker无Transform
→ 多Worker无GPU
→ 加Decode/Tokenize
→ 加Pinned Memory与H2D
→ 单卡训练
→ 单机多卡
→ 多机目标规模
```

每层保存吞吐和 P50/P95/P99，才能识别在哪一步出现退化。

参考：[PyTorch Data Loading](https://docs.pytorch.org/docs/stable/data.html)、[Amazon S3 Range GET](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)。
