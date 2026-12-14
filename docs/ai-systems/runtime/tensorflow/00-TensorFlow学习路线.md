---
title: "TensorFlow 学习路线"
sidebar_label: "00. TensorFlow 学习路线"
sidebar_position: 0
description: "从运行环境、设备和执行图到数据管道、分布式训练、SavedModel 与 Serving，理解 TensorFlow 工程链路。"
tags: [TensorFlow, Keras, AI运行时]
---

# TensorFlow 学习路线

TensorFlow 与 PyTorch 都能表达张量计算和自动微分，但图构建、设备配置、分布式策略、模型导出和服务接口并不相同。已有 CUDA/通信/存储知识可复用，不能直接用 PyTorch 命令代替 TensorFlow 生命周期。

本组按 2.22 正式系列与 Keras 3 的接口边界阅读，不采用 rc/nightly；TensorFlow、Keras、TensorBoard、Serving 和设备插件分别有版本与依赖。[发行记录](https://github.com/tensorflow/tensorflow/releases)、[安装支持](https://www.tensorflow.org/install/pip)。

## 1. 阅读路线

[环境、设备与图](./01-安装设备Eager-Graph-GradientTape与兼容.md) → [tf.data、分布式与性能](./02-tfdata分布式Batch通信与性能.md) → [模型导出与服务](./03-SavedModel签名Serving批处理与排障.md)。

不安装依赖、不初始化 GPU、不训练/导出模型或部署 Serving。代码只是语义示例，模型、图和插件应来自可信来源。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：TensorFlow 安装成功是否证明 GPU/NPU 可执行模型？**

答：不能，还需平台/驱动/运行库、Wheel 或插件支持、设备可见与具体算子，导入成功只是第一层。

**问：tf.function 的图是否就是 CUDA Graph？**

答：不是，前者是框架计算图与跟踪机制，后者是设备执行提交机制，层次与约束不同。
