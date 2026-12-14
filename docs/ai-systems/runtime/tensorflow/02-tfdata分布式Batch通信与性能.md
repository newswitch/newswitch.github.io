---
title: "TensorFlow tf.data、分布式 Batch、通信与性能"
sidebar_label: "02. TensorFlow tf.data、分布式 Batch、通信与性能"
sidebar_position: 2
description: "解释数据预取、缓存、分片、分布式策略和全局 Batch，分析输入、计算、通信和同步等待。"
tags: [TensorFlow, Keras, AI运行时]
---

# TensorFlow tf.data、分布式 Batch、通信与性能

## 1. 数据路径

读取 → 解析/解码 → Shuffle → Batch → Prefetch → 设备计算。每一阶段都消耗 CPU、内存、I/O 或网络，AUTOTUNE 不是无限资源，也不保证所有平台最优。

cache 放在不同阶段，会缓存不同体积和内容；先增强再缓存可能把随机增强固定，缓存全部大数据可能耗尽内存。[tf.data 性能](https://www.tensorflow.org/guide/data_performance)。

```python
dataset = tf.data.Dataset.from_tensor_slices([1, 2, 3, 4])
dataset = dataset.batch(2).prefetch(tf.data.AUTOTUNE)
```

这里只说明合成数据与批次，不读取真实文件或训练。真实管道需要明确数据版本、随机种子、分片和重复策略。

## 2. Batch 口径

Global Batch、Per-replica Batch 和梯度累积的有效 Batch 不同。两台机器各 4 个设备，每设备 2 条样本，同步一步的 Global Batch 为 16；累积 4 步时等效处理 64 条，但优化器更新、归一化与学习率策略仍需按训练实现核对。

增加 Batch 可提高吞吐，也可能提高内存和延迟并改变优化轨迹，不能只比较 Step/s 而忽略样本/秒与质量。

## 3. 分布式策略

MirroredStrategy 面向适用单机多设备同步，MultiWorkerMirroredStrategy 等面向多工作者，ParameterServerStrategy 是另一种组织方式。它们的协调、变量和故障行为不同，不统一称为“自动 DDP”。

多 Worker 需要一致的集群配置、设备、程序与数据分片；TF_CONFIG 示例：

```json
{"cluster":{"worker":["train01.example.invalid:12345","train02.example.invalid:12345"]},"task":{"type":"worker","index":0}}
```

这只是角色坐标，不创建节点或开放端口；不同进程需正确 task，不能全部设 index 0。[分布式训练](https://www.tensorflow.org/guide/distributed_training)。

## 4. 通信 Hang 的证据

通信等待可能由网络、设备失败、某 Worker 提前异常、分支/Step 不一致或输入耗尽引起。集体通信栈报错不等于网络根因；先收齐各 Worker 最早错误、Step、Batch、数据和版本。

计算、输入和通信时间还可能重叠，不能把各工具累计时间机械相加。GPU 异步执行的计时需要正确同步/Profiler，Python 调用耗时不等于设备完成时间。

## 5. 性能验证

固定模型/数据版本、精度、Batch、设备、缓存冷热和 Worker 数；比较首步、稳态样本/秒、尾延迟、质量、内存和通信。只提高 tf.data 并发可能把压力推给存储和 CPU，需逐层归因。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：8 个设备各处理 2 条，Global Batch 是多少？**

答：同步一步通常为 16；若有累积、过滤或不等长输入，还要按真实实现计算，不能只看某个参数名。

**问：AllReduce 卡住是否直接说明交换机丢包？**

答：不能，某 Worker 异常、输入或执行顺序不一致也会让其他节点等待，应先找所有节点最早分歧。
