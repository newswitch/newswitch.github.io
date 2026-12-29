---
title: "KServe Standard、Knative、Storage Initializer、ModelMesh 与部署模式"
sidebar_label: "02. 部署模式与模型加载"
sidebar_position: 2
description: "比较 KServe Standard、Knative 和 ModelMesh，理解模型制品、网络、Scale-to-zero 与多模型密度。"
tags: [KServe, Knative, ModelMesh, Storage Initializer]
---

# KServe Standard、Knative、Storage Initializer、ModelMesh 与部署模式

## 1. 三种模式解决不同问题

| 模式 | 主要特点 | 适用场景 |
| --- | --- | --- |
| Standard | Deployment/Service/Gateway API，依赖较少 | GPU 常驻服务、可预测流量、LLM |
| Knative | Revision、Activator、请求驱动和 Scale-to-zero | 大量低频 CPU/小模型 |
| ModelMesh | 多模型共享 Runtime，动态装卸载 | 大量中小模型、提高内存密度 |

GPU 大模型通常冷启动很慢。Scale-to-zero 节约闲置资源，却把模型下载、权重加载和 CUDA 初始化重新放入请求路径，必须用真实冷启动 SLO 评估。

## 2. Standard 模式

Controller 根据配置管理 Deployment、Service 等资源，入口可使用 Gateway API 等方案；HPA、KEDA 等伸缩能力取决于安装与配置。数据面依赖 Kubernetes 网络，调试路径直观。高可用由 Runtime 副本、节点故障域和 Gateway 共同提供。

```text
InferenceService
→ Deployment + Service
→ Gateway/HTTPRoute
→ HPA/KEDA
```

Standard 不代表“没有 Serverless 能力”，它仍可通过 Autoscaler 调副本；区别在于不依赖 Knative Revision/Activator 请求链。

## 3. Knative 模式

Knative Service 产生 Configuration 和 Revision，流量由 Knative 网络组件路由。缩到零后首个请求先唤醒实例。排障时多了 Revision、Activator、Queue Proxy 和 Knative Autoscaler 等对象。

适合请求间隔长、模型小且冷启动可接受的场景。对几十 GB 权重和多卡模型，不应为了“支持缩零”忽略首请求超时和下载风暴。

### 3.1 一条请求等了四十秒，时间花在哪个组件

先从 `InferenceService` 的状态找实际 URL、组件及部署模式。下面以使用 Serving 的 predictor 为例，不假设每个模型服务都生成同名的 Knative Service，或一定启用了独立下载容器。

```bash
kubectl -n demo get inferenceservices.serving.kserve.io ranker -o json | jq '
  {url:.status.url,components:.status.components,conditions:.status.conditions}'
kubectl -n demo get services.serving.knative.dev
kubectl -n demo get pods -l serving.kserve.io/inferenceservice=ranker -o wide
```

标签筛选无结果时按实际标签、属主和组件状态定位 Pod。若目标 Revision 正处于零副本，下游可能还没有 Pod。先对照[请求唤醒过程](../../../cloud-native/serverless-edge/serverless/08-从零副本到首个响应.md)，再查该次请求触发的新 Pod。

| 串行阶段示例 | 耗时 | 证据 |
|---|---:|---|
| 等待调度及机器 | 6 秒 | PodScheduled、设备申请和节点时间线 |
| 镜像与初始化前置工作 | 4 秒 | 拉取、挂载事件及容器开始时间 |
| 获取模型文件 | 16 秒 | 下载组件日志或文件缓存命中与读取时间 |
| 权重装载与运行时初始化 | 11 秒 | 运行时日志、设备分配、预热完成 |
| 就绪后至首个有效输出 | 3 秒 | 路由记录、业务请求与首个有效结果 |

共 40 秒。若调用方只等 20 秒，即便模型文件获取阶段完全消失，其他阶段仍需 24 秒。此时先评估热容量和提前加载。若并行进行，改按实际时间戳找决定总耗时的最长依赖路径。

### 3.2 为什么相同的 RPS 需要不同数量的 GPU 副本

两组 vLLM 请求都稳定完成每秒 4 个请求，平均持续时间分别为 2 秒和 20 秒，平均在途量约是 8 和 80。流式生成在结束前仍占用执行状态。KPA 看到的是 HTTP 负载，不直接知道每条序列的上下文长度、KV Cache 余量和调度队列。

同时对齐 Revision 的在途请求、引擎等待数、首 Token 延迟与输出速率。如果 HTTP 并发上升但引擎仍很空，先查入口排队和并发限制；若等待数与 KV Cache 压力同时上升，再核查请求长度分布和批调度。`containerConcurrency` 约束进入应用的请求，不等于 vLLM 的 `max_num_seqs`。

## 4. Storage Initializer

模型 URI 可能来自 S3、GCS、Azure、PVC 或 Hugging Face。Initializer 通过 ServiceAccount/Secret 获取凭据，把模型复制到 Runtime 可见目录。

容量设计需要计算：权重大小、临时空间、节点缓存、对象存储带宽、并发 Pod 数和回源限流。假设每个副本独立全量下载且没有缓存，同一时间扩 20 个副本会把回源数据量放大到单份的 20 倍；应使用节点缓存、镜像层、P2P 或预热降低冷启动放大。

安全上，模型仓库写权限接近代码发布权限。Python Backend、Pickle 或自定义 Handler 可能执行代码，不能把任意用户模型直接加载到高权限 Runtime。

### 4.1 文件缓存命中不等于模型已经在显存

一种路径是初始化容器先下载制品，再启动 Runtime；另一种是模型目录来自已挂载的数据集，运行时启动后才按需读文件。后者可能没有明显的 Init 等待，却仍然在第一次读权重时回源。

以 Fluid 方案为例，先认清 Dataset、缓存 Runtime、DataLoad 预加载与业务挂载的分工。比较同一模型版本在冷节点、缓存命中节点、已加载模型的进程中分别需要多久，同时记录回源字节和加速器内存变化。缓存命中只证明某一层有数据，不能证明权重已经完成反序列化、显存分配和图预热。

[控制平面](https://kserve.github.io/website/docs/concepts/architecture/control-plane) · [模型制品路径](https://kserve.github.io/website/docs/model-serving/storage/overview) · [ACK KServe](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/quickly-deploy-the-first-inference-service-based-on-kserve) · [Fluid 预加载](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/accelerating-pod-startup-with-fluid) · [vLLM 请求伸缩](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/deploy-a-vllm-inference-application-based-on-knative)

## 5. ModelMesh

ModelMesh 将逻辑模型放入一组长期运行的 Runtime Pod，根据请求和容量动态 Load/Unload。它降低“一模型一 Pod”的开销，但引入模型缓存、放置、驱逐和首次加载延迟。

模型数量很多而单模型流量稀疏时有价值；LLM 权重大、GPU 显存不可快速复用时通常更适合专属工作负载。

## 6. 技术验收

- 冷、热启动分别记录下载、初始化和 Ready 时间；
- 模拟对象存储限速与凭据错误；
- 验证扩容风暴时缓存命中与回源带宽；
- 比较 Standard/Knative 的请求路径和 P99；
- 对 ModelMesh 测模型 Load/Unload、内存水位和热点驱逐。

参考：[KServe Deployment Modes](https://kserve.github.io/website/docs/admin-guide/configurations)、[ModelMesh](https://kserve.github.io/website/docs/model-serving/predictive-inference/modelmesh/overview)。
