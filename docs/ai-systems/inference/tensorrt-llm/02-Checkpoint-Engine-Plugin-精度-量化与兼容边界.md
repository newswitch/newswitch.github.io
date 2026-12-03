---
title: "TensorRT-LLM 模型加载、执行后端、精度、量化与兼容边界"
sidebar_label: "02. 模型加载、量化与兼容"
sidebar_position: 2
description: "以 TensorRT-LLM 1.3.0 解释 PyTorch 执行后端、Checkpoint、量化制品与旧 TensorRT Engine 的迁移边界。"
tags: [TensorRT-LLM, PyTorch, Checkpoint, Quantization, 版本迁移]
---

# TensorRT-LLM 模型加载、执行后端、精度、量化与兼容边界

TensorRT-LLM 的项目名称不意味着所有版本都必须先构建 TensorRT Engine。**1.3.0 正式版移除了旧 TensorRT 后端，仅保留 PyTorch 后端**，旧 `trtllm-build` 与 Engine 目录部署路线不能继续作为新版本默认教程。[1.3.0 正式发布](https://github.com/NVIDIA/TensorRT-LLM/releases/tag/v1.3.0)。

## 1. Checkpoint 与 Engine 分别是什么

| 制品 | 内容 | 在本文版本中的地位 |
| --- | --- | --- |
| 原始 Checkpoint | 权重、模型 Config、Tokenizer | 当前模型加载的输入之一，仍受模型实现支持约束 |
| 量化 Checkpoint | 压缩权重、Scale、格式与布局信息 | 必须被目标模型和 Kernel 正确识别 |
| TensorRT Engine | 旧后端构建出的序列化执行计划 | 历史部署制品，不是 1.3.0 的通用模型输入 |

Checkpoint 存储模型参数；Engine 则包含针对执行环境生成的计划。两者不是给同一文件换个扩展名。旧 Engine 不能通过改目录名转换成 PyTorch 后端需要的权重。

保留旧部署用于回滚时，应保留原镜像、Engine、配置与模型制品的整套关系；新版本读取路径应使用受支持的 Checkpoint。

## 2. 当前加载路径

```text
模型 Config / Checkpoint / Tokenizer
→ 匹配受支持的模型实现
→ 解析 dtype、量化与并行布局
→ 加载各 Rank 权重
→ 准备 Kernel、通信、执行工作区与 KV
→ 编译或图预热等初始化
→ PyTorch 后端模型执行
```

PyTorch 后端不等于只有普通逐算子 Eager 执行。框架仍可以调用优化 Kernel、融合算子和图执行；后端名称描述组织方式，不直接决定性能高低。

官方固定版本 [LLM API 示例](https://github.com/NVIDIA/TensorRT-LLM/blob/v1.3.0/examples/llm-api/quickstart_example.py)从模型名或受支持的模型目录构造 `LLM`，不要求先调用 `trtllm-build`。

## 3. 什么配置需要迁移

| 历史入口 | 1.3.0 中的处理原则 |
| --- | --- |
| `trtllm-build`、`BuildConfig` | 已移除，不能继续通过旧构建步骤准备当前服务 |
| 旧 C++ Executor / Runtime API | 已移除，不是当前 Python 执行路径的可选开关 |
| `trtllm-bench --engine_dir` | 不再使用此方式加载旧 Engine |
| Triton 中的 TensorRT Engine 模型 | 改按配套的 `llmapi` 模型路径迁移 |
| 旧 Engine Hash 清单 | 历史回滚仍保存；新发布改为跟踪模型、运行时与有效配置 |

这些变化意味着应重新确定制品入口，而不是盲目寻找某个旧参数的新拼写。迁移范围见[固定版本发布说明](https://github.com/NVIDIA/TensorRT-LLM/releases/tag/v1.3.0)。

## 4. 量化要分别检查四层

1. **存储格式**：位宽、分组、Scale、Zero Point 与打包布局。
2. **计算路径**：Kernel 是否原生使用该精度，还是先反量化再运算。
3. **模型支持**：Attention、MoE、未量化层与特定结构是否受支持。
4. **输出质量**：任务、长上下文、工具调用和采样行为是否符合要求。

BF16、FP8、INT4 或 NVFP4 不是可以只按名称互换的文件格式。某种 GPU 支持低位计算，也不意味着框架接受任意同位宽 Checkpoint。

权重量化不等于整个服务显存同比例下降。KV、激活、Graph、Logits、通信与工作区仍占内存。长上下文服务可能在压缩权重后仍受 KV 限制。

## 5. 为什么依赖不能各取最新版

同一 TensorRT-LLM 版本也可能提供面向不同 PyTorch 构建的 Wheel。CPU 架构、Python ABI、框架构建和 CUDA 库必须匹配；“版本字符串接近”不能证明二进制扩展可加载。

发布清单至少保存：

```text
TensorRT-LLM 版本与镜像 Digest
Python / PyTorch 构建及 CUDA 用户态环境
GPU 架构、驱动与通信库
模型、Tokenizer、模板与量化制品 Revision
并行布局、长度限制、缓存与图执行配置
```

不要在运行中的镜像内独立升级 PyTorch、Transformers 或 Kernel 包来追求更大的版本号。导入成功只能证明一部分动态链接关系可用，不能证明实际模型路径受支持。

## 6. 以失败阶段区分问题

| 失败阶段 | 优先检查 |
| --- | --- |
| 命令解析 | 是否仍使用已删除的 Engine/构建参数 |
| 模型识别与权重加载 | 模型类、权重名称、量化布局与并行分片 |
| 扩展导入 | Python/PyTorch ABI、Wheel 来源与动态库 |
| 预热或首次 Forward | GPU 能力、Kernel、dtype、Shape 与显存峰值 |
| 输出质量异常 | Tokenizer、模板、Scale、模型实现与采样 |
| 性能异常 | 真实 Batch、KV、Graph、CPU 提交与通信，而不是继续查旧 Builder Tactic |

## 7. 练习与答案

**问题：PyTorch 后端是否表示 TensorRT-LLM 不再有专门优化？**

答案：不是。后端仍可组织优化 Kernel、通信、缓存和图执行；不能把后端选择等同于是否有加速。

**问题：原有 Engine 可以用 1.3.0 直接加载吗？**

答案：不能把旧后端 Engine 当作当前模型输入。应从受支持的权重制品迁移，旧 Engine 与旧 Runtime 一起保留用于历史回滚。

**问题：Checkpoint 支持某种量化名称，为什么仍可能加载失败？**

答案：量化名称不足以描述打包、Scale、模型实现和目标 Kernel。所有层次都要匹配，不能只比较位宽。

参考：[TensorRT-LLM v1.3.0](https://github.com/NVIDIA/TensorRT-LLM/tree/v1.3.0)、[模型加载示例](https://github.com/NVIDIA/TensorRT-LLM/blob/v1.3.0/examples/llm-api/quickstart_example.py)。
