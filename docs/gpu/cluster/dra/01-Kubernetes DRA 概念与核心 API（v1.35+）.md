---
title: "Kubernetes DRA 概念与核心 API（v1.35+）"
sidebar_label: "01. Kubernetes DRA 概念与核心 API（v1.35+）"
sidebar_position: 1
description: "以 Kubernetes 1.37 为主线，解释 DeviceClass、ResourceSlice、ResourceClaim、模板、结构化设备分配、共享容量与节点准备，并区分 API 和厂商实现的成熟度。"
tags: [Kubernetes, DRA, DeviceClass, ResourceClaim, GPU, 设备分配]
date: 2026-07-22 19:40:00
categories: 云原生
---

# Kubernetes DRA 概念与核心 API（v1.35+）

Device Plugin 典型地向 Node 发布一个整数容量；DRA 则让调度器看到设备描述，按类别、属性与约束为 Claim 选择具体设备。**DRA 统一的是设备申请与分配协议，不是替所有硬件实现虚拟化。**

本文以 Kubernetes `1.37` 的 `resource.k8s.io/v1` 为主线，核验于 2026-12-03。DRA 在 1.34 宣布 GA，1.35 后核心主开关锁定；具体子特性仍有独立阶段。标题中的 1.35+ 是本文学习范围，不是所有子功能的最低版本。[GA 公告](https://kubernetes.io/blog/2025/09/01/kubernetes-v1-34-dra-updates/)、[当前概念页](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/)。

前置是 [Device Plugin](../device-management/01-Kubernetes%20如何识别和管理%20GPU.md)。配置见[设备分配实践](./02-DRA%20集群安装与设备分配实践（v1.34+）.md)，NVIDIA 的具体控制器与限制见[NVIDIA DRA Driver](./03-NVIDIA-DRA驱动GPU分配与ComputeDomain.md)。

## 1. 从数量变为设备选择

| 问题 | Device Plugin 典型路径 | DRA 结构化路径 |
| --- | --- | --- |
| 库存在哪里 | Node 容量，节点插件内部设备表 | 驱动发布的 ResourceSlice |
| 怎样请求 | Pod 的扩展资源数量 | Claim、模板及容器引用 |
| 怎样选设备 | 节点约束加节点侧具体选择；扩展调度器可另补细节 | 调度器结合设备属性和 Claim 约束选择 |
| 怎样交付 | Allocate 返回设备、挂载、环境变量或 CDI | 节点 Prepare 与运行时 CDI 注入 |
| 谁实现隔离 | 驱动、硬件、运行时或拦截层 | 仍是这些实现，不由 Claim 自身提供 |

例如，申请两块卡还可能要求指定型号、同一拓扑域和足够内存。DRA 提供表达与记账的接口，但前提是驱动真实发布属性、调度器理解相应约束。没有发布的 NVLink/NUMA 信息不会凭空被补出来。

## 2. 四个 API 对象

### 2.1 ResourceSlice 是库存描述

驱动发布 pool、设备名称、可访问节点及属性/容量。一个池可以有多个 Slice；调度器必须获得一致的池描述，不能把一个旧 Slice 与新布局随意拼接。应用不应手工修改厂商 Slice 来伪造库存。

#### 2.1.1 同一个池的三份清单能否相加

假设驱动将一个设备池拆成两片。设备布局发生变化，观察者可能暂时同时看到新旧代次。下列为教学快照，最后一列只表示库存，不是空闲卡。

```text
driver               pool   slice  generation  resourceSliceCount  devices
driver.example.com   gpu-a  old-0  17          2                   a,b
driver.example.com   gpu-a  old-1  17          2                   c,d
driver.example.com   gpu-a  new-0  18          2                   a,c
```

1. 按 `spec.driver` 和 `spec.pool.name` 分组。设备名只在驱动与池的上下文中有意义。
2. 看最高的 `spec.pool.generation`，不是每个对象的 `metadata.generation`。第 18 代声明有两片，目前只有一片，池更新尚未完整。不能用旧片补洞，也不能把三个对象看作六份资源。
3. 若随后 `new-1` 报出 `b,e`，第 18 代库存才是 `a,b,c,e`。检查节点可达范围、选择条件、已分配 Claim 和共享约束后，才知道新请求能用哪些设备。

```bash
kubectl get resourceslices -o json | jq -r '
  .items[] | [.spec.driver,.spec.pool.name,.metadata.name,
  .spec.pool.generation,.spec.pool.resourceSliceCount,
  ([.spec.devices[]?.name] | join(","))] | @tsv'
```

如果只是短暂过渡，下一次读取会收敛；若长时间缺片，查驱动发布、API 写入错误和观察者权限。不要手工补写一个 Slice 来凑数。参见 [ResourcePool 的代次与片数](https://kubernetes.io/docs/reference/kubernetes-api/resource/resource-slice-v1/)。

### 2.2 DeviceClass 是类别入口

这是集群级对象，通过 CEL 选择驱动与设备，另可提供厂商配置。当前结构不是旧提案中的 `spec.driverName`；通常通过 `spec.selectors[].cel.expression` 匹配 `device.driver`。Class 不会自动安装驱动或创建物理设备。

### 2.3 ResourceClaim 是请求和分配记录

Claim 位于命名空间中，`spec.devices.requests` 描述要求，`status.allocation` 保存结果。同一个手工 Claim 可以被多个消费者引用，但这表示复用同一分配，不是给每个消费者再分一块卡。节点可达范围、驱动支持与预留数量仍有限制。

### 2.4 ResourceClaimTemplate 是按 Pod 生成请求

模板控制器为引用它的 Pod 创建 Claim。模板、生成的 Claim、Pod 是不同对象：Pod 删除后的垃圾回收和节点释放也有过程，不能将 Pod 进入 Completed 与资源已经安全回收画等号。手工 Claim 则由使用方管理生命周期。

## 3. 一次请求怎样走完

```mermaid
sequenceDiagram
    participant U as 用户
    participant A as API Server
    participant S as Scheduler
    participant D as DRA 驱动
    participant K as kubelet 与运行时
    D->>A: 发布 ResourceSlice
    U->>A: 提交 Claim 或 Template 与 Pod
    S->>A: 读取库存、类别和约束
    S->>A: 保存 Claim 分配并绑定 Pod
    K->>D: NodePrepareResources
    D-->>K: 准备结果与 CDI 设备标识
    K->>K: 运行时注入并启动容器
    K->>D: 不再使用后 NodeUnprepareResources
```

这是当前结构化分配的普通节点设备路径，不是 Scheduler 每次同步 RPC 调用厂商控制器选卡。驱动发布库存和实现准备，调度器依据声明的数据做分配；个别驱动还可能带额外控制器。

Prepare 成功也只到达交付阶段。框架仍要加载库、初始化设备、建立通信组、加载权重和执行算子。模型 Ready 与 SLO 要在更上层验证。[工作流](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/how-dra-works/)。

## 4. CEL 选择的对象与字段

完整 DeviceClass 示例：

```yaml
apiVersion: resource.k8s.io/v1
kind: DeviceClass
metadata:
  name: example-accelerator
spec:
  selectors:
    - cel:
        expression: 'device.driver == "driver.example.com"'
```

`driver.example.com` 是占位驱动，只有真实 Slice 发布同名 driver 时才会匹配。型号、内存、NUMA 属性的域名、字段名与类型必须从驱动文档及 Slice 读取，不能猜一个 `gpu.memory` 就认为通用。

CEL 筛选不等于把配置写入设备。例如表达式匹配 40 GiB 容量，不会自动把 80 GiB GPU 切成两份；若要运行时限额，必须有对应驱动和执行层控制。

## 5. 三种共享不能混淆

| 方式 | 记账对象 | 实际含义 |
| --- | --- | --- |
| 多容器引用同一 Claim | 同一个分配 | 多个消费者获得同一设备访问，不能据此保证各自份额 |
| 独立 Claim 消费容量 | 每份 Claim 的消耗量 | 调度器可分别记账，要求容量模型与驱动支持 |
| Partitionable Devices | 共享 CounterSet 的逻辑设备 | 描述候选布局消耗的重叠资源，避免冲突分配 |

假设同一设备发布 80 GiB 可消费容量，两个 Claim 分别要 30、40 GiB，账面还剩 10 GiB。这只是在该模型下的分配预算；要限制真实分配 API，仍需驱动配合运行时或硬件。调度容量不是实时空闲 HBM。

另一个例子：两个候选 Profile 各消耗同一 8 GiB CounterSet 中的 6 GiB，它们不能一起分配。CounterSet 解决重叠记账，不保证设备确实能创建出这两种 Profile，也不能替代合法布局规则。

## 6. Kubernetes 1.37 的成熟度快照

| 能力 | 阶段 | 需要注意 |
| --- | --- | --- |
| 核心 DRA / v1 对象 | Stable | 安装硬件驱动不等于安装 DRA 驱动 |
| Prioritized List | Stable，1.36 起 | 偏好回退，不是任意不同后端都可互换 |
| Extended Resource Allocation | Stable，1.37 起 | 同节点同资源名只能选 Device Plugin 或 DRA 的一个发布路径 |
| Device Taints、Claim Device Status | Stable，1.37 起 | 还需发布者和驱动正确报告，不能自动检测所有坏卡 |
| Partitionable Devices、Consumable Capacity | Beta，默认启用 | 相关驱动仍可能 Alpha 或不支持 |
| Device Compatibility Groups | Alpha，默认关闭 | 描述互斥模式，不能当作默认已启用能力 |
| Optional Node Operations | Alpha，默认关闭 | 针对特定驱动跳过操作，不改变普通 GPU 的准备要求 |

阶段对应 **Kubernetes 特性**，不是厂商端到端认证。[特性说明](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/dra-features/)、[Feature Gates](https://kubernetes.io/docs/reference/command-line-tools-reference/feature-gates/)。

### 6.1 v1.38 对照：容量扣减和重叠布局

[容量共享与可分区设备](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/capacity-sharing/)在上游 v1.38 的对应机制已标注稳定。上表保留 v1.37 口径。不能从 Kubernetes 版本推定某个驱动已经提供这些能力。

- **单设备扣额度**：假设设备允许多个独立 Claim 申请，共 48 GiB，已分配 20、16 GiB，只剩 12 GiB。新的 14 GiB 不能靠当前实际仅占用 5 GiB 而通过。这里假设没有最小粒度和额外舍入。
- **多个候选设备共用底层资源**：驱动公布四个各值 1 的独立计数器 A、B、C、D。大分区 X 消耗 A、B，小分区 Y 消耗 B，小分区 Z 消耗 C。选 X 后能选 Z、不能选 Y，即使候选列表中三个名字全在。调度器需要看到共享计数关系，才知道它们重叠。

分配结果回答“谁获得什么”，不证明运行时已经限制带宽或显存。把它与[设备污点及使用证据](../../../cloud-native/kubernetes/extensions/03-scheduling/13-动态资源分配-DRA.md)对照阅读。

### 6.2 高优先级任务为什么还在等卡

假设一个低优先级 Pod 使用节点上唯一的 GPU。上游 v1.38 中，**不能默认指望调度器通过抢占释放 DRA 设备**。`DRAPreemption` 属于 Alpha，默认关闭。即使启用，也要检查请求和释放是否在支持范围内。

- 普通 Pod 通过模板生成并拥有 Claim，设备为单节点独占，且没有其他预留消费者：才具备讨论该抢占路径的部分前提，仍需满足优先级与其他调度约束。
- 手工 Claim 可以独立于消费者存在。一个 Pod 退出，不能据此断定这份分配就被释放；可消耗容量共享和 DRA 承接的扩展资源也不在此版本该抢占机制的支持范围内。

另一个容易误读的信号是“没有节点准备调用”。v1.38 的可选节点操作已为 Beta。对确实声明了 `skipNodeOperations` 的设备，需读实际分配结果再判断哪些操作应当发生。普通需要 CDI 交付的 GPU 驱动不能据此省略准备检查。参见 [DRA 特性与限制](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/dra-features/)。

## 7. 与扩展资源过渡

1.37 可用 DeviceClass 的扩展资源关联保留旧 Pod 请求，也可使用 `deviceclass.resource.kubernetes.io/<Class名>`。这与 HAMi-DRA Webhook 把多维请求转换为 Claim 是不同机制；不能把所有桥接都叫同一种转换。[DRA API 对象](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/dra-api/)。

同一资源名可以在不同节点使用不同机制，但同一节点、同一物理库存必须有明确分配所有者。仅改资源名仍可能把同一物理卡重复出售。GPU Operator 的 `GPUCluster`/`ClusterPolicy` 还有更严格的集群级集成限制，见下一篇厂商分析。

## 8. 练习与答案

**问题：DRA 为 Stable，是否说明 Dynamic MIG 和 MPS 集成都可直接默认开启？**

答案：不是。Kubernetes API、厂商驱动特性与目标硬件支持是三张表，必须分别核对。

**问题：三个 Pod 引用一个整卡 Claim，是否分别扣减三份卡容量？**

答案：它们复用同一分配，不等于三次独立分配。是否能共同使用及怎样限额，取决于驱动和运行时。

**问题：Claim 已分配但容器没有设备，优先看哪里？**

答案：检查该节点 Prepare、CDI 规范、运行时及容器事件；不再只盯 Node 的 `nvidia.com/gpu` 计数。

## 9. 参考资料

- [DRA 概念](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/)
- [DRA API](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/dra-api/)
- [DRA 特性](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/dra-features/)
