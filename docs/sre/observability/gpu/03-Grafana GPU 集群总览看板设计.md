---
title: "Grafana GPU 集群总览看板设计"
sidebar_label: "03. Grafana GPU 集群总览看板设计"
sidebar_position: 3
description: "设计集群、节点与 GPU、Namespace/Pod/模型和推理业务四层看板，把资源指标、业务 SLO 与故障 Runbook 关联起来。"
tags: ["Grafana", "DCGM", "Prometheus", "看板", "学习路线"]
date: 2026-07-22 18:40:00
categories: 云原生
---

# Grafana GPU 集群总览看板设计

指标进入 Prometheus 后，值班需要的是 **分层看板**，而不是一张塞满几百条曲线的图。本文按四层组织：集群总览 → 节点/GPU → Namespace/Pod/模型 → 推理业务。部署方式参见 [NVIDIA Kubernetes GPU 监控说明](https://developer.nvidia.cn/blog/monitoring-gpus-in-kubernetes-with-dcgm/) 与 [Setting up Prometheus](https://docs.nvidia.com/datacenter/cloud-native/gpu-telemetry/latest/kube-prometheus.html)；指标定义参见 [DCGM Exporter GPU 监控指标详解](./01-DCGM%20Exporter%20GPU%20监控指标详解.md)。

## 1. 接入 Grafana

1. 安装 `kube-prometheus-stack`（含 Grafana）
2. 安装 / 确认 `dcgm-exporter`，Prometheus 能查到 `DCGM_*`
3. 导入 NVIDIA 官方 GPU Dashboard JSON，并核对 Telemetry 文档中的指标定义
4. 再按下面四层 **复制出专用看板**，避免改坏上游 JSON

访问：NodePort、或 `kubectl port-forward svc/...-grafana 3000:80`。

## 2. 四套看板怎么分

| 看板 | 受众 | 回答的问题 |
|------|------|------------|
| A. 集群总览 | 值班 / 老板 | 还有多少卡？热不热？有没有 Xid？ |
| B. 节点与单卡 | SRE / 机房 | 哪台机器、哪张卡异常？ |
| C. Namespace·Pod·模型 | 平台 / 租户 | 谁占用？哪个训练/推理 Job？ |
| D. 推理业务 | 业务 / 算法 | TTFT/排队是否恶化？和 GPU 是否对齐？ |

## 3. 看板 A：集群总览

**顶部 Stat（当下）**

- 物理库存、可分配设备和已分配设备：分别来自资产与调度事实，不能从利用率曲线推算；
- 当前可观测设备数：使用去重后的物理设备集合，并另报采集缺失；
- 平均活动比例、显存占用：先固定设备范围、单位和分母，再聚合；
- Xid 非零设备数：表达观测到的错误状态，不是新发生的错误次数；
- 高温卡数（如 >85℃）

本文与 [告警模板](./02-Prometheus%20GPU%20告警策略设计.md) 使用同一套 `site_gpu_*` 归一化契约。
它们是自行配置的 Recording Rule，不是 Exporter 开箱自带指标：

```promql
count by (cluster) (site_gpu_device_util_ratio)
avg by (cluster) (site_gpu_device_util_ratio)
avg by (cluster) (
  site_gpu_device_memory_used_bytes
  / (site_gpu_device_memory_used_bytes + site_gpu_device_memory_free_bytes)
)
```

第一个查询只能称为“有有效活动样本的设备数”，不能改名成库存。
最后一个是设备占用比例的简单平均；异构容量若需按 Byte 加权，应改用 Used 总和除以对应可用容量总和。
`count(DCGM_...)` 会受重复抓取、Pod 映射、MIG 和字段缺失影响，不能直接当卡数。

**趋势**

- 集群平均 / P95 利用率（`quantile`）
- 总功耗：对 `DCGM_FI_DEV_BOARD_POWER_WATTS` 的整卡实体先按设备身份去重，再求和；
- 低活动/低显存候选设备：只作效率线索，是否可调度仍查配额、Taint、健康、拓扑和资源分配。

**告警列表面板**：接 Alertmanager，只显示 `severity=critical|warning` 的 GPU 规则。

## 4. 看板 B：节点与单卡

变量：`cluster`、`hostname`、`UUID`，MIG 单独增加实例维度。4.9 起默认名称/单位已迁移，旧 `Hostname`、百分数和 MiB 面板不能原样使用。

| 行 | 面板 |
|----|------|
| 活动比例 | `DCGM_FI_DEV_GPU_UTIL_RATIO`、`DCGM_FI_PROF_GR_ENGINE_UTIL_RATIO`、`DCGM_FI_PROF_TENSOR_UTIL_RATIO` |
| 显存 | `DCGM_FI_DEV_FB_USED_BYTES` / `DCGM_FI_DEV_FB_FREE_BYTES`，与所选容量分母对照 |
| 热力 | CELSIUS 温度、WATTS 功耗、HERTZ 时钟 |
| 链路 | Replay Counter 增量与 `*_BYTES_PER_SECOND` 速率 Gauge |

单卡下钻时与 `nvidia-smi` / `topo -m` 对照（[第 35 篇](../../../gpu/cluster/scheduling/12-GPU%20集群拓扑感知调度.md)）。

## 5. 看板 C：Namespace · Pod · 模型

依赖 exporter **Kubernetes 映射**（`-k`）。

变量：`namespace`、`pod`。

建议面板：

- 按 namespace 的 GPU 利用率热力 / TopN
- 按 pod 的显存占用排行
- 训练 Job：可关联 Volcano Job label（若有）
- 空闲占卡：低 util + 高 FB_USED 的 pod 列表（链到第 41 篇）

没有 Pod 标签时，本层只能分析物理设备；有标签后也要区分设备级复制值与进程级采集值，不能直接把同卡多个 Pod 的曲线加成租户总量。

## 6. 看板 D：推理业务

数据源仍是 Prometheus，但指标来自 **vLLM `/metrics`**（[第 28 篇](../../../ai-systems/inference/serving/06-大模型推理服务性能指标设计.md)）与 DCGM **同屏**：

| 左：业务 | 右：GPU |
|----------|---------|
| `num_requests_waiting` | 对应节点 `GPU_UTIL` |
| TTFT / E2E P95 | `FB_USED`、`kv_cache_usage`（业务侧） |
| `generation_tokens` 速率 | `PIPE_TENSOR_ACTIVE` |

关联方法展开见 [第 42 篇](./05-大模型业务指标与%20GPU%20指标关联分析.md)。

Production Stack 自带看板时，可把 DCGM 面板嵌进同一文件夹，统一变量 `cluster` / `model`。

## 7. 设计要点

1. **默认时间 1h / 6h**，总览另提供 24h 容量视角
2. **单位统一**：温度 ℃、功耗 W、显存 GiB、利用率 % 或 0～1 标注清楚
3. **少花哨**：Stat + Time series + Table TopN 足够
4. **链接 Runbook**：面板描述直接关联对应的容量、性能和故障处置文档
5. **用 dcgmproftester 验收**：构造 Tensor 负载后，A/B 看板应能正确反映指标变化

## 8. 小结

| 看板 | 核心指标 |
|------|----------|
| 集群 | 卡数、均利用率、Xid、功耗 |
| 节点卡 | util / 显存 / 温功耗 / PCIe·NVLink |
| 租户 | namespace/pod 占用与浪费 |
| 推理 | 排队·TTFT ↔ GPU·KV |

下一篇：[GPU 利用率低但显存占满怎么分析](./04-GPU%20利用率低但显存占满怎么分析.md)。

## 9. 参考与致谢 {/* #参考与致谢 */}

- [使用 DCGM 监控 Kubernetes 中的 GPU](https://developer.nvidia.cn/blog/monitoring-gpus-in-kubernetes-with-dcgm/)
- [About GPU Telemetry](https://docs.nvidia.com/datacenter/cloud-native/gpu-telemetry/latest/index.html)
- [Setting up Prometheus](https://docs.nvidia.com/datacenter/cloud-native/gpu-telemetry/latest/kube-prometheus.html)

本文在官方 dashboard 之上给出四层信息架构，便于二次定制。
