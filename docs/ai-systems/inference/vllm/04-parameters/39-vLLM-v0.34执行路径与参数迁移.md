---
title: "vLLM v0.34 执行路径、KV 内存规划与参数迁移"
sidebar_label: "39. v0.34 执行路径与参数迁移"
sidebar_position: 39
description: "以 vLLM v0.34.0 正式版解释 GPU Model Runner V2、可扩展 KV Cache、预热后容量确定、新默认值及旧配置迁移。"
tags: [vLLM, Model Runner V2, KV Cache, CUDA Graph, 版本迁移]
---

# vLLM v0.34 执行路径、KV 内存规划与参数迁移

同一条启动命令换一个镜像，可能得到不同的 KV 容量、启动耗时和执行路径。原因不一定是性能退化，而可能是默认执行器、缓存分配和依赖已经改变。

本文固定 **upstream vLLM v0.34.0 正式版、NVIDIA CUDA 路径**。本模块中 v0.23.0 源码笔记与 v0.31.0 参数表仍保留各自的适用版本；它们的类名、默认值和初始化顺序不能直接视为 v0.34.0 的实现。

## 1. Engine V1 与 Model Runner V2 是两件事

Engine 是接收请求、调度、管理 KV、协调执行和返回结果的一套引擎。Model Runner 是 Worker 内部准备设备输入并执行模型的组件。两者位于不同层，版本名称不能互换。

```mermaid
flowchart TD
    A["HTTP / SSE 与请求处理"] --> B["AsyncLLM / EngineCoreClient"]
    B --> C["EngineCore：仍属于 V1 引擎"]
    C --> D["Scheduler 与 KVCacheManager"]
    D -->|"SchedulerOutput：本轮控制信息"| E["Executor：分发执行并协调 Rank"]
    E --> F["Worker：设备与通信环境"]
    F --> G["GPU Model Runner V2"]
    G --> H["模型、Attention、Sampling 与 Kernel"]
    H -->|"Token / 执行结果"| C
    C --> I["输出处理、反分词与 SSE"]
```

