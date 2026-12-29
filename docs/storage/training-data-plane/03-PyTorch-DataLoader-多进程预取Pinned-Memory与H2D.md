---
title: "PyTorch DataLoader、多进程预取、Pinned Memory 与 H2D"
sidebar_label: "03. DataLoader 与 H2D"
sidebar_position: 3
description: "理解 DataLoader Worker、队列、内存复制、NUMA 与异步 H2D，定位 GPU 等待数据的问题。"
tags: [PyTorch, DataLoader, Pinned Memory, H2D, NUMA]
---

# PyTorch DataLoader、多进程预取、Pinned Memory 与 H2D

## 1. DataLoader 流水线

以按下标取样、多进程并启用锁页的情形为例。`num_workers=0` 时读取与拼批在主进程执行，没有这一组跨进程队列；流式数据的样本顺序则由迭代器负责。

```text
Main Process生成Index
→ Index Queue
→ Worker读取/解码/Transform
→ Worker Result Queue
→ Pin Memory Thread
→ Main Process取得Batch
→ cudaMemcpyAsync H2D
→ GPU Stream消费
```

具体内部实现随 PyTorch 版本变化，但性能分析应围绕队列是否饥饿、Worker 是否阻塞、Batch 是否及时到达主进程。

## 2. 关键参数不是越大越好

| 参数 | 提升方向 | 代价/风险 |
| --- | --- | --- |
| `num_workers` | 并行 I/O 和 CPU 处理 | CPU 争用、内存和文件句柄 |
| `prefetch_factor` | 隐藏 I/O 抖动 | 预取 Batch 占用内存 |
| `persistent_workers` | 减少 Epoch 重建 | Dataset 更新和 Worker 状态 |
| `pin_memory` | 支持高效异步 H2D | 锁页内存压力 |
| `batch_size` | 提高 GPU 计算密度 | HBM、尾延迟和最后 Batch |

调参时一次改变一个因素，并记录 Data Wait 和 GPU Timeline。

## 3. 多进程内存

Linux `fork` 初始使用 Copy-on-Write，但父进程持有的大型 Python 对象被 Worker 访问或修改后可能复制。`spawn` 则需要 Pickle Dataset 和函数。Dataset 应避免在每个 Worker 复制巨大索引，可使用紧凑数组、内存映射或外部索引。

容器中的 `/dev/shm` 太小可能导致 Worker Bus Error；这不是 GPU 显存问题。

## 4. Worker Sharding

对于 IterableDataset，使用 Worker 信息和分布式 Rank 切分数据：

```text
global_worker_id = rank × workers_per_rank + worker_id
global_workers = world_size × workers_per_rank
```

然后按 `global_worker_id` 分配 Shard。否则多个 Rank/Worker 可能读取完全相同数据。

### 4.1 有索引的样本：先分给进程，再派给 Worker

纯数据并行下，父进程已经取得本副本的 `dp_rank` 和副本总数 `dp_size`。各副本使用相同的清单和种子，让 Sampler 先产生同一份全局顺序，再各自取一部分。不要在 Dataset 的 `__getitem__` 里再按 Worker 切一次索引。

```python
from torch.utils.data import DataLoader, DistributedSampler

sampler = DistributedSampler(dataset, num_replicas=dp_size, rank=dp_rank,
                             shuffle=True, seed=23, drop_last=False)
loader = DataLoader(dataset, batch_size=4, sampler=sampler,
                    num_workers=2, persistent_workers=True)
for epoch in range(epochs):
    sampler.set_epoch(epoch)
    for batch in loader:
        train_step(batch)
```

`set_epoch` 必须早于这一轮的 `iter(loader)`。否则即使 `shuffle=True`，也可能每轮都按相同顺序读取。它更新的是 Sampler，不会把主进程里改过的 Dataset 属性自动同步到常驻 Worker。如果数据增强依赖轮次，应显式传递轮次或重建相应实例。[两处丢尾参数](./02-Parquet-WebDataset-Safetensors与Dataset-Sharding.md)还会决定哪些样本真正进入模型。

### 4.2 数据流：先分清单，再打开文件

`IterableDataset` 的每个 Worker 都有自己的数据集实例。假设同一轮所有副本拿到**顺序相同**的 Shard 清单，Worker 数也相同。在训练进程中传入副本编号，避免在子进程内重新猜测分布式进程组。

```python
from torch.utils.data import IterableDataset, get_worker_info

class ShardStream(IterableDataset):
    def __init__(self, shards, dp_rank, dp_size, read_samples):
        self.shards = shards
        self.rank = dp_rank
        self.size = dp_size
        self.read_samples = read_samples

    def __iter__(self):
        info = get_worker_info()
        w, n = (info.id, info.num_workers) if info else (0, 1)
        first = self.rank * n + w
        stride = self.size * n
        for i in range(first, len(self.shards), stride):
            yield from self.read_samples(self.shards[i])
```

上例中的 `read_samples` 是调用方提供的单分片读取函数。在使用 `spawn` 的环境中应让它可以被序列化。2 个副本、每个 2 个 Worker、清单序号 0 到 9，四条流分别是 `0,4,8`、`1,5,9`、`2,6`、`3,7`。`num_workers=0` 时训练进程自己充当唯一读取者。先划清单能避免每个进程都下载全部文件后才过滤。

