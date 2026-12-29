---
title: "本地 NVMe 缓存、小文件元数据与数据加载雪崩"
sidebar_label: "06. NVMe 缓存与小文件治理"
sidebar_position: 6
description: "设计可重建节点缓存，治理小文件元数据压力，并防止大规模训练同时回源造成数据加载雪崩。"
tags: [NVMe, 小文件, 元数据, 缓存, 雪崩]
---

# 本地 NVMe 缓存、小文件元数据与数据加载雪崩

## 1. 小文件为什么昂贵

读取 1 TiB 大文件主要消耗带宽；读取一亿个 10 KiB 文件会消耗 Open、Lookup、Permission、Close、网络往返和小随机 I/O。即使总量接近，后者也可能先把元数据服务打满。

解决顺序通常是：离线打包为 Shard、减少目录遍历、使用 Manifest、再考虑缓存。给小文件系统增加更多带宽不能消除元数据瓶颈。

## 2. 本地 NVMe 缓存结构

```text
Dataset Manifest
→ 计算Content Key
→ 获取Download Lock
→ 写入临时文件
→ 校验Checksum
→ fsync/rename发布Complete
→ 更新访问时间和引用
```

读取者只使用 Complete 对象。下载失败或节点重启后，临时文件可被识别和清理。

## 3. 容量水位

缓存不能使用完系统盘。建议分独立文件系统，设置：

- High Watermark：开始逐出；
- Low Watermark：停止逐出；
- Reserved Space：留给临时下载和系统；
- Min Free Inodes：防止 inode 耗尽；
- Per-Dataset/Tenant Quota；
- 最大并发下载和写带宽。

逐出时避开正在使用和正在下载的对象，可通过引用计数、Lease 或原子 Pin 标记。

### 3.1 缓存目录没满，为什么 Pod 已经被驱逐

先确定缓存落在哪里。默认 `emptyDir` 使用节点提供的本地介质，不保证是专用 NVMe。下面是 Pod 的 `spec` 片段，只用于说明三个上限的关系：

```yaml
containers:
  - name: trainer
    image: registry.example.com/trainer:v13
    resources:
      requests:
        ephemeral-storage: 48Gi
        memory: 12Gi
      limits:
        ephemeral-storage: 60Gi
        memory: 24Gi
    volumeMounts:
      - {name: cache, mountPath: /cache}
      - {name: shm, mountPath: /dev/shm}
volumes:
  - name: cache
    emptyDir:
      sizeLimit: 50Gi
  - name: shm
    emptyDir:
      medium: Memory
      sizeLimit: 8Gi
```

假设只有这一个容器。调度器用 `48Gi` 的请求参与放置，并不替进程预留 48 GiB 的独占磁盘。缓存目录用 46 GiB，容器可写层与日志又用了 16 GiB，总计 62 GiB。目录尚未达到 50 GiB，但在 kubelet 能正确计量的节点上，已经超过 Pod 临时存储限制，可能被驱逐。反过来，节点整体磁盘或 inode 紧张时，即使单 Pod 没超限也可能受影响。

`/dev/shm` 在这里是 tmpfs，写入的页计入内存，不再加到 62 GiB。`8Gi` 是该卷上限，不是额外赠送的内存。若其余内存已占 21 GiB，再写 5 GiB 不可回收的共享页，在没有足够回收空间时可能先触发内存 OOM。另见 [Kubernetes 本地临时存储计量](https://kubernetes.io/docs/concepts/storage/ephemeral-storage/)。

```bash
kubectl -n train describe pod train-0
kubectl describe node gpu-node-01
# 以下在训练容器内查看
df -hT /cache /dev/shm
df -i /cache
```

`df` 看挂载文件系统，不是 Pod 账单。先读事件中的资源名、驱逐消息与容器上次退出原因，再看挂载类型和节点条件。定期目录扫描可能漏算已删除却仍被进程打开的文件；单独挂载的目录还要确认所在文件系统是否受 kubelet 计量。专用 `hostPath` 缓存不能依赖这份 Pod 限额兜底，需要单独的水位和回收机制。[选择本地卷](../ai-workloads/03-本地NVMe与Local-PV实践.md)与[调整预取深度](./03-PyTorch-DataLoader-多进程预取Pinned-Memory与H2D.md)解决的是不同问题。

## 4. 数据加载雪崩

常见触发：新模型同时扩容、节点重启、缓存版本整体失效、训练整批开始。所有节点在同一时刻访问同一对象，导致对象存储、元数据服务、网关和网络同时过载。

缓解方法：

- Singleflight：同节点同对象只下载一次；
- 分批预热和随机抖动；
- 全局下载并发/带宽限制；
- P2P 或分层 Cache；
- 热点对象提前放置；
- 回源 429/5xx 使用有界退避；
- 扩容准入考虑缓存就绪。

## 5. NVMe 自身边界

长时间缓存写入会消耗寿命并引发 GC 尾延迟。监控 SMART、Media Error、Percentage Used、温度、写放大、队列深度和 P99。文件系统挂载参数、Discard 和 RAID/LVM 也会影响结果。

## 6. 故障处理

本地 Cache 必须可丢弃、可重建，不作为唯一事实源。节点故障不需要复制所有缓存；重建时使用不可变 Manifest。发现校验失败立即隔离对象，不能把损坏数据继续提供给多个 Rank。

## 7. 验证

分别测 Cold/Warm Cache、单节点/多节点、单 Shard/完整工作集，并注入对象存储限流、NVMe 空间不足、下载中断和校验失败。观察 Time to First Batch、回源 QPS、Cache Hit、逐出和 GPU Data Wait。

参考：[Linux Filesystem Caching](https://docs.kernel.org/filesystems/caching/index.html)、[NVMe Specifications](https://nvmexpress.org/specifications/)。
