---
title: "HAMi vGPU 原理与实践"
sidebar_label: "10. HAMi vGPU 原理与实践"
sidebar_position: 10
description: "从传统 HAMi 与 HAMi-DRA 的两条分配路径分析设备库存、调度、容器注入和运行时配额，解释显存单位、软件隔离、MIG 集成与安全部署边界。"
tags: [Kubernetes, GPU, HAMi, DRA, vGPU, 软件隔离]
date: 2026-07-22 16:00:00
categories: 云原生
---

# HAMi vGPU 原理与实践

![封面：HAMi vGPU](/images/k8s-gpu/22-HAMi/vgpu-hami.png)

HAMi 解决两个相连但不同的问题：**把共享需求正确放到设备上，以及让应用实际遵守相应预算。** 前者属于调度和分配，后者依赖硬件、驱动与运行时控制。资源表里的百分比本身不会切出专属 SM，也不会自动提供虚拟机级安全隔离。

本文以 2026-12-03 查阅的 HAMi 2.11 文档为主线，主仓库当前正式补丁为 2.11.1；HAMi-DRA、设备插件、HAMi-Core 和厂商运行时分别核对。HAMi 的 vGPU 是容器共享语境，不能与 NVIDIA 虚拟机 vGPU 产品画等号。

## 1. 为什么 Node 的卡数不够

典型整卡 Device Plugin 中，`nvidia.com/gpu: 8` 可能对应八个物理设备单元；换成共享、MIG 或 HAMi 后，同一个资源键可能具有其他含义。Capacity/Allocatable 也不是实时空闲计数。

默认调度器能够按整数请求判断节点是否放得下，但不会只凭这个数字了解每张卡剩余的内存预算。传统 HAMi 用额外库存和调度协作补充这一层；DRA 则通过标准对象发布结构化设备描述。

## 2. 传统 HAMi 的一次分配

```mermaid
flowchart TD
    A["Pod：卡数、显存、计算请求"] --> B["Admission Webhook：校验与改写"]
    B --> C["Scheduler + Extender：选节点、选设备"]
    D["插件：设备与预算库存"] --> C
    C --> E["分配记录与节点侧 Allocate"]
    E --> F["运行时：设备、库、配置交付"]
    F --> G["HAMi-Core：控制实际调用"]
```

Webhook 处理最终 Pod 与调度入口；Scheduler/Extender 根据设备库存与请求选择节点和设备；Device Plugin 配合 kubelet 完成交付；HAMi-Core 在容器内的 CUDA/NVML 调用路径实施相应控制。不能把全部动作都归给 Webhook，更不能把它理解成数据计算代理。

![HAMi 传统架构](/images/k8s-gpu/22-HAMi/hami-arch.png)

