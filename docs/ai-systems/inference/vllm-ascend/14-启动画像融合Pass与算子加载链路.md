---
title: "vLLM-Ascend 启动画像：从虚拟输入、融合 Pass 到算子加载"
sidebar_label: "14. 启动画像、融合与算子加载"
sidebar_position: 14
description: "沿 Worker 初始化、profile_run、dummy forward、编译模式注册和设备算子加载，解释启动阶段的依赖与错误传播。"
tags: [vLLM-Ascend, 启动画像, AICPU, torch.compile, 源码分析]
---

# vLLM-Ascend 启动画像：从虚拟输入、融合 Pass 到算子加载

模型服务在没有用户请求时，也可能执行真实的前向计算、占用设备内存并加载算子代码。启动画像不仅是“热一下模型”，而是让引擎知道执行需要多少资源，同时为后续高性能路径做准备。这解释了为什么权重已经加载，Worker 仍可能在编译或算子准备阶段失败。

本篇以 **vLLM-Ascend v0.30.0 的 Worker 与 NPU Model Runner V1 源码**说明主线；不同 Runner、模型、缓存和图模式有分支。旧版故障记录保留原版本，不把本篇的函数顺序当作所有版本的固定协议。upstream CUDA 的启动流程见[对应文章](../vllm/01-architecture/02-vllm-serve启动与初始化全流程.md)。

## 1. 先画正常启动，再讨论故障

```mermaid
flowchart TD
    A["配置、平台插件与进程创建"] --> B["Worker：设备、通信与 Runner 初始化"]
    B --> C["加载模型及本 Rank 权重"]
    C --> D["启动画像<br/>虚拟输入前向可能触发编译与算子准备"]
    D --> E["按实际路径规划并初始化缓存"]
    E --> F["进一步预热与必要的图捕获"]
    F --> G["引擎握手完成，服务 Ready"]
```

这是责任阶段图，不表示每个阶段只有一次函数调用。编译可能在画像中的首次前向发生，也可能在后续 Shape 预热时再次发生；部分资源可以延迟准备。最终 KV 容量确定顺序还受缓存实现影响。

“加载库失败 → Worker 退出”是失败分支，不能画成所有模型正常启动的最后几步。先理解成功路径，才能判断异常切断了哪条依赖。

## 2. Worker 初始化与加载权重分别准备什么

设备初始化建立当前进程与设备的关联，并准备执行器、通信组及相关上下文；权重加载构造模型并读入当前 Rank 需要的数据。两者既不是同一件事，也不负责验证以后可能用到的全部算子组合。

一个进程已能查询设备、读取权重，并不能证明某个特殊 dtype、Shape、融合或设备侧库一定可用。首次走到该实现时，延迟准备的依赖才可能暴露问题。

TP 下还要保留逻辑 Rank 到设备的映射。`Worker_TP1` 是进程的并行身份，不足以唯一确定宿主机物理卡；容器可见设备顺序、映射和其他并行维度都可能影响它。

## 3. `determine_available_memory` 在“确定”什么

它的职责是给缓存规划提供可用内存预算，不是简单返回 `npu-smi` 显示的空闲值。正常画像路径会估算权重、执行峰值及其他开销，然后结合实例预算决定可供缓存使用的空间。

教学算术，单位均为 GiB：

```text
实例比例预算：64 × 0.85 = 54.4
假设权重：40
假设画像激活峰值增量：4
假设其他非 KV 开销：2
初步 KV 预算：54.4 - 40 - 4 - 2 = 8.4
```

这不是某个模型的实测，也不是跨版本精确公式。仍需考虑启动空闲内存、额外图开销、缓存结构、布局和实现限制，不能把同一块保留内存重复计算。HBM 已被其他进程占用时，比例预算也不会凭空变成可分配空间。

