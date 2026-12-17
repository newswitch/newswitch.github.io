---
title: "从 PyTorch 算子到 AI Core/AICPU：选择、加载与执行"
sidebar_label: "06. 算子选择、加载与执行"
sidebar_position: 6
description: "区分算子语义、框架分派、AI Core/AICPU 实现和动态库装载，解释 OnesLike、设备侧库与只读取证边界。"
tags: [Ascend, CANN, torch-npu, AICPU, 算子, 动态库]
---

# 从 PyTorch 算子到 AI Core/AICPU：选择、加载与执行

模型运行在 NPU 上，不表示每个操作都由矩阵计算单元执行。一次前向包含矩阵乘、归一化、索引、形状处理、内存操作和通信；框架、运行库及硬件承担不同职责。理解这条链路，才能解释“模型已经加载，为什么一个看起来简单的算子仍然启动失败”。

本篇面向 Atlas A2/910B 等昇腾环境，使用公开接口解释组件关系。CANN 9.0/9.1 的算子定义接口用于说明概念，不作为旧镜像的安装或目录布局模板。具体算子支持范围、实现文件及加载方式必须与目标芯片、CANN、torch-npu 和框架版本一起核对。

## 1. 算子名称、实现与 Kernel 不是同一个对象

| 层次 | 例子 | 回答的问题 |
| --- | --- | --- |
| 数学或张量语义 | 创建全 1 张量、矩阵乘、RMSNorm | 应该计算出什么 |
| 框架操作 | `torch.ones_like`、ATen 操作、自定义 op | 哪个接口表达这个计算 |
| 后端实现 | torch-npu 的适配、ACLNN、编译或融合实现 | 在当前设备上怎样完成 |
| 执行资源 | Host CPU、AI Core、AICPU | 工作由哪里执行 |
| 二进制与任务 | 扩展 `.so`、设备 Kernel、运行时任务 | 代码怎样被找到、装载和调度 |

一条 Python 语句可能产生多个操作；图优化也可能把多个操作合成一个实现。同名操作在不同版本、dtype、Shape 或布局下，可能选择不同路径。因此不能从日志中的一个算子名称直接推导固定的设备 Kernel。

## 2. Host CPU、AI Core 与 AICPU

```mermaid
flowchart TD
    H["Host CPU<br/>Python / 框架 / 编译与任务提交"] --> R["CANN 与运行时调度"]
    R --> C["Device：AI Core<br/>矩阵 / 向量 / 标量与搬运流水"]
    R --> P["Device：AICPU<br/>相应的通用处理与算子任务"]
    C <--> M["设备侧内存与数据"]
    P <--> M
```

Host CPU 是服务器运行操作系统和应用的处理器；它负责请求处理、Python、部分编译和任务准备。AI Core 是加速器上的计算资源，使用 Cube、Vector 等能力执行适合的计算。AICPU 则是设备侧的处理资源，不是给容器多申请几个 Host CPU 核就能替代的线程池。

