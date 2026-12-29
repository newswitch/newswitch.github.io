---
title: "GPU 性能分析：先找空闲窗口，再分析 Kernel"
sidebar_label: "00. GPU 性能分析学习路线"
sidebar_position: 0
description: "从时间线、拓扑与 Roofline 判断该看数据供给、通信还是设备计算。"
tags: [GPU, Nsight, 性能]
---

# GPU 性能分析：先找空闲窗口，再分析 Kernel

同一个批次从 100 ms 增加到 160 ms，如果 CUDA Kernel 总时间没有明显变化，先找新增的 60 ms 在哪里。多条 Stream 之间可能重叠，不要直接把各项耗时相加当作端到端延迟。

| 问题 | 读哪篇 | 下一步依据 |
| --- | --- | --- |
| 卡上有没有活干 | [Nsight Systems 时间线](./03-Nsight-Systems端到端时间线分析.md) | 对齐 CPU 提交、拷贝、通信和 Kernel 空档 |
| 搬运为什么慢 | [NUMA、PCIe 与中断亲和性](./02-NUMA-PCIe与中断亲和性实验.md) | 保持批次和传输方向不变，比较设备与内存位置 |
| 已经定位到耗时 Kernel | [Roofline](./01-GPU-Roofline性能模型.md) → [Nsight Compute](./04-Nsight-Compute-CUDA-Kernel分析.md) | 用算术强度判断候选上限，再查实际流量和停顿 |
| 想从算子回到请求 | [PyTorch Profiler](../../sre/performance/05-PyTorch-Profiler训练与推理分析.md) → [容量曲线](../../sre/performance/06-LLM压测容量曲线与成本模型.md) | 确认优化发生在关键路径，并复核同一负载下的延迟和吞吐 |

只知道某个进程占用显存时，先读[执行模型](../cuda/01-CUDA执行模型与Kernel性能基础.md)。如果同时看到主机分配停顿，查[主机内存与 GPU 卡顿](../cluster/troubleshooting/13-H200推理卡顿与主机透明大页排查.md)。跨服务排队和容量问题由[性能工程](../../sre/performance/00-性能工程学习路线.md)继续。
