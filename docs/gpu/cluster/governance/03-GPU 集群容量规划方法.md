---
title: "GPU 集群容量规划方法"
sidebar_label: "03. GPU 集群容量规划方法"
sidebar_position: 3
description: "容量规划回答三件事：现在够不够、何时买卡、买什么型号/放哪一池。输入来自 DCGM 与队列积压；输出是节点池与 nominalQuota 调整。前置：监控 38～42、多租户 52、节点池 51。"
tags: ["容量规划", "GPU", "Kueue", "利用率", "学习路线"]
date: 2026-07-22 19:15:00
categories: 云原生
---

# GPU 集群容量规划方法

容量规划回答三件事：**现在够不够、何时买卡、买什么型号/放哪一池**。输入来自 DCGM 与队列积压；输出是节点池与 `nominalQuota` 调整。前置：[监控 38～42](../../../sre/observability/gpu/01-DCGM%20Exporter%20GPU%20监控指标详解.md)、[多租户 52](./02-GPU%20多租户与资源配额设计.md)、[节点池 51](./01-生产%20GPU%20集群节点池规划.md)。

## 1. 规划对象

| 维度 | 规划什么 |
|------|----------|
| 型号 | T4 / A100 / H100… 各多少张 |
| 池 | 推理 / 训练 / 共享 各占比例 |
| 租户配额 | 各 ClusterQueue / RQ 的 GPU 上限 |
| 网络/拓扑 | IB 节点数、同 rack 可调度规模 |
| 缓冲 | 故障、升级、突发预留（常 10%～20%） |

## 2. 数据从哪来

**供给（Supply）**

分开维护物理库存、健康可分配资源和当前观测设备集合。DCGM 指标条数会受重复抓取、MIG、Pod 映射和字段缺失影响，不能直接当库存。
Kubernetes Allocatable 则是资源插件公布的调度单位，Time-Slicing 的逻辑份额也不等于物理卡数。

```promql
# 前提：已建立非 MIG 物理设备 Recording Rule；这里只数有效观测，不是库存
count by (cluster) (site_gpu_device_util_ratio)
```

规则生成见 [GPU 告警契约](../../../sre/observability/gpu/02-Prometheus%20GPU%20告警策略设计.md)，
资源时间与分母见 [容量归因](../../../sre/observability/gpu/06-GPU容量利用率与多租户归因.md)。

**需求（Demand）**

- 已分配：按调度器/准入系统确认的有效资源请求统计，区分整卡、MIG Profile 和共享份额；不能简单相加应用容器与 Init Container 的所有请求
- 排队：Kueue/Volcano Pending Workload 数、等待 GPU 的时长
- 业务：vLLM `num_requests_waiting`、训练 Job 排队周报

**效率**

- 相同型号与视图下的平均/P95 活动比例；4.9+ 默认使用 `DCGM_FI_DEV_GPU_UTIL_RATIO`，不是旧的百分数
- 「高显存低利用率」时长（[第 41 篇](../../../sre/observability/gpu/04-GPU%20利用率低但显存占满怎么分析.md)）
- 推理：KV 使用率与 TTFT（[第 42 篇](../../../sre/observability/gpu/05-大模型业务指标与%20GPU%20指标关联分析.md)）

## 3. 简易容量公式

### 3.1 推理

```text
副本数 = ceil(峰值请求/s ÷ 单副本在目标 SLO 下的请求/s)
GPU 基础需求 = 副本数 × 每副本 GPU 数
最终需求 = GPU 基础需求 + 经故障/滚动升级约束计算的预留
```

单副本能力必须固定请求长度分布、输出长度、并行方式、缓存命中与硬件。比如峰值 120 请求/s，
单副本在相同负载下满足 SLO 的能力为 30 请求/s，每副本 2 卡，则基础需求为 4 副本、8 卡；
若需额外保留一个完整副本，至少再留 2 卡，不能把碎片卡数直接当可用副本。

验证顺序：

1. 压测单副本：给定请求形状和 SLO 下的可持续请求/s
2. 峰值请求/s ÷ 单副本可持续请求/s，向上取整得到副本数
3. 副本数 × 每副本 GPU 数 = 推理池规模
4. 按故障域、最大不可用、装载预热和增长确定预留，不把固定 20% 当通用保障

### 3.2 训练

```text
并行度需求（世界大小）× 同时在跑作业数 ×（1 + 排队系数）
```

该乘式只是粗略需求模型。排队需要结合到达分布、运行时长、抢占、Gang/拓扑与等待 SLO，
不能用一个固定的“平均等待/平均运行”阈值决定采购。

### 3.3 配额加总

```text
按 ResourceFlavor 与调度单位核对：
可同时准入的资源需求 ≤ 实际可调度容量
Cohort 借用 = 在共享额度边界内重新分配闲置额度，不产生额外 GPU
```

`nominalQuota`、借贷限制和物理供给分别建账；借用不等于允许作业无条件占用超过真实容量的卡。
保留扩容中额度时还应有明确 AdmissionCheck/就绪条件。
[Kueue 配额与借用](https://kueue.sigs.k8s.io/docs/concepts/cluster_queue/)。

## 4. 决策表

| 信号 | 动作 |
|------|------|
| 推理 TTFT 差 + 活动高 + KV 压力高 | 按实例验证排队、抢占、请求形状和扩副本收益后再选择容量或配置调整 |
| 训练长期排队 + 训练池 util 高 | 扩训练卡或错峰 |
| 总 util 低但 Pending 多 | 检查污点/型号/Gang/配额碎片 |
| 共享池低优占满、高优 Pending | 调 Priority / 池隔离 / 抢占 |
| 某型号闲、另一型号炸 | 迁移工作负载或重新买卡结构 |
| 浪费（高 FB 低 util）多 | 先治空闲常驻，再谈采购 |

## 5. 规划节奏

| 周期 | 做什么 |
|------|--------|
| 周 | 看排队与 SLA，微调配额 |
| 月 | 利用率与成本复盘（第 54 篇） |
| 季 | 型号与池比例、拓扑/网络是否瓶颈 |
| 变更前 | 大模型上线压测 → 回写容量表 |

维护一张表：`型号 | 池 | 物理数 | 配额合计 | 平均util | 排队 P95 | 负责人`。

## 6. 与自动扩缩

- Cluster Autoscaler / Karpenter：按 Pending 扩节点，**标签污点必须与 Flavor 一致**
- Kueue Provisioning AdmissionCheck：与 TAS 联动能扩拓扑域（见 TAS 文档）
- 扩出来的卡要进对的池，否则配额账本与真实供给脱节

## 7. 小结

推理容量先用**业务峰值 ÷ 单副本在目标 SLO 下的能力**得到副本数，再乘每副本卡数并增加可兑现的预留。
用监控继续验证「缺的是卡、是配额还是拓扑」，不能把单卡能力与业务峰值相乘作为卡数。
下一篇把钱算清楚：[成本与利用率](./04-GPU%20集群成本与利用率分析.md)。

## 8. 参考与致谢 {/* #参考与致谢 */}

- [ClusterQueue](https://kueue.sigs.k8s.io/zh-cn/docs/concepts/cluster_queue/)
- [About GPU Telemetry](https://docs.nvidia.com/datacenter/cloud-native/gpu-telemetry/latest/index.html)
- [Kubernetes 多租户 · 配额](https://kubernetes.io/zh-cn/docs/concepts/security/multi-tenancy/)

本文提供可落地的容量方法骨架，具体系数需用压测校准。