这段代码只保证**清单位置不重不漏**，不保证每个副本完成相同数量的反向传播。这里两个副本就分别拿到 6 和 4 个分片。再考虑分片长度不同，多进程流式自动拼批时 `drop_last=True` 还会对每个 Worker 的尾批生效。同步训练必须预先约定共同步数、补齐或不均匀输入处理方式；否则一边退出，另一边可能卡在下一次集合通信。见 [PyTorch 数据加载语义](https://docs.pytorch.org/docs/2.12/data.html)。

## 5. Pinned Memory 与异步 H2D

Pinned Memory 不能被 OS 换出，DMA 可以直接访问。要实现重叠：

- 源 Tensor 位于 Pinned Memory；
- 使用非阻塞 Copy；
- Copy 与计算放在可并行 Stream；
- Buffer 生命周期覆盖异步操作；
- GPU 后续计算建立正确依赖。

只设置 `pin_memory=True` 不等于 H2D 已与计算重叠，应在 Nsight Systems 或 PyTorch Profiler 中验证。

## 6. NUMA

Worker CPU、内存分配、NIC/NVMe 和 GPU 应尽量位于相同 NUMA 域。跨 Socket 读取会消耗互连并增加 H2D 延迟。Slurm/Kubernetes CPU Pinning 后，还要确认 DataLoader Worker 继承的 CPUSet 是否覆盖足够本地 Core。

## 7. 故障定位

| 现象 | 检查 |
| --- | --- |
| GPU 周期性空洞 | Result Queue、远端 P99、GC、Checkpoint |
| Worker 退出 | stderr、`/dev/shm`、OOM、文件损坏 |
| Worker 越多越慢 | CPU/内存带宽、锁、存储并发、线程过量 |
| H2D 很慢 | Pinned、NUMA、PCIe、Batch碎片 |
| 每个 Epoch 停顿 | Worker 重建、Shuffle、缓存失效 |

## 8. 预取的内存预算

设 Rank 数为 R，每 Rank 有 W 个 Worker，每 Worker 预取 F 个 Batch，每 Batch 展开后约 B 字节。可用 `R × W × F × B` 估算这部分在途 Batch 的容量级别，而不是整个进程组 RSS 的精确公式；解码临时对象、主进程当前 Batch、锁页副本和缓存还会增加占用。

教学条件 R=8、W=4、F=2、B=256 MiB，预取部分约为 16 GiB。把 W 从 4 提高到 16 后，该项就约为 64 GiB，尚未计算其他内存。这解释了为什么增大 Worker 后可能在主机内存或 `/dev/shm` 失败，而不是更快喂满 GPU。

这里的 R 必须和预算范围一致。若 8 个进程均匀分布在两个节点，每个节点的估算是 8 GiB；若每进程独立一个 Pod，则每个 Pod 约 2 GiB。在途任务可能还没读完，进程间共享的张量也可能在多个进程 RSS 里被重复计数，因此不能把 16 GiB 直接填进每个 Pod 的 `/dev/shm`。

共享内存用于进程间交换数据，锁页内存用于配合设备传输，二者都消耗主机资源但不是同一个池。先看[共享内存挂载与容器上限](./06-本地NVMe缓存小文件元数据与数据加载雪崩.md)，再看进程退出原因。若只有拉高并发才出错，固定样本与批大小，先降低预取深度，再单独改变 Worker 数；单进程对照时关闭常驻 Worker、不指定多进程预取参数。若仍在同一文件报错，应查分片完整性和解码异常。

## 9. 串行时间与流水线周期

假设准备一个 Batch 需 60 ms、H2D 需 10 ms、计算需 80 ms。完全串行约为 150 ms；若三阶段能在不同 Batch 间充分重叠，稳态周期的理想下界由最慢阶段决定，约为 80 ms。首个 Batch 和流水线排空仍有额外时间。

若准备时间偶尔达到 200 ms，预取队列可以吸收部分抖动，但不能弥补长期平均生产速度不足。判断方向应观察队列是否持续被耗尽与 GPU 时间线，而不是只比较一次平均文件读速。

## 10. 异步操作的正确性

异步 H2D 返回时数据可能仍在传输。源内存不得提前修改或复用，目标 Tensor 被计算使用前需要正确流依赖。使用独立 Copy Stream 后，还应处理跨流同步和内存生命周期，不能只把 `non_blocking=True` 当作完成证明。

CPU 解码是瓶颈时，GDS 不会自动替应用完成图片解码或 Tokenization；页缓存命中也不代表数据已经在 HBM。优化必须找到关键路径中的实际慢阶段，见[数据完整路径](./01-训练数据从对象存储到GPU的一次完整路径.md)。

## 11. 掌握检查

为什么 Worker 翻倍不一定吞吐翻倍？共享 CPU、存储、内存带宽与锁会限制扩展。为什么 Copy 更快而 Step 不变？Copy 可能早已被计算隐藏，或者瓶颈在准备和尾部 Rank。

参考：[PyTorch DataLoader](https://docs.pytorch.org/docs/stable/data.html)、[PyTorch Performance Tuning Guide](https://docs.pytorch.org/tutorials/recipes/recipes/tuning_guide.html)。