此图用于理解传统组件关系，不代表 HAMi-DRA 也使用完全相同的分配链路。[Device Plugin 与 DRA 的官方比较](https://project-hami.io/docs/core-concepts/device-plugin-and-dra)。

## 3. HAMi-DRA 改变了哪一半

```mermaid
flowchart TD
    A["原有 HAMi 多维资源请求"] --> B["HAMi-DRA Webhook：转换 Claim"]
    B --> C["原生 Scheduler：按 Slice 与容量分配"]
    D["厂商 DRA 驱动：发布库存"] --> C
    C --> E["节点 Prepare / CDI"]
    E --> F["HAMi-Core 或对应执行控制"]
```

转换层保留上层资源表达，把请求转换成 Claim；DRA 驱动发布 Slice，节点侧实现准备与清理。HAMi-Core 仍承担相应运行时约束，不会因为分配对象换成 Claim 就变成 MIG 硬隔离。

这与 DeviceClass 的原生扩展资源关联不同：原生关联可保留扩展资源数量请求，HAMi 转换还要处理显存、计算配额与选卡条件。应检查 Webhook 后的最终 Pod/Claim，不能只看原始 YAML。

HAMi-DRA 是独立项目和配套，不能将主 HAMi Chart 的版本直接写成 DRA 驱动版本。它也不是 NVIDIA 官方 `gpu.nvidia.com` DRA 驱动的另一个名字。[HAMi-DRA 设计](https://project-hami.io/blog/hami-dra-npu-sharing)。

## 4. 配额字段怎样理解

以下是资源片段，需要匹配当前插件模式与受控应用镜像，不是完整安装清单：

```yaml
resources:
  limits:
    nvidia.com/gpu: 1
    nvidia.com/gpumem: 3072
    nvidia.com/gpucores: 30
```

| 字段 | 含义 | 不代表什么 |
| --- | --- | --- |
| gpu | 该模式中的设备或共享单元数 | 必然独占物理整卡 |
| gpumem | 默认 memoryFactor=1 时，每单元按 MiB 表达的内存需求 | 可直接带 Kubernetes `Gi` 后缀 |
| gpumem-percentage | 内存百分比的另一种表达 | 和绝对值相加成为更多内存 |
| gpucores | 对应实现的计算预算/控制输入 | 固定 SM 独占、固定吞吐或 GPU Util 必然相等 |

3072 MiB 为 3 GiB；3000 MiB 不是精确的 3 GiB。内存字段应使用普通整数，并核对 `memoryFactor`、默认值与两种内存表达的优先规则。[内存资源定义](https://project-hami.io/docs/userguide/nvidia-device/specify-device-memory-usage)。

## 5. 软件控制不是硬件分区

![HAMi-Core 设计](/images/k8s-gpu/22-HAMi/hami-core-design.png)

容器内拦截库可在相应内存 API 超过预算时拒绝分配，并调整部分查询视图；计算限制则依赖对应策略和执行路径。支持哪些异步分配、图、VMM 与框架调用，必须按实际库版本验证。

`nvidia-smi` 显示配额总量，证明的是这个查询视图，不能单独证明所有分配接口都受限。内存峰值、Context、工作区、通信缓冲及多进程都应纳入验证。不能通过给容器整个 `/dev`、特权权限或禁用控制库来绕过失败后，再宣称隔离验证成功。

显存配额、性能干扰、地址空间、硬件故障与不可信用户绕过风险也不同。MIG 使用硬件 Profile，HAMi-Core 是软件控制路径；二者可以成为特定组合的组成部分，但不因都叫“切分”而等价。

## 6. MIG 与新功能的归属

HAMi 2.11 的 Flexible MIG 与 NVIDIA DRA Driver 的 `DynamicMIG` 是不同实现，应分别看各自支持表，不能把某一方的 Alpha 或 Stable 标签移给另一方。实例合法布局、创建失败回滚、CDI、监控身份与清理都是动态分配的一部分。

NUMA refit 也不是“开启后总能自动就近”：调度选卡与 kubelet CPU/Topology Manager 需要协作，模式、门控与失败策略各有条件。核心约束是最终设备身份、CPU 亲和性与账本一致，不是只出现一个 NUMA 标签。[模式与支持范围](https://project-hami.io/docs/userguide/device-supported)。

昇腾接入见[template、hami-core 与 ENPU](../pooling/03-HAMi-Ascend模板软切分与ENPU.md)，远程设备调用另见[Remote GPU/Lupine](../pooling/04-远程GPU-Lupine与本地资源池边界.md)。这些模式不应全部堆到同一节点任意混用。

## 7. 安装前先确定谁管理库存

驱动与 Container Toolkit 可以由 GPU Operator 管理，但默认 NVIDIA Device Plugin、HAMi Device Plugin 与另一套 DRA 发布器不能各自把同一物理卡作为空闲容量出售。

在专用节点池中先选分配路径，再按当前 Chart 关闭冲突组件、匹配选择器。不要把“装完完整默认 Operator 再叠加默认 HAMi”当作通用安全流程。GPU Operator `GPUCluster` 路径还有独立集成约束，见[NVIDIA DRA Driver](../dra/03-NVIDIA-DRA驱动GPU分配与ComputeDomain.md)。

先查看正式 Chart 的版本和字段：

```bash
helm repo add hami-charts https://project-hami.github.io/HAMi/
helm repo update
helm search repo hami-charts/hami --versions
helm show values hami-charts/hami --version <PINNED_CHART_VERSION>
```

再保存经过审查的 `values.yaml`。2.11 已调整厂商配置层次，不能沿用旧参数表后只改 Chart 号；也不能把旧示例中的 `scheduler.kubeScheduler.imageTag=v1.27.4` 当作 HAMi 版本。它是 Scheduler 镜像标签，需要匹配所用集群与插件组合。

```bash
helm template hami hami-charts/hami \
  --namespace kube-system \
  --version <PINNED_CHART_VERSION> \
  -f values.yaml
```

渲染通过后仍要核对发行版、驱动、运行时、CDI/注入方式、资源名和已有控制器。本文不提供一条默认全开命令去修改在线节点。

## 8. 四个验收层次

| 检查 | 能证明什么 | 不能证明什么 |
| --- | --- | --- |
| Node 共享容量 | 插件已经发布逻辑单元 | 多个模型一定能放下 |
| Pod/Claim 分配 | 分配账本已记录 | 库已正确加载并执行限制 |
| 查询视图与受控分配 | 对应调用路径符合预算 | 任意框架与权限路径都不可绕过 |
| 业务基线与邻居干扰 | 给定条件下的 Goodput/SLO | 所有负载都具有同样收益 |

共享前后的正确性、启动峰值、长上下文、多进程、图/异步内存、重启与回收需要分别验证。历史现象见[HAMi Core 与 Memory 隔离测试](./11-HAMi-Core与Memory隔离测试.md)，不能把旧版测试的利用率曲线作为新版本普适承诺。

## 9. 练习与答案

**问题：改用 HAMi-DRA 后，是不是无需 HAMi-Core 就能限制实际显存？**

答案：不是。DRA 的记账和执行限额是不同层，仍需相应运行时或硬件能力。

**问题：请求 gpucores=30，监控 GPU Util 是否必须等于 30%？**

答案：不是。指标测量、控制策略、工作负载和时间窗口不同，不能互相替代。

**问题：把显存缩放因子设为 5，是否增加五倍物理 HBM？**

答案：没有。它改变容量表达或超配策略，实际可分配与性能还受实现、物理内存和工作负载约束。

## 10. 参考资料

- [HAMi 正式版本](https://github.com/Project-HAMi/HAMi/releases)
- [Device Plugin 与 DRA](https://project-hami.io/docs/core-concepts/device-plugin-and-dra)
- [内存资源与单位](https://project-hami.io/docs/userguide/nvidia-device/specify-device-memory-usage)
- [设备支持范围](https://project-hami.io/docs/userguide/device-supported)

早期配图与使用示例参考[意琦行 / KubeExplorer 的 HAMi 介绍](https://www.cnblogs.com/KubeExplorer/p/18913850)。本文的版本、分配与隔离边界按上述官方文档说明。
