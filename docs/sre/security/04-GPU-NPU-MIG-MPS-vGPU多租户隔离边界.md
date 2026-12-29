---
title: "GPU、NPU、MIG、MPS、vGPU 多租户隔离边界"
sidebar_label: "04. 加速器多租户隔离"
sidebar_position: 4
description: "比较整卡、MIG、MPS、时间切片和 vGPU 的资源与安全隔离，不把调度份额误当成硬件边界。"
tags: [GPU, NPU, MIG, MPS, vGPU, 多租户]
---

# GPU、NPU、MIG、MPS、vGPU 多租户隔离边界

## 1. 共享方式

| 方式 | 隔离单位 | 优点 | 主要边界 |
| --- | --- | --- | --- |
| 整卡独占 | 物理 GPU/NPU | 最清晰、性能稳定 | 颗粒度大 |
| MIG | 硬件实例 | 显存/计算等硬件分区 | 型号支持、拓扑和重配置 |
| MPS | 多进程共享执行 | 提高小任务并发 | 故障、QoS和安全边界弱于硬分区 |
| 时间切片 | 时间份额 | 简单提高可用副本 | 显存和故障域仍可能共享 |
| vGPU | 虚拟机/产品定义实例 | VM 集成、策略丰富 | License、Hypervisor 和版本矩阵 |

NPU 的虚拟化与切分能力由具体产品和驱动定义，应使用同一维度评估，不直接套用 MIG 名称。

## 2. 隔离的六个维度

- 显存容量和地址空间；
- SM/AI Core 计算份额；
- Copy Engine、Encoder 等 Engine；
- Cache、内存带宽和功耗；
- Reset、ECC、Xid 等故障域；
- 性能侧信道和资源争用。

Kubernetes Extended Resource 数量只代表调度资源，不能证明上述六项全部隔离。

## 3. MIG

MIG 把受支持 GPU 划分为 GPU Instance/Compute Instance。生产关注：Profile、设备 UUID、拓扑、重配置是否需要停止任务、监控指标如何归属、节点标签和 Device Plugin 策略。

MIG 实例之间隔离更强，但 PCIe、整卡功耗和部分管理故障仍属于同一物理 GPU 故障域。

## 4. MPS 与时间切片

MPS 允许多个 CUDA 进程更高效共享 GPU。它适合受信任工作负载的利用率优化，不应默认作为强租户安全边界。时间切片可能让每个 Pod 看到完整逻辑设备，显存超分和性能抖动需额外治理。

## 5. 设备残留

工作负载结束后，驱动通常负责清理 Context 和显存，但安全要求高的环境还需评估 Reset、ECC 状态、持久化缓存、节点转租户和设备故障后的残留。不能通过读取上一租户显存的实验在生产进行；应使用厂商支持的隔离证明和测试环境验证。

## 6. 调度策略

- 不同信任等级使用不同节点池；
- 敏感训练优先整卡或独占节点；
- MIG Profile 与工作负载显存/计算需求匹配；
- 共享模式设置并发和租户上限；
- 监控以物理卡和实例两个层级聚合；
- 一个物理 GPU 故障时正确计算受影响实例数。

### 6.1 两台八卡机器，为什么调度器看不到十六份相同的资源

设节点 A 运行普通容器，节点 B 使用基于 Kata 的 GPU 直通方案。A 和 B 即使 PCIe 总线上各有八张同型号 GPU，也可能公布不同的资源名，甚至分配粒度完全不同。以下按 [GPU Operator 26.3 的 Kata 方案](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/26.3/deploy-kata-containers.html)与[部署说明](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/deploy-kata-containers.html)举例，不是所有虚拟化产品的限制。

```bash
kubectl get nodes -o json |
  jq -r '.items[] |
    [.metadata.name,
     (.metadata.labels["nvidia.com/gpu.workload.config"] // "-"),
     ((.status.allocatable // {}) | to_entries |
       map(select(.key | startswith("nvidia.com/"))) | from_entries)]
    | @tsv'
```

```text
node-a    -                 {"nvidia.com/gpu":"8"}
node-b    vm-passthrough    {"nvidia.com/pgpu":"8"}
```

第一列是节点，第二列是 Operator 使用的工作负载配置标签，第三列是节点可分配资源示意，仅保留本例涉及的键。标签缺失还要查集群默认配置。资源名也可以因插件设置而变化，先读输出再看模板。

- 请求 `nvidia.com/gpu` 不会自动匹配 `nvidia.com/pgpu`。只改 RuntimeClass 不会把两种资源互相转换。
- Allocatable 表示分配上限，不是当前空闲数；已绑定 Pod 的资源请求也要计算。
- 该版本说明要求直通节点上的全部 GPU 分配给同一台 Kata 虚拟机，不支持只把部分卡改作 Kata 或按这条路径使用 vGPU。不能把文档中的单卡示例原样复制到八卡机器，并假设可以起八个彼此独立的单卡沙箱。

如果要的是八个单卡租户，需要从实际支持的硬件划分与调度组合重新选型；若要的是一个八卡训练任务，再核对客户机内八卡拓扑、通信链路和故障恢复粒度。

### 6.2 节点侧 nvidia-smi 看不到卡，先问谁管理这张卡

在已授权的目标宿主机上查看 PCI 设备绑定，输出中的地址为示例：

```bash
lspci -nnk -d 10de:
```

```text
65:00.0 3D controller: NVIDIA Corporation ...
        Kernel driver in use: vfio-pci
```

这里看的是 `Kernel driver in use`，不是可用模块列表。直通节点上，VFIO 负责把设备交给虚拟机；在 IOMMU 支持下限制设备 DMA 可以访问的内存范围。此时宿主 NVIDIA 驱动没有接管该设备，不能只凭宿主 nvidia-smi 没列出它就判断掉卡。

反过来，在原本应该由普通容器共享的节点上发现 vfio-pci 绑定，则应对照节点池角色和最近的配置变更。先查宿主能否枚举、当前绑定、分配给哪个沙箱、客户机是否识别、用户态能否初始化，最后再检查多卡通信。不要对仍有工作负载的机器直接重绑驱动。

同一 PCI 地址在不同宿主上会重复，客户机看到的总线地址也可能重新编号。关联时应保留节点、物理设备标识、分配记录和沙箱身份。再看[代理与直通的差异](./06-seccomp-AppArmor容器沙箱与设备访问控制.md)，不要把某一种方案下的故障特征推到所有运行时。

参考：[NVIDIA MIG User Guide](https://docs.nvidia.com/datacenter/tesla/mig-user-guide/)、[NVIDIA MPS](https://docs.nvidia.com/deploy/mps/)。
