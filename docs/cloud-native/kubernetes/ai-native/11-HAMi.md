---
title: "HAMi：Kubernetes 上的异构算力虚拟化中间件"
sidebar_label: "11. HAMi：Kubernetes 上的异构算力虚拟化中间件"
sidebar_position: 11
description: "区分 HAMi 的调度、设备交付和执行限额，比较传统 Device Plugin 与 HAMi-DRA，并连接 NVIDIA、昇腾及 Remote GPU 的具体模式。"
tags: [Kubernetes, HAMi, DRA, GPU, NPU]
---

# HAMi：Kubernetes 上的异构算力虚拟化中间件

HAMi 将共享设备需求连接到调度和执行控制。它不是把所有 GPU/NPU 转换成相同硬件，也不保证所有模式都提供硬隔离。本文作为 Kubernetes 接入概览，详细机制集中在 GPU/NPU 模块，避免同一能力在不同入口出现相反结论。

资料核验于 2026-12-03，使用 HAMi 2.11 文档。主仓库正式补丁、HAMi-DRA、设备插件与控制库分别发布；某个组件支持新功能，不代表旧安装自动获得相同能力。

## 1. 分清三个技术层次

| 层次 | 负责什么 | 不能替代什么 |
| --- | --- | --- |
| 准入与调度 | 校验请求、选节点与设备、记录预算 | 不代替真实内存/计算限制 |
| 设备交付 | 向 kubelet 注册或发布 Slice，准备设备与配置 | 不保证模型和通信初始化成功 |
| 执行控制 | HAMi-Core 或厂商运行时控制实际调用 | 不自动成为独立硬件故障域 |

资源名 `nvidia.com/gpu` 的数字可能是共享访问单元，不必然是物理卡数。默认 memoryFactor=1 时，`nvidia.com/gpumem: 3072` 表示 3072 MiB；`gpucores: 30` 是相应策略输入，不等于强制独占整卡 30% SM 或固定 30% tokens/s。

## 2. 两条分配路径

```mermaid
flowchart TD
    P["工作负载资源请求"] --> T["传统 HAMi"]
    P --> D["HAMi-DRA 转换层"]
    T --> S["Scheduler / Extender + Device Plugin"]
    D --> C["ResourceClaim + Slice + 原生调度"]
    S --> R["运行时交付"]
    C --> R
    R --> E["相应执行控制与真实设备"]
```

传统路径依赖设备库存和调度协作；DRA 路径把设备请求转成标准对象，并通过节点 Prepare/Unprepare 管理交付。二者仍需对应运行时执行限制。HAMi-DRA 不是 NVIDIA 官方 DRA Driver 的别名，更不意味着可以将多个库存发布器默认叠加。

图中的两条线是选型比较，不表示应在同一节点同时安装两条独立分配链路。[完整请求链路](../../../gpu/cluster/sharing/10-HAMi%20vGPU%20原理与实践.md)。

## 3. NVIDIA 与昇腾的模式不同

| 路径 | 主要机制 | 边界 |
| --- | --- | --- |
| NVIDIA HAMi-Core | CUDA/NVML 调用路径执行预算 | 软件配额，不等同 MIG 或虚拟机 vGPU |
| NVIDIA Flexible MIG | 支持 Profile 的实例管理 | 合法布局、CDI、回收与版本限制 |
| Ascend template | 驱动模板实例 | 模板取整、设备型号与实例生命周期 |
| Ascend hami-core | vNPU 运行时控制库 | 架构、调度器与 CANN 配套 |
| Ascend ENPU | vCANN-RT 与配额策略 | DIE、策略、HDK/CANN 与运行时资产 |
| Remote GPU/Lupine | 客户端向远端 GPU 服务转发调用 | 网络与库兼容、服务端预留，不是模型 API |

统一管理可以共用请求与状态框架，但不让 CUDA 算子直接在 CANN 上运行，也不自动支持跨厂商 TP。详细入口见[昇腾三种模式](../../../gpu/cluster/pooling/03-HAMi-Ascend模板软切分与ENPU.md)和[Remote GPU](../../../gpu/cluster/pooling/04-远程GPU-Lupine与本地资源池边界.md)。

## 4. 不能从资源配置推导的结论

显存查询显示配额，不等于所有分配 API 都已验证；Node 逻辑份额变多，不等于物理算力增加；软件限制不能写成硬件专属 SM；配置超售不等于自动获得 HBM 换出；队列优先级也不等于可以无损挂起、恢复任意模型。

调度 Binpack/Spread 负责放置偏好，CPU Manager/Topology Manager 另有节点侧约束。拓扑优化应核对最终设备、CPU 亲和性与分配记录，而不是看到某个 Label 就认定已经就近。

## 5. 接入与验证

先固定软硬件和组件组合，明确每组设备的唯一分配所有者。Operator 可以承担驱动与 Toolkit，但默认 NVIDIA 插件和 HAMi 不应对同一物理卡各自发布独占容量。新版本 Chart 的厂商配置层次也需按实际 Values 迁移，不能只保留旧参数换 Tag。

验证依次覆盖请求改写、分配账本、容器注入、最小计算、模型峰值、邻居干扰及异常回收。`nvidia-smi`、`npu-smi` 成功只是其中一部分，不能替代框架和业务 SLO。

安装与配置入口见[HAMi 原理与实践](../../../gpu/cluster/sharing/10-HAMi%20vGPU%20原理与实践.md)，历史测试的适用边界见[隔离测试](../../../gpu/cluster/sharing/11-HAMi-Core与Memory隔离测试.md)。

## 6. 练习与答案

**问题：同一 Chart 管理 NVIDIA 和昇腾，是否说明两种设备隔离机制相同？**

答案：不是。资源交付与运行时不同，必须按厂商和具体模式核对。

**问题：只把 nvidia.com/gpu 数量扩大十倍，是否完成共享隔离？**

答案：没有。逻辑槽位只是计数，仍需正确调度、交付和执行控制，并核对物理容量。

## 7. 参考资料

- [HAMi Device Plugin 与 DRA](https://project-hami.io/docs/core-concepts/device-plugin-and-dra)
- [HAMi 设备支持范围](https://project-hami.io/docs/userguide/device-supported)
- [HAMi 正式版本](https://github.com/Project-HAMi/HAMi/releases)
