---
title: "虚机 CPU、NUMA、热迁移、资源与故障排查"
sidebar_label: "04. 虚机 CPU、NUMA、热迁移、资源与故障排查"
sidebar_position: 4
description: "解释 vCPU 竞争、内存本地性、设备直通和热迁移约束，给出资源与数据安全的取证方法。"
tags: [KVM, QEMU, libvirt]
---

# 虚机 CPU、NUMA、热迁移、资源与故障排查

## 1. vCPU 拓扑和物理位置

Guest Socket/Core/Thread 拓扑是暴露给 Guest 的模型，宿主 CPU 绑定决定实际可运行位置，NUMA 内存策略影响数据访问。三者应协调，但不能把 Guest NUMA ID 直接当成宿主同号节点。

超分可以提高资源利用，但在同时繁忙时产生调度竞争；Pinning 也需要留出宿主和 I/O 线程预算，不是把所有核分给 vCPU 就最快。[Domain XML](https://libvirt.org/formatdomain.html)。

## 2. 查询资源与生命周期

```bash
virsh vcpuinfo learning-vm
virsh dommemstat learning-vm
virsh domstate learning-vm --reason
```

统计需要 Guest/Host 支持与相应采样，未出现某字段不代表其为零。状态原因和进程启动时间可帮助区分正常停止、Host 故障、OOM 和设备问题。

## 3. 热迁移搬什么

迁移处理 CPU/内存与设备状态，存储可能共享或采用受支持的块迁移，网络也必须保持可达和身份一致。Pre-copy 会重复复制脏页，Guest 写入速度接近或超过迁移带宽时可能难以收敛。

CPU 模型/特性、固件、QEMU/迁移版本、设备直通、加密、后端存储和网络都是约束；有共享存储不等于所有 Guest 都能热迁移。[迁移](https://libvirt.org/migration.html)。

## 4. 设备直通和恢复

VFIO/IOMMU 用于隔离直通 DMA 相关访问，设备组、Reset 能力和驱动状态影响可用性。直通往往改变迁移与故障恢复条件，不能承诺与普通虚拟设备相同的任意迁移能力。

迁移失败时先确认源 Guest 是否仍运行、目标是否产生部分状态，再按受支持流程清理。不能在未知源状态下同时启动两个写同一盘的 Guest。

## 5. 性能排查

同时取 Guest 请求、vCPU 调度、宿主资源、I/O 线程、存储和网络证据。Guest CPU 不高可能在等 Host 调度或后端 I/O；Host CPU 高也可能是设备模拟/中断而非业务计算。先限定故障层，再改变 CPU/NUMA/缓存。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：迁移需要共享存储，所以共享盘就一定支持热迁移吗？**

答：不是，CPU/设备/版本、网络、权限和迁移协议仍需兼容，直通设备尤其可能限制。

**问：迁移超时后为什么不能直接强制在目标启动？**

答：源端可能仍在写盘，需要确认和隔离写端，防止双运行和数据损坏。
