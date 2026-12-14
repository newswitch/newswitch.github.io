---
title: "TensorFlow 安装、设备、Eager、Graph、GradientTape 与兼容"
sidebar_label: "01. TensorFlow 安装、设备、Eager、Graph、GradientTape 与兼容"
sidebar_position: 1
description: "解释包平台与设备依赖、即时执行与 tf.function 跟踪、自动微分和显存配置，区分 CUDA Graph 与框架图。"
tags: [TensorFlow, Keras, AI运行时]
---

# TensorFlow 安装、设备、Eager、Graph、GradientTape 与兼容

## 1. 环境分层

Python/系统/架构 → TensorFlow Wheel → 设备运行库/驱动或插件 → 算子 → 模型。GPU 驱动不是 pip 包可替代的所有底层组件，NPU 也不是改一个设备字符串就通用。

Linux GPU 安装可按官方支持使用 and-cuda Extra；原生 Windows 的较新 TensorFlow GPU 支持路径与历史 2.10 不同，需要核对 WSL2/平台支持，不能照旧版本命令安装。[安装](https://www.tensorflow.org/install/pip)。

```bash
python -m pip show tensorflow keras
```

这是查看已安装包，不安装或加载模型。TensorFlow 2.21 起 TensorBoard 不再作为原有依赖自动包含的变化，也提醒监控工具应单独固定版本。[版本变更](https://github.com/tensorflow/tensorflow/releases)。

## 2. 设备可见不等于算子可用

```python
import tensorflow as tf
print(tf.__version__)
print(tf.config.list_physical_devices("GPU"))
```

代码会导入运行时并枚举设备，本文不执行。空列表可能由 Wheel/平台、驱动、可见性或容器设备权限造成；显示 GPU 仍需验证所用精度/算子。NPU 适配依赖相应厂商支持，不默认复用 NVIDIA Wheel。

合成输出示例：

```text
2.22.0
[PhysicalDevice(name='/physical_device:GPU:0', device_type='GPU')]
```

GPU:0 是 TensorFlow 在当前进程可见集合中的设备标识，不是 PCIe 插槽号，也不保证等于宿主机 nvidia-smi 的同一数字。框架版本、可见性与硬件身份要分别对应。

## 3. Eager 与 tf.function

Eager 让操作按 Python 调用即时执行，tf.function 跟踪符合条件的调用构建图，后续按相应签名复用。Python 控制与 Tensor 控制的含义不同，Python 值、形状和对象变化可能触发 retracing。

```python
@tf.function(input_signature=[tf.TensorSpec([None, 4], tf.float32)])
def scale(x):
    return x * 2.0
```

None 表达一个维度可变，但不是任意 rank/type 均可变。跟踪时的 Python 副作用不保证每次图执行都重复，日志与状态应使用适合图语义的接口。[tf.function](https://www.tensorflow.org/guide/function)。

框架图也不自动等于 XLA 编译或 CUDA Graph Capture，开启一种优化不意味着其他机制全已启用。

## 4. GradientTape 与内存

Tape 记录可微操作用于反向传播，保留图/中间张量和 persistent Tape 会增加内存。模型权重、梯度、优化器状态、激活、临时缓冲和运行时共同占用显存，不从参数量直接等于总显存。

设备 Memory Growth/逻辑设备限制等配置一般需在运行时初始化前按受支持方式设置，不能初始化后再随意修改。限制分配策略不消除模型实际内存需求。

## 5. 兼容与诊断

记录框架、Keras、驱动、运行库、插件和模型签名，区分 import、设备初始化、图跟踪、算子编译与执行失败。关闭某优化后问题消失只是缩小执行路径，不直接证明该优化为根因。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Python print 在 tf.function 中为什么不是每个请求都打印？**

答：它可能发生在跟踪阶段，而非每次图执行；需要区分 Python 跟踪副作用和 TensorFlow 图操作。

**问：显存增长是否一定是模型权重变多？**

答：不是，还可能是激活、Tape、缓存、优化器状态、图/形状缓存或运行时分配。