v0.34.0 只保留 GPU Model Runner V2，**不是发布了一个名为 Engine V2 的引擎**。旧环境变量 `VLLM_USE_V2_MODEL_RUNNER=0` 已不能作为回退方式，应从此版本的配置中移除。[v0.34.0 发布说明](https://github.com/vllm-project/vllm/releases/tag/v0.34.0)。

### 1.1 控制消息不等于模型数据

Scheduler 告诉执行侧“哪些请求各执行多少 Token、使用哪些 Block”。模型权重和 KV Tensor 位于各 Rank 的设备内存，不会每一步随调度消息在 API Server 与 GPU 之间完整搬运。

因此，IPC 变慢、CPU 准备变慢、单卡 Kernel 变慢和 TP 集合通信变慢，是不同的性能问题。不能看到低 GPU 利用率，就把它们统称为显卡性能不足。

### 1.2 新旧源码入口

| 职责 | v0.23.0 阅读入口 | v0.34.0 阅读入口 |
| --- | --- | --- |
| EngineCore | `vllm/v1/engine/core.py` | 同一职责入口，内部流程已演进 |
| Worker | `vllm/v1/worker/gpu_worker.py` | 同一职责入口，初始化与缓存处理已演进 |
| GPU Runner | `vllm/v1/worker/gpu_model_runner.py` | `vllm/v1/worker/gpu/model_runner.py` |
| Logits Processor 扩展 | 旧 Runner 的扩展接口 | `vllm.v1.worker.gpu.sample.logits_processor` |

新 Runner 仍使用 `GPUModelRunner` 类名。阅读 [v0.34.0 Model Runner](https://github.com/vllm-project/vllm/blob/v0.34.0/vllm/v1/worker/gpu/model_runner.py) 时，应从请求状态、输入准备、前向和采样向下追踪，不能因为类名相同就假定内部状态对象没有变化。

## 2. 可扩展 KV Cache 改变了什么

旧式规划通常先估计非 KV 峰值，确定缓存池大小，再进行后续编译和图捕获。这要求为后续开销提前留量：留多了浪费 KV，留少了可能在预热阶段 OOM。

可扩展 KV Cache 将地址预留与最终物理内存容量区分开来。缓存视图先满足初始化需要，随后结合真实预热开销确定最终容量。**预留地址范围不等于已经占用同等大小的 HBM**；也不意味着运行时 HBM 可以无限增长。

v0.34.0 的关键顺序是：

```mermaid
flowchart TD
    A["初始化设备、通信组并加载权重"] --> B["获取 KV Spec、解析布局并检查支持条件"]
    B --> C["Profile 与初步 KV 配置"]
    C --> D["初始化可扩展缓存与所需视图"]
    D --> E["编译、Warmup、必要的 Graph Capture"]
    E --> F["预热后确定最终物理 KV 容量"]
    F --> G["同步最终 Block 容量并提供服务"]
```

这不是“整个启动都先 Graph、后 KV”。初始化时仍需要 KV Spec、布局和可用缓存视图；变化在于最终容量可以延后确定。[v0.34.0 EngineCore 缓存初始化](https://github.com/vllm-project/vllm/blob/v0.34.0/vllm/v1/engine/core.py)。

如果模型或执行组合不支持可扩展路径，引擎会检查并禁用它。排障先看最终配置和回退原因，不要仅凭版本号假定每个模型都走同一分支。

## 3. 三种内存预算不能混用

### 3.1 自动规划

在支持的可扩展路径上，不显式设置 `gpu_memory_utilization` 时，解析后的默认比例为 `1.0`。关闭该路径时，默认比例仍为 `0.9`。原始字段的 `None` 表示未指定，不等于禁用预算。[v0.34.0 CacheConfig](https://github.com/vllm-project/vllm/blob/v0.34.0/vllm/config/cache.py)。

这不表示所有显存都交给 KV。权重、运行时、Workspace 和图相关开销仍然存在；“最终可用 KV”与“物理总显存”是不同量。

### 3.2 显式比例

显式的 `--gpu-memory-utilization 0.85` 仍是人为设置的实例预算，不会因为升级而自动消失。共享设备上还有其他进程、权重更新 Buffer 或额外 Connector 分配时，应单独规划余量。

比例不是隔离机制：两个进程各设置 `0.5`，并不等于硬件替它们各划出不可侵犯的一半显存。其他进程在服务启动后继续分配内存，也可能破坏启动时的容量假设。

### 3.3 固定 KV 字节数

`--kv-cache-memory-bytes` 直接指定每卡 KV 字节预算，优先于 `gpu_memory_utilization`。固定值绕过部分自动推导，但不免除模型执行和预热需要的内存。

例如，“固定 20 GiB KV”不是“整个进程最多使用 20 GiB”。必须另外容纳权重和非 KV 开销；替换模型或并行配置后，旧字节值不一定安全。

## 4. 默认 Block Size 变成 64 的影响

v0.34.0 的通用默认 Block Size 从 16 变为 64；ROCm Paged Attention 仍有使用 16 的例外。最终粒度还受平台、模型和 Attention Backend 约束。[v0.34.0 发布说明](https://github.com/vllm-project/vllm/releases/tag/v0.34.0)。

Block Size 是每块容纳的 Token 数，不是请求并发，也不是 CUDA Thread Block。

以一个未共享前缀、需要保存 70 个 Token 的简化缓存为例：

| 配置 | Block 数 | Token 槽位 | 尾块空槽 |
| --- | --- | --- | --- |
| 显式 `block_size=16` | 5 | 80 | 10 |
| `block_size=64` | 2 | 128 | 58 |

更大的 Block 减少块数量与部分管理开销，但短序列尾块可能更浪费。由此不能直接推出性能一定变差：实际收益还取决于 Kernel、访问粒度、前缀分布和缓存布局。

比较新旧容量时，应同时保存 **Block 数、Block Size、每块字节数与最终 Token 容量**。只比较日志里的 `num_blocks` 会误判。

## 5. 迁移时先排除失效配置

| 旧配置或假设 | v0.34.0 处理方式 |
| --- | --- |
| `VLLM_USE_V2_MODEL_RUNNER=0` | 删除；不能用于恢复已移除的 Runner |
| 默认 Block 一定为 16 | 根据最终布局确认；需要对照时显式指定受支持的粒度 |
| 默认显存比例永远为 0.9 | 区分可扩展和非可扩展路径 |
| 所有 KV 容量都在 Graph 前确定 | 检查预热后的最终容量 |
| 旧自定义 Logits Processor 直接可用 | 按新接口迁移并验证采样行为 |
| `fp_quant`/QuTLASS 或 Marlin W4A8 配置继续可用 | 这些路径有删除项；先检查目标制品和受支持的量化后端 |

不同量化实现不能只换一个名称就宣称数值等价。权重格式、Scale、输入量化和硬件支持都要匹配；先保证模型能被正确解释，再比较性能。

## 6. Serve 与 Bench 应如何配套

下面是配置形态示例，假定模型已经在本地，实际长度、dtype 和并行度需与模型及硬件匹配：

```bash
vllm serve /models/Qwen \
  --served-model-name qwen-prod \
  --host 0.0.0.0 --port 8000 \
  --dtype bfloat16 \
  --max-model-len 32768 \
  --max-num-seqs 64 \
  --max-num-batched-tokens 8192
```

未写显存比例不等于任何共享设备都安全；这是让兼容路径自动规划的示例。受控共享环境应加入经过计算的预算。

升级前后分别保存本地帮助，不要从旧文推断新增或删除的 Benchmark 参数：

```bash
vllm --version
vllm serve --help=all
vllm bench serve --help
vllm collect-env
python -m pip check
```

公平比较需要固定请求输入/输出分布、到达率、并发、缓存冷热状态和完成标准。若新版本吞吐增加，还应区分收益来自更多 KV、不同批量、不同 Runner 还是更快 Kernel，不能直接归因于某一个参数。

## 7. 性能与故障应按哪条路径分析

| 现象 | 首先核对 |
| --- | --- |
| Graph 后仍出现缓存容量日志 | 是否正在进行预热后的最终容量确定 |
| Block 数减少但容量上升 | Block Size、布局和每块字节是否变化 |
| 命令相同，吞吐变了 | 最终 KV、调度默认值、Backend 与请求集 |
| 模型加载成功，启动仍 OOM | Workspace、Graph、缓存预算和其他进程 |
| 低利用率但 TTFT 高 | 前端、Scheduler、Runner CPU 准备、慢 Rank，而不只看 KV |
| 升级后启动立即失败 | 已删除参数、环境变量、量化路径和依赖约束 |

临时使用 `--no-enable-extensible-kv-cache` 可构造旧式内存规划的对照，但它不恢复旧 Runner，也不保证全部行为回到旧版本。关闭 CUDA Graph 同样会改变执行和内存路径，不能把“关闭后恢复”直接解释为 Graph 本身有缺陷。

## 8. CUDA 与 Ascend 的版本不能直接拼装

本文不适用于把 vLLM-Ascend 的上游包单独升级为 v0.34.0。Ascend 正式配套单独阅读[版本兼容矩阵与镜像标签](../../vllm-ascend/04-vLLM-Ascend版本兼容矩阵与镜像标签选择.md)。NPU Runner、ACLGraph、CANN 与 HCCL 有独立实现和支持范围。

同样，PyTorch 或 Transformers 出现更高正式版，不代表当前推理镜像应独立升级这些依赖。先满足框架依赖与硬件矩阵，再决定是否更换整个运行环境。

## 9. 练习与答案

**问题：日志仍写 V1，为什么代码已经使用 Model Runner V2？**

答案：V1 指引擎体系，V2 指 Worker 内部的模型执行器。二者不是同一个版本维度。

**问题：80 GiB 显卡解析到比例 1.0，是否有 80 GiB KV？**

答案：不是。权重、执行工作区、运行时和图等都占内存；最终 KV 以该分支的容量确定结果为准，不能将比例乘总容量直接当 KV。

**问题：为什么只比较 `num_blocks` 不够？**

答案：不同 Block Size 和布局中，一个 Block 代表的 Token 与字节不同。应比较最终 Token 容量和字节容量，再观察真实驻留请求与延迟。

**问题：关闭可扩展缓存后正常，能证明缓存实现有 Bug 吗？**

答案：不能。关闭后同时改变容量、分配和预热路径。先区分其他进程干扰、预算不足、模型支持回退和真实实现错误。

## 10. 固定版本资料

- [v0.34.0 Serve CLI](https://docs.vllm.ai/en/v0.34.0/cli/serve/)
- [v0.34.0 EngineCore](https://github.com/vllm-project/vllm/blob/v0.34.0/vllm/v1/engine/core.py)
- [v0.34.0 GPU Worker](https://github.com/vllm-project/vllm/blob/v0.34.0/vllm/v1/worker/gpu_worker.py)
- [v0.34.0 GPU Model Runner](https://github.com/vllm-project/vllm/blob/v0.34.0/vllm/v1/worker/gpu/model_runner.py)
- [v0.34.0 CacheConfig](https://github.com/vllm-project/vllm/blob/v0.34.0/vllm/config/cache.py)
