---
title: "KVM、QEMU、libvirt 学习路线"
sidebar_label: "00. KVM、QEMU、libvirt 学习路线"
sidebar_position: 0
description: "从 Guest 执行、虚拟设备、存储网络到 CPU NUMA、迁移备份与故障证据，系统理解 Linux 虚拟化。"
tags: [KVM, QEMU, libvirt]
---

# KVM、QEMU、libvirt 学习路线

KVM 提供 Linux 内核虚拟化能力，QEMU 提供虚机进程、设备与执行管理，libvirt 提供统一管理接口与配置。它们不是三个互斥产品，也不等于 BMC 的 Remote KVM。

## 1. 阅读顺序

[执行和设备](./01-vCPU-KVM-QEMU-Virtio与虚机执行.md) → [磁盘与备份](./02-磁盘镜像缓存快照与一致性备份.md) → [网络](./03-Tap-Bridge-NAT与虚机网络.md) → [NUMA、迁移与诊断](./04-CPU-NUMA热迁移资源与故障排查.md)。

采用目标发行版受支持的正式 QEMU/libvirt/内核组合，不把上游最新特性自动视为企业包已启用。libvirt 可能使用单体 libvirtd 或模块化 virtqemud 等服务，取决于系统配置。[libvirt Daemons](https://libvirt.org/daemons.html)、[QEMU](https://www.qemu.org/docs/master/)。

本组只讲原理和命令，不连接 libvirt、不创建/停止 Guest、不迁移或修改磁盘。upstream master 文档只作机制索引，实际命令和 XML 特性以部署正式版本为准。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：KVM 是不是一个带所有管理功能的完整云平台？**

答：不是，它提供底层能力，设备模型、生命周期和云 API 由 QEMU、libvirt 及上层平台协作。

**问：BMC 网页里的 KVM 是否就是 Linux KVM？**

答：不是，前者通常指远程键盘/显示/鼠标控制，后者是内核虚拟化，缩写相同但职责不同。
