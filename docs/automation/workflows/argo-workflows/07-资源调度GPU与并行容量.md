---
title: "Argo Workflows 资源、调度、GPU 与并行容量"
sidebar_label: "07. 资源、GPU 与容量"
sidebar_position: 7
description: "从 Pod 资源请求、Kubernetes 调度、GPU 拓扑、并行度和下游配额规划工作流容量。"
tags: [Argo Workflows, GPU, Kubernetes Scheduler, 容量规划, 并行]
---

# Argo Workflows 资源、调度、GPU 与并行容量

Argo 决定“依赖满足后是否创建 Pod”，Kubernetes Scheduler 决定“Pod 放到哪个 Node”。GPU 不足、亲和冲突或 PVC 拓扑不匹配属于调度层，不是 DAG 没解锁。

## 1. 资源链

```text
Workflow Parallelism
→ Controller 创建 Pod 的速率
→ Scheduler 根据 Request/约束放置
→ Device Plugin 分配 GPU
→ kubelet/运行时启动
→ 任务使用显存、网络和存储
```

## 2. GPU 任务 Spec

```yaml
resources:
  requests:
    cpu: "8"
    memory: 32Gi
    nvidia.com/gpu: "1"
  limits:
    nvidia.com/gpu: "1"
```

实际资源名取决于设备插件，例如 NVIDIA 或昇腾插件。还需配置 Node Label/Affinity、Taint/Toleration、Runtime、驱动/固件兼容和必要的共享内存。

## 3. GPU 利用率低不一定缺少并行

可能瓶颈位于：

- 数据下载、解压、预处理或 CPU；
- 单请求 Batch 太小、动态批处理等待不合理；
- Host 到 Device 拷贝、NUMA/PCIe 拓扑；
- 多卡通信、RoCE/InfiniBand/NVLink；
- 输出写存储或同步屏障；
- 显存碎片、OOM 重试或 Kernel 空隙。

同时看 GPU Busy、显存、功耗、PCIe/互联、CPU、磁盘、网络和任务时间线。

## 4. 三层并行控制

- Workflow `parallelism`：单次运行上限；
- Namespace/Controller：全局公平和保护控制面；
- Template Semaphore：数据库、模型服务或许可证等下游配额。

并行度不是越高越快。以吞吐、P95、失败率、队列等待和单位任务成本找到拐点，并保留故障余量。

## 5. Gang 与分布式训练

多节点训练需要所有角色同时就绪时，普通独立 Pod 调度可能造成资源占住但任务无法开始。可结合相应训练 Operator、队列/Gang Scheduler，由 Argo 编排其 CR；不要用无界重试模拟 Gang。

### 5.1 将托管工作流迁到普通集群，为什么并发从 12 变成 4

设 DAG 的准备阶段完成后有 30 个独立推理分片。工作流级 `spec.parallelism: 12`，每个分片需要两张整卡。队列当前能提供 10 张，满足卷拓扑的三台机器各剩 3、3、4 张。忽略其他运行中步骤和资源限制：

```text
工作流上限       12 个 Pod
队列份额上限     floor(10/2) = 5 个 Pod
节点装箱上限     floor(3/2) + floor(3/2) + floor(4/2) = 4 个 Pod
可同时运行       min(12, 5, 4) = 4 个 Pod
```

若每个分片耗时恰好两分钟、能立即补位且无失败，理想下限是八轮、十六分钟。提高工作流并行度不会拼合两台机器上的零散 GPU。再区分[控制器和命名空间级限制](https://argo-workflows.readthedocs.io/en/latest/parallelism/)：它们限制并发工作流数，不能直接当成单个工作流的 Pod 数。

**问题：** 第五个分片在界面显示等待，该去哪里看？

**答案：** 先确认 DAG 前置结果和互斥锁，再找实际 Pod。未创建时看工作流节点状态、控制器限制与创建失败事件；已创建但未绑定时查队列和逐节点请求；已经绑定才去看挂载、镜像和设备初始化。若改为必须五个分片同时可用的训练组，当前布局可能一个组也启动不了。

### 5.2 用 Python 生成一万份任务，控制器真的只看见两个 Pod 吗

假设使用 [Hera 生成工作流](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/build-large-scale-argo-workflows-with-python-sdk)，在 Python 循环里展开 10000 个独立任务，再设置 `parallelism: 2`。提交前看似只会同时启动两个计算 Pod，但提交端已经生成了一份很大的 Spec。即使用 `withParam` 让控制器运行时展开，最终仍要跟踪大量子节点。并发上限、定义大小和状态大小是三件事。

若每项计算只需 0.2 秒，每个 Pod 启动需 5 秒，假设任务串行处理且无其他开销：

| 封装方式 | 单 Pod 耗时 | 累计 Pod 占用时间 | 单次重试的影响 |
|---|---:|---:|---|
| 一项一 Pod | 5.2 秒 | 52000 Pod 秒 | 一项 |
| 100 项一 Pod | 25 秒 | 2500 Pod 秒 | 若无检查点，最多重算 100 项 |

累计时间不是墙钟耗时。并发恒为 2 且每份等长时，理想完成时间再除以 2。若热点集中在同一批，或所有任务争用同一个存储网关，并行度和平均耗时都不足以预测最后一份何时完成。

生成端把输入固化为小批清单，生成 YAML 后先看 `spec.templates` 中实际展开多少任务、输入是大数组还是清单引用。再比较执行记录里节点数、最慢批次、每次重算范围。SDK 的循环发生在提交端，运行时的 `withParam` 发生在控制器侧；两者都不能免掉[输出校验](./03-Template-Steps-DAG与数据依赖.md)。

## 6. Pending 排障

查看 Pod Event：Insufficient GPU/CPU/Memory、未容忍 Taint、Affinity 冲突、PVC Node Affinity、配额、设备插件或镜像拉取。再检查队列策略和节点健康，不要盲目扩容 Controller。
