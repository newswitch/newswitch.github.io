---
title: "GPU 分配率、活跃率、SM 利用率与有效利用率"
sidebar_label: "07. GPU 利用率语义"
sidebar_position: 7
description: "区分资源已分配、设备有活动、Kernel 占用、算子效率和业务 Goodput，避免用单一 GPU Util 做治理。"
tags: [GPU, 利用率, DCGM, Goodput, FinOps]
---

# GPU 分配率、活跃率、SM 利用率与有效利用率

## 1. “利用率”至少有五种含义

| 指标 | 分子 | 回答的问题 |
| --- | --- | --- |
| 分配率 | 已被调度 GPU 时间 | 资源有没有被作业占用 |
| 活跃率 | 指标窗口内 GPU 有 Kernel 的时间 | GPU 有没有执行东西 |
| SM Active | SM 有 Active Warp 的比例 | 执行单元活跃程度 |
| SM Occupancy/Efficiency | Warp/资源占用和有效性 | Kernel 是否充分并行 |
| Goodput | 满足质量/SLO 的有效结果 | 资源是否产生业务价值 |

一张卡可以已分配 100%、GPU Active 90%，却因为错误重试或无效 Padding 而 Goodput 很低。

## 2. 指标窗口

`nvidia-smi` 和 DCGM 指标都有采样窗口。短 Kernel 在窗口内出现会显示某个百分比，但不能还原完整时间线。比较不同集群前要统一采样周期、聚合方式和缺失值语义。

例如某指标窗口长 1 秒：只要短 Kernel 在不同时间执行，总的 GPU Active 可能很高，却不代表所有 SM 同时满载。SM Active 通常表达 SM 活跃时间的归一化平均；Occupancy 关注活跃 Warp 相对硬件上限，二者也不等于达到标称 FLOPS。具体字段应按 DCGM/NVML 指标定义核对，不能把不同采集器同名 Util 合并。

假设 8 张卡中 4 张分配给作业，分配率是 50%；这 4 张卡平均 GPU Active 为 80%，按全部 8 张卡计约为 40%，按已分配卡计仍是 80%。这不是指标矛盾，而是分母不同。共享 GPU/MIG 场景还需区分物理卡、实例与调度份额，不按 Pod 数直接计算卡利用率。

## 3. 推理有效利用率

推理同时观察：

```text
请求成功率 + TTFT/TPOT达标率
+ Output Token/s
+ KV Cache占用/命中
+ GPU Active/SM/HBM
+ Queue Wait与Batch组成
```

生成无效、超时后被丢弃或客户端已取消的 Token 不计入 Goodput。

## 4. 训练有效利用率

训练同时观察 Step Time、Samples/Tokens、Loss 是否有效、Gradient Overflow、通信/数据等待、重启与失败 GPU 时间。MFU 可估计实际有效 FLOP 与模型理论 FLOP 的比例，但公式和模型 FLOP 必须公开。

## 5. 四象限

| 分配 | 设备活动 | 解释 |
| --- | --- | --- |
| 低 | 低 | 容量闲置或需求不足 |
| 高 | 低 | 排队、数据、CPU、通信、挂起或配置问题 |
| 高 | 高 | 继续检查业务 Goodput 和 Kernel 效率 |
| 低 | 高 | 指标归属、共享设备或采集异常 |

## 6. 聚合陷阱

集群平均会掩盖慢卡和热点。按租户、模型、Job、GPU 型号、节点、物理 GPU/MIG 实例和时间分解；同时报告分布和分母。没有任务的 GPU 是否计入平均值必须说明。

### 6.1 两个 Pod 都显示 80%，是一张卡还是两张卡

假设设备级采样只有一条，采集器再把同卡租户关联到这条数据。下列为简化展示，不是所有 Exporter 都会这样输出：

```text
node   UUID      pod       GPU_UTIL     计量对象
gpu-a  GPU-71    infer-a   80           整卡
gpu-a  GPU-71    infer-b   80           整卡
```

这不是两张卡合计 160%，也不能证明两个进程各占 40%。先在原始指标中检查标签，确认是否重复关联。假设已固定单集群、整卡口径并保留 `UUID` 标签，可用下面的 PromQL 找到同一物理 UUID 有几条时间序列：

