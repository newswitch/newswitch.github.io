---
title: "DRA（Dynamic Resource Allocation）：Kubernetes 的新一代资源分配模型"
sidebar_label: "13. DRA（Dynamic Resource Allocation）：Kubernetes 的新一代资源分配模型"
sidebar_position: 13
description: "从 Kubernetes 扩展机制理解 DRA 的结构化库存、调度分配与节点准备，给出 v1 API 字段关系，并连接 GPU/NPU 厂商驱动专题。"
tags: [Kubernetes, DRA, ResourceClaim, 设备分配]
---

# DRA（Dynamic Resource Allocation）：Kubernetes 的新一代资源分配模型

DRA 将设备请求、库存和分配结果放入 Kubernetes 声明式对象。它让调度器可以按设备属性和约束选择具体设备，而不是只知道节点有多少个扩展资源。

本文以 Kubernetes `1.37` 为基线，核验于 2026-12-03。DRA 在 1.34 宣布 GA，核心能力在后续版本锁定；共享容量、切分、设备健康等子功能及厂商实现仍应分别核对。[GA 公告](https://kubernetes.io/blog/2025/09/01/kubernetes-v1-34-dra-updates/)。

## 1. Kubernetes 与驱动分别负责什么

Kubernetes 提供 API、结构化分配与节点调用协议；驱动发布实际库存、提供设备属性并实现节点准备。设备内存限制、硬件实例和远程调用仍需厂商或运行时实现，不能用“DRA 已开启”替代这些条件。

当前结构化路径中，普通调度阶段不是 Scheduler 每次同步 RPC 调用厂商控制器决定设备。它主要读取 ResourceSlice、Class 和 Claim 进行选择，之后才由 kubelet 调节点驱动准备设备。

```mermaid
flowchart TD
    D["驱动发布 ResourceSlice"] --> S["Scheduler 读取库存与约束"]
    C["DeviceClass 与 ResourceClaim"] --> S
    S --> A["保存分配并绑定 Pod"]
    A --> K["kubelet 调 NodePrepareResources"]
    K --> R["CDI 运行时交付设备"]
    R --> P["应用初始化与计算"]
```

## 2. 核心对象与正确字段位置

| 对象 | 作用 | 常见误解 |
| --- | --- | --- |
| DeviceClass | 类别与 CEL 选择 | 当前不使用旧提案的 `spec.driverName` 字段 |
| ResourceSlice | 驱动发布的库存、属性与容量 | 不是用户随意扩容设备的配置 |
| ResourceClaim | 命名空间中的请求与分配 | 有 allocation 不等于模型 Ready |
| ResourceClaimTemplate | 按 Pod 生成 Claim | 不等于所有 Pod 共用模板产生的同一设备 |

例如，管理员可用 `device.driver == "driver.example.com"` 选择某个驱动；这里域名为占位。工作负载的完整模板结构如下：

```yaml
apiVersion: resource.k8s.io/v1
kind: ResourceClaimTemplate
metadata:
  name: accelerator-one
  namespace: default
spec:
  spec:
    devices:
      requests:
        - name: accelerator
          exactly:
            deviceClassName: example-accelerator
            allocationMode: ExactCount
            count: 1
```

`requests` 位于 `spec.spec.devices`，不是直接放在模板 `spec.spec` 下。型号/NUMA 过滤字段必须与实际 Slice 属性及类型一致，不能臆造一个带 `.value` 的通用字段。

Pod 还需在 `spec.resourceClaims` 声明来源，再由容器 `resources.claims` 引用 Pod 内的别名。完整 Class、Claim、Pod 与排障步骤见[设备分配实践](../../../../gpu/cluster/dra/02-DRA%20集群安装与设备分配实践（v1.34+）.md)。

## 3. 分配、共享与执行隔离

多容器引用同一个 Claim，是复用同一分配。独立 Claim 分别消费同一设备容量，是另一种记账方式；Partitionable Devices 又用于表示重叠逻辑设备消耗。它们不能统一理解成“Pod 申请百分比后内核自动硬隔离”。

1.37 的扩展资源关联可保持旧式数量请求；HAMi-DRA 的多维请求转换还涉及显存、计算和选卡规则，不是同一个机制。原生 ResourceQuota、队列准入、DRA 分配与运行时限额也分属不同阶段。

## 4. 接入前核对三张支持表

| 表 | 应记录什么 |
| --- | --- |
| Kubernetes | 服务器版本、API、子特性阶段和开关 |
| 驱动实现 | 驱动/Chart、库存属性、准备方式、CDI、健康、共享限制 |
| 应用与硬件 | 设备型号、OS 架构、驱动运行时、框架、算子与通信 |

同资源名可以在不同节点采用 Device Plugin 或 DRA，但同节点同一物理设备要有唯一分配所有者。GPU Operator 的新管理路径另有限制，不应把两套部署简单叠加。

具体技术入口：

- [DRA 核心对象与 1.37 成熟度](../../../../gpu/cluster/dra/01-Kubernetes%20DRA%20概念与核心%20API（v1.35+）.md)
- [NVIDIA DRA Driver、GPUCluster 与 ComputeDomain](../../../../gpu/cluster/dra/03-NVIDIA-DRA驱动GPU分配与ComputeDomain.md)
- [HAMi 与 HAMi-DRA](../../../../gpu/cluster/sharing/10-HAMi%20vGPU%20原理与实践.md)
- [昇腾模板切分与 ENPU](../../../../gpu/cluster/pooling/03-HAMi-Ascend模板软切分与ENPU.md)

## 5. 练习与答案

**问题：Slice 中显存容量是 80 GiB，是否意味着每个 Claim 都获得 80 GiB？**

答案：不是。要看分配对象、数量、共享方式与容量消费；发布总容量不等于为每个消费者复制物理资源。

**问题：DRA 驱动 Pod 正常，为什么应用还会启动失败？**

答案：库存、分配、Prepare、运行时注入、库兼容与应用初始化是不同阶段。应顺着最终 Claim、Pod Events 和节点日志定位。

## 6. 参考资料

- [DRA API 对象](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/dra-api/)
- [DRA 工作流](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/how-dra-works/)
- [DRA 特性阶段](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/dra-features/)