在该版本 Worker 中，显式给出固定 KV 字节预算的分支仍会调用 `profile_run()`，只是跳过部分自动内存推导。因此“手工设 KV 大小”不保证绕过编译或算子加载。[v0.30.0 Worker 源码](https://github.com/vllm-project/vllm-ascend/blob/v0.30.0/vllm_ascend/worker/worker.py)。

## 4. `profile_run`、`_dummy_run` 与 `forward` 的关系

```text
Worker.determine_available_memory()
└─ model_runner.profile_run()
   ├─ 当前 Runner 的画像准备及可选分支
   └─ 继承或调用的画像实现
      └─ _dummy_run(...)
         ├─ 构造输入、位置与相应元数据
         ├─ 根据画像/预热/捕获模式选择路径
         └─ model.forward(...)
            └─ 当前执行形式所需的编译、算子与设备工作
```

这是简化调用树，不是逐行源码副本。v0.30.0 的 NPU Runner 在 `profile_run()` 中包含自身准备和对父类实现的调用；只读当前文件中这个方法的几行，可能漏掉真正发起虚拟前向的继承路径。

`dummy` 描述输入不是用户请求，不等于 Tensor 是假的、不占内存或不执行设备计算。FakeTensor 是另一种编译元信息机制，不能因名字里有 dummy 就推断使用了 FakeTensor。

`_dummy_run` 也不是只供画像使用：后续编译预热可以再次调用它，并传入不同尺寸或模式。日志里出现同名函数，要看调用者、实参和上下文，而不是只按函数名给阶段贴标签。[NPU Runner V1 源码](https://github.com/vllm-project/vllm-ascend/blob/v0.30.0/vllm_ascend/worker/model_runner_v1.py)。

## 5. 为什么 `forward` 期间会进入编译器

启用相应编译路径后，第一次调用可能进入包装器，触发跟踪、图准备和后端处理。因而可以在同一条栈中看到模型 `forward`、TorchDynamo、编译后端和某个 Pass，而不是必须等一次完整前向结束后才能开始编译。

这些活动有不同证据：

| 活动 | 在做什么 | 不能直接推出什么 |
| --- | --- | --- |
| 模型跟踪 | 建立需要处理的图与约束 | 已执行完整业务推理 |
| Pass 初始化/注册 | 准备匹配模式及替换规则 | 模型图已命中该规则 |
| 匹配和改写 | 在目标图上寻找并替换子图 | 生成路径已在设备执行成功 |
| 代码准备与首次执行 | 准备或调用选中的实现 | 所有未来 Shape 都成功 |
| 图捕获与 Replay | 捕获并复用执行序列 | 等同于 FX 图重写 |

源码阅读应先找栈中的方法是 `__init__`、`register`、`__call__`，还是运行包装器；这些名字所在的位置比单独的类名更能说明正在做什么。

## 6. QK Norm 与 RoPE 融合要分三次判断

Q、K 是 Attention 的查询与键。某些模型对 Q/K 做归一化并应用旋转位置编码 RoPE；适用的实现可以尝试合并相关操作，减少中间数据读写和调用开销。模型结构、类型、几何参数和后端支持决定它能否使用。

以 upstream v0.23.0 的 `QKNormRoPEFusionPass` 为阅读样本：构造时准备 Pattern，注册时生成匹配/替换描述，应用时才对目标图匹配。该样本还使用 Fake 模式辅助初始化，不能把所有注册操作都描述成真实 NPU Kernel 执行。[固定版本融合源码](https://github.com/vllm-project/vllm/blob/v0.23.0/vllm/compilation/passes/fusion/qk_norm_rope_fusion.py)。

这个 CUDA/upstream 样本用于解释职责，**不是 vLLM-Ascend 对应实现的逐行替身**。现场出现 `QKNormRopeFusionPass` 等名称时，应核对真实包、文件、大小写和版本，不能仅按相似名称认定是同一份实现。

三次判断分别是：规则是否注册、目标图是否命中、改写后的代码是否实际执行。堆栈只证明经过某条路径；命中日志和执行证据需要另查。

### 6.1 Ascend v0.30.0 中的实际阅读路径

Ascend 对应文件是 `vllm_ascend/compilation/passes/qknorm_rope_fusion_pass.py`。它的 `QKNormRopeFusionPass` 在构造时读取模型信息并注册适用 Pattern；在 `__call__` 中才向目标图应用匹配规则。

简化调用关系如下：

```text
QKNormRopeFusionPass 构造
└─ 适用的 Pattern.register
   └─ BasePattern.register
      ├─ 准备原模式与替换模式
      ├─ get_inputs：准备样本输入
      └─ 向匹配器及相应后端注册

随后对目标图调用 Pass
└─ 匹配、重写并记录命中数量
```

这个版本的基础 QK Pattern 包含 BF16、头维度等条件，额外 Pattern 还有自己的硬件或实现限制；不能推广成全部模型的永久约束。样本准备会调用 NPU Tensor 创建接口，包括位置输入的 `torch.ones`。这说明**注册阶段就可能有设备相关准备**，不证明用户日志里的 `OnesLike` 一定由这一行产生，也不证明底层采用哪种 Kernel。

应联读[Ascend QK 融合实现](https://github.com/vllm-project/vllm-ascend/blob/v0.30.0/vllm_ascend/compilation/passes/qknorm_rope_fusion_pass.py)与[BasePattern 注册实现](https://github.com/vllm-project/vllm-ascend/blob/v0.30.0/vllm_ascend/compilation/passes/base_pattern.py)。这里与 upstream 的 Fake 模式样本存在实现差异，因此必须追实际后端，而不是按相似类名套结论。

### 6.2 开关控制的是选择，不是成功证明

v0.30.0 配置中的 `ascend_compilation_config.fuse_qknorm_rope` 控制这类融合，配置表默认值为 `true`；`fuse_norm_quant` 是另一个开关，不应混用。完整图模式、模型和实现可用性还会影响实际路径；文档也提示相应 Triton 环境条件，需按具体 Pattern 与配套版本核对。[同版配置说明](https://docs.vllm.ai/projects/ascend/en/v0.30.0/user_guide/configuration/additional_config.html)。

已授权隔离测试中，关闭该项的配置片段可以写为：

```json
{"ascend_compilation_config":{"fuse_qknorm_rope":false}}
```

这是要合并进既有 `--additional-config` 的片段，不是一条部署命令；不能覆盖掉原有的其他必要配置。关闭后成功，只能缩小到该选择影响的准备或执行路径，不能据此给设备库或融合 Kernel 直接定责。

## 7. `OnesLike` 为什么可能出现在这里

编译和模式准备也会构造样本、常量或辅助 Tensor。因此一个简单的张量操作出现在启动栈中，不一定意味着它是模型核心计算瓶颈，也不证明某个融合替换已经完成。

但仅凭简化图不能确定 `OnesLike` 来自何处：它可能属于输入准备、跟踪、某个真实算子实现或其他辅助代码。必须对照完整栈确认调用点，并区分 Fake/Meta 推导与真实设备工作。若存在设备侧库加载失败，还要确认是哪条实际路径请求了该库。

这段机制见 [PyTorch 算子到 AI Core/AICPU](../../../gpu/ascend-npu/06-PyTorch算子到AI-Core-AICPU的选择加载与执行.md)。不能把“这个环境选择了某实现”写成“所有 OnesLike 都必须用 AICPU”。

## 8. 从底层失败到 Worker 退出

下面是**需要现场证据逐边确认的故障示意**，不是已完成的事故定论：

```mermaid
flowchart TD
    A["画像中的某条执行或准备路径"] --> B["请求设备侧算子代码"]
    B --> C{"装载及后续执行是否成功"}
    C -->|"成功"| D["继续画像与启动"]
    C -->|"失败，保存底层原文"| E["运行库 / torch-npu 向上报告"]
    E --> F["可能被编译后端包装为异常"]
    F --> G["未处理异常使 Worker 初始化失败"]
    G --> H["EngineCore 握手失败或其他 Rank 等待"]
```

如果明确失败在装载阶段，不能把它表述为“Kernel 已经正常执行后报计算错误”。如果错误是在异步同步点才暴露，也不能把最终 Python 行号当作首个失败位置。ACL 接口错误是向上观察到的接口结果，仍需查内部原因。

某 Rank 先退出后，其他 Rank 可能等通信，EngineCore 可能等初始化或共享内存消息；这些是可能的后果，不自动说明网络或共享内存容量才是根因。原有 [WorkerTP1 UCE 案例](./03-Qwen3.5-27B-Worker-TP1-UCE-ERROR排障记录.md)属于不同错误类型，不能替换成缺库事故。

## 9. 怎样把概念树映射到实际镜像

先收集发行包信息与镜像摘要，不为了查版本直接导入整个框架初始化设备：

```bash
python -m pip show vllm vllm-ascend torch torch-npu
```

它只能显示当前解释器的安装记录，还要确认服务使用相同环境。若源码可见，在已确认的两个目录内静态查询：

```bash
VLLM_SRC=/path/to/confirmed/vllm
ASCEND_SRC=/path/to/confirmed/vllm-ascend
rg -n --glob '*.py' \
  'def (determine_available_memory|profile_run|_dummy_run|compile_or_warm_up_model)' \
  "$VLLM_SRC" "$ASCEND_SRC"
rg -n --glob '*.py' \
  'QKNorm.*FusionPass|register_replacement|make_fx|enable_fake_mode' \
  "$VLLM_SRC" "$ASCEND_SRC"
```

这些是源码搜索，不执行发现的函数。结果示意如下，不代表固定行号：

```text
.../worker/worker.py:...: def determine_available_memory(...)
.../worker/model_runner_v1.py:...: def profile_run(...)
.../compilation/...:...: class ...FusionPass(...)
```

接着核对 Runner 选择、类继承、父类方法和实际配置。源码中有一个函数，不证明当前进程一定使用它；还应比对日志栈、构建记录和最终模式。

## 10. 按同一时间线收集日志

示例 Pod、容器和时间窗口须替换为真实对象；命令只读取有限对象与日志，但日志可能含敏感配置，外发前脱敏：

```bash
kubectl -n inference get pod model-pod -o wide
kubectl -n inference logs model-pod -c server --since=20m --tail=1000 --timestamps
kubectl -n inference logs model-pod -c server --previous --tail=1000 --timestamps
```

`--tail` 的截断可能丢掉首错，`--previous` 也不保证历史仍保留。需要完整故障窗口时，应从既有日志系统按 Pod UID、容器实例及 Rank 获取，不能把尾部摘要叫作“全量现场”。

至少对齐：最后成功阶段、首个底层错误、异常包装、Worker 退出、其他 Rank 等待和 API 就绪失败。设备日志位置及组件随部署形态变化，应按目标版本文档定位，不从另一台机器照抄目录。

## 11. 对照配置怎样解释才不越界

| 观察 | 可以缩小到什么范围 | 尚不能证明什么 |
| --- | --- | --- |
| Eager 成功、图路径失败 | 与所改变的编译/执行路径相关 | 一定是图框架 Bug |
| 某单 Pass 关闭后成功 | 与该路径的选择或准备相关 | 融合后的 Kernel 已经执行且有错 |
| 更换配套镜像后成功 | 软件环境或执行选择有变化 | 单独某一个包是根因 |
| 更换设备后成功 | 设备或其运行环境值得比较 | 原卡必然硬件损坏 |

这些对照会改变执行环境，需在授权隔离资源中进行；不是本章只读命令的一部分。关闭开关只能作为诊断或临时绕行，还要验证输出、性能和恢复能力。不要为一个缺库假设同时改 TP、图、异步、内存和全部融合。

**绑核与故障的先后也要按版本核实。** 若采用 v0.30.0，`compile_or_warm_up_model` 后段才调用 Ascend 原生绑核。更早的画像阶段退出，不能用后续未执行的步骤解释。v0.18.0 的入口不同，见[两版 Worker 的绑核时机](./15-vLLM-Ascend绑核源码与设备映射.md)。

## 12. 练习与答案

1. **模型未 Ready，NPU 为什么有计算？** 画像、预热和捕获可以在服务接流前主动执行工作。
2. **`_dummy_run` 是否意味着不分配真实 Tensor？** 不意味着，dummy 指输入用途；是否 Fake 是另一层模式。
3. **固定 KV 大小能否保证跳过 `profile_run`？** 不能，在本文固定 Worker 的对应分支中仍会调用它。
4. **栈里有 QK 融合 Pass，是否已经融合成功？** 不是，可能还在构造、注册或跟踪；需区分匹配与执行证据。
5. **库装载失败后，是否应该首先调小最大上下文？** 不能直接这样归因。先查真实装载错误及环境；除非证据显示资源不足相关，容量调整不能解释全部缺库故障。
6. **TP0 最后报超时，是否 TP0 是首错 Rank？** 不一定，需查其他 Rank 更早的失败和时间对应。

基础阅读：[启动全流程](../vllm/01-architecture/02-vllm-serve启动与初始化全流程.md)、[图编译与融合](./08-ACLGraph与npugraph_ex源码执行路径.md)、[异步执行](./07-torch-npu与CANN异步执行链路.md)。