```promql
count by (UUID) (DCGM_FI_DEV_GPU_UTIL{UUID!=""})
```

输出 `{UUID="GPU-71"} 2` 只说明两条序列同属这个标签值。先排除多副本采集、不同任务、不同实例和重复标签，再决定去重规则。没有 UUID 标签时应改用实际稳定标识；MIG 还要保留实例维度，不能把不同实例去重掉。配置有问题时，指标缺失和指标为零是两类事件。

| 问题 | 使用证据 | 不能替代它的信号 |
| --- | --- | --- |
| 整卡最近忙不忙 | 设备级 `DCGM_FI_DEV_GPU_UTIL` 和采样窗口 | 某个容器拿到了几个逻辑份额 |
| 哪个容器在用 | 容器归属、PID、设备标识和支持的进程指标 | 按 Pod 数平分整卡读数 |
| 显存还可不可以放一个副本 | [逐卡剩余预留和算力约束](../sharing/12-ACK共享GPU与cGPU显存计量和选卡.md) | 单次 `DCGM_FI_DEV_FB_USED` |
| 请求是否受益 | 入队、等待、首 Token、输出速率与错误率 | 更高的设备活动比例 |

[ACK GPU 监控](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/enable-gpu-monitoring-for-a-cluster)和[监控实践](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/best-practices-for-monitoring-gpu-resources)可对照节点与应用两个视角。自建环境从 [DCGM Exporter](https://docs.nvidia.com/datacenter/dcgm/latest/gpu-telemetry/dcgm-exporter.html) 的实际输出、抓取目标、容器关联一路核对，不假设云上自定义指标一定存在。

### 6.2 设备有曲线，为什么副本数没有变化

[ACK 使用 GPU 指标伸缩](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/enable-auto-scaling-based-on-gpu-metrics)的例子中，`DCGM_CUSTOM_PROCESS_SM_UTIL` 是特定采集链路提供的容器指标，不是所有 DCGM Exporter 都有。普通 HPA 看不到 Grafana 曲线。指标要从采集器进入 Prometheus，经适配器映射为目标 Pod 的自定义指标，HPA 才有可计算的输入。

假设适配器已经把某个 Deployment 每个 Pod 的负载整理成**每 Pod 一个数**，对外指标名仍为 `DCGM_CUSTOM_PROCESS_SM_UTIL`，数值 60 代表 60%。下面仅展示 `autoscaling/v2` 的 `spec.metrics` 列表项：

```yaml
- type: Pods
  pods:
    metric:
      name: DCGM_CUSTOM_PROCESS_SM_UTIL
    target:
      type: AverageValue
      averageValue: "60"
```

这里的 `60` 是指标原单位下的平均目标，不是再去除以 GPU 的资源请求。若适配器返回 0 到 1 的归一值，目标也要等比例调整。不要在 Pods 指标中把 `averageValue` 和 CPU 请求利用率的 `Utilization` 写法混用。

```bash
kubectl get --raw /apis/custom.metrics.k8s.io | jq '.preferredVersion'
kubectl -n demo describe hpa infer
kubectl -n demo get pods -o wide
```

按发现结果继续查对应 API 版本及指标名，逐一核对 Pod、时间和值。假设三个就绪副本分别为 60、75、90，平均 75，忽略容差、缺失数据、上下限和稳定窗口，期望副本数为 `ceil(3 × 75 / 60) = 4`。如果把同一张卡的 90% 复制给三个 Pod，公式会算出 5，却没有证据表明多两个进程能增加物理容量。

**判断顺序：** 显示 Unknown，先查适配器、选择器和数据时间；期望已是 4，第四个 Pod 还 Pending，查调度和单卡余量；四个都 Ready 而排队仍增加，检查是否都挤在同一张卡、模型预热是否完成，以及瓶颈是否在上游。参考 [Kubernetes 自定义指标示例](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale-walkthrough/)与[伸缩算法](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/)。

## 7. 治理原则

告警和优化使用多指标条件，不因低 GPU Util 自动重启。先判断工作负载是否 Latency Sensitive、是否故意保留突发容量、是否在等待同步，再决定调度或参数调整。

参考：[NVIDIA DCGM Profiling Metrics](https://docs.nvidia.com/datacenter/dcgm/latest/user-guide/feature-overview.html#profiling)。
