---
title: "NVIDIA DRA 驱动 GPU 分配与 ComputeDomain"
sidebar_label: "03. NVIDIA DRA 驱动 GPU 分配与 ComputeDomain"
sidebar_position: 3
description: "分析 NVIDIA DRA Driver 的库存、Claim、CDI、GPUCluster 管理边界、共享成熟度与多节点 NVLink ComputeDomain，并区分分配健康和设备健康。"
tags: [NVIDIA, DRA, GPUCluster, ComputeDomain, CDI, MIG]
---

# NVIDIA DRA 驱动 GPU 分配与 ComputeDomain

Kubernetes 能识别 ResourceClaim，并不意味着节点已有 NVIDIA 设备库存。DRA Driver 将实际设备接入这套协议；GPU Operator 则可以负责部署和管理该驱动。**集群 API、设备驱动、部署控制器是三个不同角色。**

本文以 2026-12-03 查阅的 NVIDIA DRA Driver `v0.5.1` 与 GPU Operator 文档为边界，沿设备发现、分配、准备和回收理解实现，不把所有可选功能都作为默认生产能力。[官方集成说明](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/dra-intro-install.html)。

## 1. 两条 Operator 管理路径

| 路径 | 管理对象 | 常见分配入口 |
| --- | --- | --- |
| Device Plugin | ClusterPolicy | Pod 扩展资源 limits |
| NVIDIA DRA Driver | GPUCluster | DeviceClass、ResourceClaim 与容器 claims |

在本文对应的 Operator 集成中，集群不能同时具有 `GPUCluster` 与 `ClusterPolicy`。这比“同节点不要重复发布同一资源”更严格，但它是这套管理实现的约束，不是所有 Kubernetes 厂商驱动的通用定律。

`GPUCluster` 不负责安装内核驱动；驱动需预装或由对应 `NVIDIADriver` 资源管理，CDI 兼容运行时也需准备好。不能把旧 ClusterPolicy 的全部 Toolkit、MIG Manager 或沙箱配置原样挪到新对象。该文档也不支持把旧 ClusterPolicy 部署直接原地转换为 GPUCluster，应按其新建路径评估。

## 2. 一张 GPU 怎样进入容器

```mermaid
flowchart TD
    A["Host：设备与内核驱动"] --> B["DRA 驱动发现设备"]
    B --> C["ResourceSlice：库存与属性"]
    C --> D["DeviceClass / Claim：筛选与请求"]
    D --> E["Scheduler：选择设备和节点"]
    E --> F["节点插件：Prepare"]
    F --> G["CDI 兼容运行时：注入"]
    G --> H["应用：CUDA、通信、模型初始化"]
```

调度交换的是身份、属性、容量和分配结果，不是模型 Tensor。普通设备计算仍在进程、CUDA、驱动和 GPU 之间进行。Claim 已分配，只说明选择完成；CDI 规范与实际注入失败仍会阻止容器使用设备。

类别名称、DRA 驱动名与扩展资源名也不是同一个字段。例如文档中的 `gpu.nvidia.com` 与旧 Pod 的 `nvidia.com/gpu` 不能直接当作同义词替换。是否保留旧请求方式，要查看类别的扩展资源关联，而不是只改一个字符串。

## 3. 不能把全部特性都标成 GA

| v0.5.1 能力 | 文档状态 | 学习时如何处理 |
| --- | --- | --- |
| 整卡与已有 MIG 设备分配 | GA | 作为基本交付路径，仍核对设备支持 |
| ComputeDomain | GA | 仅在满足多节点 NVLink 条件的系统讨论 |
| DynamicMIG | Alpha、默认关闭 | 研究按请求创建实例的生命周期，不替代默认布局流程 |
| ConsumableShares、MPS 接入 | Alpha、默认关闭 | 分别核对容量记账、运行时控制与互斥限制 |
| NVMLDeviceHealthCheck、PassthroughSupport 等 | Alpha、默认关闭 | 不将其默认视为坏卡剔除或虚拟机直通已完成 |

该表描述厂商驱动，不是 Kubernetes 的特性表。1.37 能使用某项 API，也不能自动提升此驱动相应实现的成熟度。