AI Core 与 AICPU 的适用工作不同，但这不构成“简单操作一定 AICPU、复杂操作一定 AI Core”的分类。算子实现由软件支持、输入条件与执行模式共同决定。官方对两类资源的定位见[算子开发概念](https://www.hiascend.com/zh/developer/techArticles/20230321-1?envFlag=1)；具体硬件布局还应核对目标产品。

## 3. 从 PyTorch 调用到设备执行

```text
PyTorch 操作与 Tensor 元信息
 → 框架分派：device、dtype 与操作注册
 → torch-npu / 自定义实现 / 编译图选择执行路径
 → 输入、输出、布局与工作区准备
 → 找到并准备对应代码及运行资源
 → 提交任务与建立依赖
 → Device 执行
 → 在结果消费或同步边界确认完成
```

这里是职责顺序，不是一组跨版本固定函数。算子准备可能包含 Host 上的形状推导或 Tiling，而主要数据计算仍在 Device；看到 Host 函数参与不等于张量已复制回 Host 计算。

并不是每个算子都必须先进入 GE，也不是 AI Core 不支持时一定自动安全回退 AICPU。目标路径可能直接报不支持，或者只有部分输入组合具备另一实现。回退能力需要实现和配置支持，不能靠资源名称推断。

## 4. 用 `ones_like` 理解“语义简单，不等于依赖简单”

`torch.ones_like(x)` 的基本语义是创建与输入大小相同、元素为 1 的张量；device、dtype 等有默认继承和可覆盖规则。下面是教学结果，不执行 NPU 初始化：

```text
x.shape = (2, 3)
ones_like(x) 的数值示意：
[[1, 1, 1],
 [1, 1, 1]]
```

语义见 [PyTorch ones_like](https://docs.pytorch.org/docs/2.9/generated/torch.ones_like.html)。它没有规定昇腾必须选择哪个硬件实现。错误日志中的 `OnesLike`、框架中的 `aten.ones_like` 与最终任务还需要通过调用栈、后端日志或 Profile 建立对应，不能仅凭名称相似认定一一映射。

真实张量的创建可能涉及分配、初始化和任务提交。编译器中的 FakeTensor 则用于元信息推导，不应与真实设备数据执行混同；某个调用是否真的执行设备工作，要结合所处模式和实现确认。若日志明确记录 AICPU 的加载失败，说明至少需要调查该设备侧路径，但仍不能反推所有 `ones_like` 都走 AICPU。

## 5. 代码需要分别完成哪些准备

对需要装载二进制的路径，可以分成四个判断：

1. **实现是否可选**：算子定义、芯片、dtype、Shape、格式及模式是否支持。
2. **代码是否可定位**：注册信息或运行时能否找到对应二进制。
3. **代码是否可装载**：格式、依赖、权限和运行环境是否匹配。
4. **任务能否执行**：函数入口、参数、内存、Stream 与依赖是否正确。

某一关通过，不证明后面的关已经通过。文件存在，不表示能成功装载；装载成功，不表示任务执行成功；提交成功，也不表示设备已经执行结束。

不同实现可能缓存装载结果，不必每次调用都重新打开一个文件。因此“导入 PyTorch 成功、第一次执行某算子才失败”并不矛盾。

## 6. Host 动态库与设备侧算子库必须分开

| 对象 | 加载到哪里或供谁使用 | 排查重点 |
| --- | --- | --- |
| Host 上的 Python/C++ 扩展及依赖 | 应用所在 Host 进程 | ELF 依赖、符号、ABI、实际映射和进程环境 |
| AI Core 相关代码与元数据 | 由目标计算栈准备给设备执行 | 算子包、芯片目标、二进制与运行时支持 |
| AICPU 实现库 | 对应设备侧运行环境 | 算子注册、库与函数入口、部署来源和设备侧加载错误 |

这些代码可能作为安装制品先存放在 Host 文件系统中；“文件位于 Host”与“代码最终由 Host 执行”是两回事。官方分别定义了 [HostCPU 的 KernelSo](https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/900/API/ascendcopapi/atlasascendc_api_07_00226.html)与 [AICPU 的 KernelSo](https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/900/API/ascendcopapi/atlasascendc_api_07_00216.html)，不能把二者视为同一加载域。

Host 的 `LD_LIBRARY_PATH` 参与相应 Host 动态链接路径，不是“修复所有设备库”的总开关。Host `ldd` 成功，也不证明设备侧实现已部署和装载。反过来，一份设备侧 AArch64 库在 x86_64 Host 上无法执行，不天然表示制品错误；要比较的是它的**目标执行环境**，不是当前 Shell 的架构。

## 7. `libcpu_kernels.so` 加载失败应该怎样理解

如果现场日志确实包含这个库名，先保存完整原文及其组件、时间、Device、PID、Stream/Task 信息。单独一句 “load failed” 还不能区分：

| 假设 | 需要的进一步证据 |
| --- | --- |
| 文件缺失或部署不完整 | 目标版本制品清单、真实加载位置、文件与包记录 |
| 路径或挂载覆盖 | 镜像、挂载、软链接目标及运行进程视图 |
| 传递依赖缺失 | 详细加载错误、依赖声明及目标侧运行环境 |
| 架构、ABI 或版本不配套 | ELF 属性、符号需求、组件矩阵与二进制身份 |
| 设备侧服务或资源状态异常 | Device 日志、服务状态及更早事件 |
| 重试候选路径或非致命探测失败 | 随后的成功路径、实际执行结果及完整上下文 |

最后一项尤其重要：某个候选路径失败，并不必然导致模型失败。需要把它与最终失败操作对应起来，不能在全量日志里找到一个同名错误就结束归因。

不应从其他机器随机复制 `.so`、创建假软链接或把多个 CANN 版本全加进环境变量。这样可能让加载错误变成更隐蔽的符号或运行错误。

## 8. 只读取证：先确定文件，再分析

下面是 Linux 命令说明，不会在本地执行模型或改动集群。`CANN_ROOT` 必须替换为已确认的安装根；不要改成 `/` 扫描全机。查询目录可能消耗 I/O，应限定范围。

```bash
uname -m
readlink -f /usr/local/Ascend/cann
CANN_ROOT=/path/to/confirmed/cann
find "$CANN_ROOT" -type f \
  \( -name 'libcpu_kernels.so' -o -name '*aicpu*.so' \) -print
```

软链接名称和安装路径依版本而异，路径不存在时先核对安装记录。对已找到的明确文件做静态检查：

```bash
file /path/to/confirmed/library.so
readelf -h /path/to/confirmed/library.so
readelf -d /path/to/confirmed/library.so
readelf -Ws /path/to/confirmed/library.so
sha256sum /path/to/confirmed/library.so
```

教学输出节选：

```text
Class:    ELF64
Machine:  AArch64
```

它只说明二进制属性，不证明当前设备加载成功，也不提供与所有 CANN 版本兼容的保证。对设备文件应使用静态工具，不用 Host 加载器强行试运行；对不可信二进制也不要直接执行 `ldd`。

读取已授权目标进程的 `/proc/PID/maps` 可以观察当时已映射的 **Host** 库，不覆盖尚未加载或设备侧加载的全部内容。命令与样例详见[动态链接库诊断](../../ai-systems/runtime/commands/03-动态链接库诊断命令详解.md)、[CANN 环境隔离](./05-CANN安装形态版本证据与环境隔离.md)。

## 9. 为什么不把工作全部交给同一种资源

AI Core 擅长的计算形态与 AICPU 不完全相同，适配另一实现需要开发、精度与性能验证；不能因为 AI Core 峰值高就认定它适合全部逻辑。若改用 Host 计算，还可能引入数据搬运和同步；若大量细粒度任务交给 AICPU，也可能遇到调度及资源争用。

合理优化应观察真正的执行位置、任务粒度、数据移动和等待，而不是单纯消灭日志中的 AICPU 名称。Host CPU 利用率低，也不能证明设备侧 AICPU 不忙。

## 10. 练习与答案

1. **给 Pod 多申请 CPU 能解决 AICPU 库缺失吗？** 不能。Pod CPU 配额主要约束 Host 资源，缺失代码或不匹配的设备环境需要分别处理。
2. **`OnesLike` 是否必然运行在 AICPU？** 不能这样概括，要以目标版本、输入和实际执行证据确认。
3. **Host 找到了同名文件，为什么还会加载失败？** 同名文件未必是被选中的制品，目标域、依赖、ABI、权限和部署状态仍可能不满足。
4. **库成功装载是否证明算子正确？** 不证明，还要检查提交、执行、同步状态及输出。
5. **设备库是 AArch64，而 Host 是 x86_64，是否一定装错？** 不一定，设备侧代码应匹配设备运行环境，不能直接与 Host 架构做等同判断。
6. **为什么启动画像会暴露库问题？** 虚拟输入仍可能触发真实模型执行和延迟装载；没有用户请求不等于没有设备工作。

下一步：[vLLM-Ascend 启动画像、融合 Pass 与算子加载链路](../../ai-systems/inference/vllm-ascend/14-启动画像融合Pass与算子加载链路.md)。
