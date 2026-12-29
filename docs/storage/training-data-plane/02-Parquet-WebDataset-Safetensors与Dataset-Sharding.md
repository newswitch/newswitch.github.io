---
title: "Parquet、WebDataset、Safetensors 与 Dataset Sharding"
sidebar_label: "02. 数据格式与 Sharding"
sidebar_position: 2
description: "根据样本结构、顺序读取、随机访问和安全边界选择数据格式，并设计可复现 Shard。"
tags: [Parquet, WebDataset, Safetensors, Sharding, Dataset]
---

# Parquet、WebDataset、Safetensors 与 Dataset Sharding

## 1. 格式决定 I/O 形状

| 格式/组织 | 优势 | 主要边界 |
| --- | --- | --- |
| 大量独立文件 | 直观、单样本更新简单 | Open/Stat/List 风暴，随机 I/O |
| TAR/WebDataset Shard | 顺序读取、适合对象存储 | 更新需重建 Shard，索引与恢复要设计 |
| Parquet | 列裁剪、压缩、统计信息 | 多媒体二进制与训练访问方式需验证 |
| Safetensors | Tensor 元数据清晰、避免 Pickle 执行 | 主要解决 Tensor 制品，不是通用样本格式 |

格式没有绝对优劣，要用实际 Sample 大小、字段选择、Shuffle 和恢复需求决定。

## 2. Shard 大小

Shard 太小会增加对象 QPS、TLS、Open 和调度开销；太大则降低并行度、失败重试粒度和 Shuffle 随机性。可以从以下约束求候选范围：

```text
Shard读取时间应显著大于请求固定开销
单节点并发Shard数应足以填满带宽
失败重试成本应可接受
缓存容量能容纳工作集
Shard数量应覆盖最大并行Worker数
```

最终通过基准选择，而不是照抄固定的 1 GiB 或 10,000 样本。

## 3. Manifest 与不可变版本

Dataset Version 应包含：

- Manifest ID 和生成代码 Revision；
- 每个 Shard 的 URI、字节数、样本数、Checksum；
- Schema、Tokenizer、预处理版本；
- 全局样本数和过滤规则；
- 数据许可、来源和敏感等级；
- Train/Validation/Test 划分。

训练引用不可变 Manifest，而不是可覆盖的目录前缀。

## 4. Shuffle

完全全局随机会破坏顺序读取。常见折中是：

```text
先打乱Shard顺序
→ 每Rank领取不同Shard
→ 在内存Buffer内打乱Sample
```

Buffer 越大随机性越好但内存更多。需要验证统计效果，而不是只确认调用了 `shuffle()`。

## 5. 分布式切分

Shard 数不能被 World Size 整除时，要明确尾部策略。Elastic 恢复时如果只保存 Epoch，不保存 Shard 和 Sample Offset，可能重复或跳过大量样本。

可恢复状态至少包括 Dataset Version、Epoch、RNG State、Shard 顺序、当前 Shard 和局部位置。对于 IterableDataset，多进程 Worker 还需避免每个 Worker 从头遍历全部数据。

### 5.1 两个 drop_last，丢的是同一批样本吗

取可按下标访问的 Map-style Dataset，样本编号 0 到 10。只做数据并行，两个副本，每个副本一次取 4 个样本，先关闭洗牌。PyTorch 的 [DistributedSampler](https://docs.pytorch.org/docs/2.12/data.html#torch.utils.data.distributed.DistributedSampler) 先分**索引**，DataLoader 再把每个进程拿到的索引组装成**批次**。

```text
Sampler 不丢尾：索引总数从 11 补到 12
rank 0: [0,2,4,6] [8,10]
rank 1: [1,3,5,7] [9, 0]  ← 0 是补进来的

Sampler 丢尾：索引总数从 11 截到 10
rank 0: [0,2,4,6] [8]
rank 1: [1,3,5,7] [9]
```

| Sampler 丢尾 | Loader 丢尾 | 全组交给模型的样本次数 | 真正不同的 ID 数 |
| --- | --- | ---: | ---: |
| 否 | 否 | 12 | 11 |
| 是 | 否 | 10 | 10 |
| 否 | 是 | 8 | 8 |
| 是 | 是 | 8 | 8 |

最后两行相同只是本例的巧合。换成 **7 个样本**，Sampler 补齐后每份正好 4 个，Loader 丢尾也会留下重复项；若 Sampler 先丢尾，每份只剩 3 个，Loader 再丢尾就没有一个完整批次了。训练时要核对每步实际权重和有效批大小；验证集上直接把两个副本的结果求和，重复样本会改变指标，应明确哪些位置是填充，或选择不会重复且能处理不等长输入的评估方法。

### 5.2 谁应该看到同一份样本

同一个模型并行组内的进程可能需要相同的输入，也可能由一个进程读完再分发。应先找出**独立消费样本的数据并行副本**，而不是把所有 GPU 的全局序号直接当成样本切分编号。假设 8 个进程按 2 路张量并行组成 4 个数据副本，若框架要求同组共用输入，却对 8 个进程做互斥切分，组内可能在计算不同样本。

核对时选一个小型固定清单，记录 `manifest_id、epoch、dp_rank、step、sample_id、padding`。先在每个数据副本上选一个代表，剔除计划内的补齐，再比较实际覆盖集合和出现次数。只对总数会漏掉“重复 1 个、缺失 1 个”。对于顺序流，应改在迭代器内[按副本与 Worker 分配分片](./03-PyTorch-DataLoader-多进程预取Pinned-Memory与H2D.md)，不要再叠加一次框架的自动切分。

## 6. 数据安全

不要加载不可信 Pickle 制品。Safetensors 降低 Tensor 反序列化执行风险，但模型目录中的 Python Remote Code、Tokenizer 插件和自定义 Loader 仍需审查。Manifest 的 Checksum 用于完整性，不替代签名和来源证明。

## 7. 验收

- 依据补齐、过滤与丢尾策略，能从原始样本数推导实际消费数；
- 无意外重复、遗漏或跨集合泄漏；
- 相同 Seed 和版本可以复现顺序；
- World Size 改变后的恢复行为有测试；
- Shard 损坏能被 Checksum 发现；
- 实际训练字段裁剪和解码成本符合基准。

参考：[WebDataset](https://webdataset.github.io/webdataset/)、[Apache Parquet](https://parquet.apache.org/docs/)、[Safetensors](https://huggingface.co/docs/safetensors/)。