按请求创建 MIG 的控制器会改变实例布局管理，不能改变硬件合法 Profile 和已有客户端的要求。动态分配也不等于正在运行的模型能无损扩显存。不同动态方案的支持条件继续见 [MIG 原理](../sharing/09-MIG%20原理与%20Kubernetes%20配置.md)。

## 4. 共享 Claim 与独立容量分配

假设两个容器引用同一个整卡 Claim，它们复用同一分配，不能因此推导各有一半显存。若改成两个独立容量请求，就还需要库存允许多重分配、调度侧扣减与执行侧约束。

这里至少有四个问题：是否允许打开同一设备、如何记账、如何限制真实内存/计算、出现故障影响谁。DRA 资源对象主要解决前两类协议与状态，后两类要落实到驱动、运行时或硬件。

本文版本的若干共享门控还互相受限，不能把 DynamicMIG、MPS、容量共享和直通全部打开就称为“功能最完整”。也不能认为队列准入或高优先级会自动释放一个正在使用的 Claim；抢占与回收应按目标版本完整链路核对。

## 5. ComputeDomain 管理什么

ComputeDomain 面向多节点 NVLink 的协同工作负载及其访问域，涉及 IMEX 等配套。它不是把任意两台带 PCIe GPU 的服务器变成 NVLink 连接，也不是把所有 HBM 自动合成一个本地分配空间。

可以把三层关系分开：物理 Fabric 提供连接，域管理提供对应访问与配置，框架建立 Rank、分配张量并执行集合通信。即使域准备完成，模型分片、通信组和应用恢复仍由上层负责。

若某台节点退出，应分别判断 Fabric/域状态、Claim 与 Pod 分配、Rank 集合及在途任务。重新获得设备不代表旧 KV Cache 或训练优化器状态已经迁移。机架架构见 [GB200/GB300 NVL72](../../servers/nvidia-dgx/03-GB200-GB300-NVL72机架级架构.md)。

## 6. 健康必须逐层观察

| 层次 | 成功意味着什么 | 仍不能证明什么 |
| --- | --- | --- |
| 插件 gRPC 探针 | 插件服务可响应 | GPU 无硬件故障、资源可正确分配 |
| ResourceSlice | 有发布出来的库存 | 每个设备都适合当前任务 |
| Claim allocation | 有分配结果 | Prepare 已成功 |
| Prepare/CDI | 交付准备完成 | CUDA、NCCL 和模型可运行 |
| DCGM | 对应范围内有遥测数据 | 自动完成 DRA 分配健康剔除 |
| 业务探测 | 指定请求可执行 | 全负载和故障场景都满足 SLO |

只读排查先固定 Pod、Claim、节点与物理身份：

```bash
kubectl get gpuclusters
kubectl get deviceclasses -o yaml
kubectl get resourceslices -o yaml
kubectl get resourceclaims -n <NAMESPACE> -o yaml
kubectl describe pod <POD> -n <NAMESPACE>
```

再按阶段查驱动节点插件、kubelet、CDI 与容器日志。不要在故障中手改 Claim allocation、删除仍在使用的类别或强制重置共享 GPU。

## 7. 练习与答案

**问题：旧 ClusterPolicy 已存在，能否再装 GPUCluster 并期待两个控制器自动分工？**

答案：本文对应集成明确不支持该组合，应先选管理路径。不同资源名也不能解决同一物理设备重复分配的问题。

**问题：ComputeDomain 正常，是否可以不考虑模型的 TP/PP 划分？**

答案：不能。它不是模型分布式执行引擎，张量放置、通信与恢复仍需框架实现。

**问题：DRA Validator 成功一次，是否意味着共享后不会 OOM？**

答案：不是。单次交付验证不涵盖模型峰值、邻居竞争与运行时配额，应分别验证。

## 8. 参考资料

- [NVIDIA DRA Driver 集成与支持表](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/dra-intro-install.html)
- [Kubernetes DRA API](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/dra-api/)
- [Kubernetes DRA 工作流](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/how-dra-works/)
