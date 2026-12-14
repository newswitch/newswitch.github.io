---
title: "vCPU、KVM、QEMU、Virtio 与虚机执行"
sidebar_label: "01. vCPU、KVM、QEMU、Virtio 与虚机执行"
sidebar_position: 1
description: "解释 Guest 指令执行、VM Exit、设备访问与 Virtio/vhost，区分虚拟 CPU、宿主线程与物理核心。"
tags: [KVM, QEMU, libvirt]
---

# vCPU、KVM、QEMU、Virtio 与虚机执行

## 1. vCPU 是可调度执行上下文

Guest 认为自己拥有 CPU，宿主实际把相应 vCPU 线程调度到物理 CPU。KVM 使用硬件虚拟化扩展让适用 Guest 指令直接执行；需要处理的特权事件、设备访问等可产生 VM Exit，再由内核/用户态相应路径处理。

不是每条 Guest 指令都由 QEMU 解释，开启 KVM 与纯软件模拟的执行成本不同。[KVM API](https://www.kernel.org/doc/html/latest/virt/kvm/api.html)。

## 2. QEMU 进程承载什么

QEMU 管理虚拟机地址空间、设备模型和多类线程；vCPU、I/O Thread、主循环不必一一对应物理核。给 Guest 8 个 vCPU 不代表为它永久独占 8 个宿主核，也不保证应用并行度为 8。

```bash
virsh version
virsh list --all
virsh dominfo learning-vm
```

这些是管理查询，需正确 libvirt URI 与权限，不创建或停止虚机。system/session 连接可能看到不同对象，空列表不证明宿主没有 Guest。[virsh](https://libvirt.org/manpages/virsh.html)。

## 3. Virtio 与 vhost

Virtio 定义 Guest/Host 协作的半虚拟设备接口，减少模拟传统设备的额外成本；Guest 驱动与 Host 后端共同参与。vhost 可将部分设备数据面移到适用的内核或用户态后端，不意味着整个虚机都脱离 QEMU。

数据路径按设备类型和配置判断：Virtio-blk、Virtio-scsi、Virtio-net 以及直通设备的行为不同。[Virtio 规范](https://docs.oasis-open.org/virtio/virtio/v1.3/virtio-v1.3.html)。

## 4. 内存映射

Guest 虚拟地址、Guest 物理地址和宿主物理/虚拟映射是不同层。二阶段地址翻译与 TLB、页大小及 NUMA 影响性能；给 Guest 配很多内存也可能受到宿主内存、超分、页回收和限制影响。

气球内存/共享页等机制改变使用和回收行为，不产生无限内存；安全隔离与性能都要按配置评估。

### 4.1 思考与答案 {/* #思考与答案 */}

**问：Guest CPU 利用率低，宿主 vCPU 线程仍有等待，可能是什么原因？**

答：宿主争用、调度与配额、I/O、VM Exit 和 Guest 负载都可能影响，不能只看 Guest 内一条 CPU 曲线。

**问：Virtio 是否等于设备直通？**

答：不是，Virtio 是协作虚拟设备接口，直通让 Guest 访问受隔离的真实设备资源，驱动与迁移边界不同。
