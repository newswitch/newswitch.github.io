---
title: "TensorFlow SavedModel、签名、Serving、批处理与排障"
sidebar_label: "03. TensorFlow SavedModel、签名、Serving、批处理与排障"
sidebar_position: 3
description: "解释训练恢复文件、Keras 格式与服务导出的区别，关联 Signature、版本、加载、请求排队和模型服务质量。"
tags: [TensorFlow, Keras, AI运行时]
---

# TensorFlow SavedModel、签名、Serving、批处理与排障

## 1. 三类制品

训练 Checkpoint 用于恢复参数/优化器等相应状态，Keras 模型文件用于受支持的模型保存，SavedModel/服务导出用于指定执行与签名。不能认为随便一个权重目录都能直接被 Serving 正确调用。

Keras 3 中 model.save 的格式与导出 SavedModel 的接口已有区别；使用受支持的 export 流程，不照搬旧教程把 save 当成所有格式通用入口。[Keras 3 迁移](https://keras.io/guides/migrating_to_keras_3/)。

## 2. Signature 是 API 契约

输入名称、dtype、shape、batch 维度、输出名称和预处理必须一致。一个“输入句子”经过 Tokenizer/预处理后通常不是直接字符串张量就等于模型全部输入；训练与服务还需共享同一版本的词表与转换。

```bash
saved_model_cli show --dir /models/learning/1 --all
```

用于检查已有可信模型的签名等信息，不部署 Serving，也不保证所有输入形状和算子能在目标设备执行。

## 3. Serving 生命周期

模型发现 → 读取制品 → 校验版本/签名 → 分配设备/加载 → 可选预热 → 对外就绪。模型版本目录、路由配置与实际加载版本要可观测，文件下载完成不等于服务就绪。

请求经过网络/协议、路由、队列/批处理、张量转换、执行和结果编码。Serving 框架与底层 TensorFlow、设备运行库分别兼容。[Serving](https://www.tensorflow.org/tfx/guide/serving)。

## 4. Batch 与时延

动态批处理等待有利于吞吐，但增加排队；最大批大小、排队时限、并发和输入形状共同影响资源。GPU 利用率低但时延高可能是请求少、输入处理或排队/路由问题，不先扩大 Batch。

容量应以目标质量与 P99 下的安全吞吐计算，记录预热、模型版本、输入长度/形状分布和失败率。

## 5. 发布与恢复

先在隔离版本验证固定输入/输出、性能和兼容，再逐步切流；回退要保留旧模型/预处理/配置，但旧版本可能看不懂新请求。模型回退不回滚外部数据写入或消费者状态。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：SavedModel 目录存在，是否说明服务已加载正确版本？**

答：不是，还要检查实际加载状态、版本路由、签名、设备和真实请求结果。

**问：批处理越大，单请求时延是否越低？**

答：不必然，等待凑批、形状/填充、显存和并发都可能增加尾延迟，应按工作负载和 SLO 取舍。
