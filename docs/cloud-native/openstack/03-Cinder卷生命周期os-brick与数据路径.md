---
title: "Cinder 卷生命周期、os-brick 与数据路径"
sidebar_label: "03. Cinder 卷生命周期、os-brick 与数据路径"
sidebar_position: 3
description: "解释 API、Scheduler、Volume Driver、Attachment 和计算侧 os-brick，区分 RBD 与 iSCSI/FC 后端连接。"
tags: [OpenStack, Cinder, 虚拟化]
---

# Cinder 卷生命周期、os-brick 与数据路径

## 1. 创建卷不传业务数据

Cinder API 接受请求，经身份与配额验证，Scheduler 选择符合 Volume Type/后端能力的服务，Volume Driver 在存储后端创建对象，数据库记录状态。卷 available 表示管理状态，不说明它已被 Guest 挂载。

Volume Type、Availability Zone、后端容量和驱动特性共同影响调度，后端宣称 free 不代表性能与共享故障域都满足。[Cinder 管理](https://docs.openstack.org/cinder/2026.2/admin/)、[API v3](https://docs.openstack.org/api-ref/block-storage/v3/)。

## 2. 挂载经过谁

Nova 与 Cinder 协调 Attachment，计算侧根据连接信息建立受支持的数据通道，libvirt/QEMU 把设备暴露给 Guest。os-brick 参与相应后端的主机连接操作，但不同后端不一定都变成同一个 /dev/sdX。

- iSCSI/FC 通常涉及会话、LUN、主机块设备及可能的多路径。
- Ceph RBD 可由 QEMU/libvirt 使用相应客户端协议直接访问，不必先把每个卷都映射为宿主块设备。
- Guest 看到虚拟块设备，不代表其背后没有网络和独立认证。

[os-brick](https://docs.openstack.org/os-brick/latest/)、[Ceph 与 OpenStack](https://docs.ceph.com/en/latest/rbd/rbd-openstack/)。

## 3. 一次写 I/O

```text
Guest 文件系统 → Virtio → QEMU / vhost 等执行路径
→ RBD 客户端或宿主块设备/多路径 → 存储后端
```

Cinder API 不为每个 4 KiB 写入做一次 HTTP 中转。管理服务故障与后端数据故障的影响范围因此不同。

## 4. 查询和状态对账

```bash
openstack volume list
openstack volume show learning-volume
openstack server volume list learning-vm
```

名称为示例，实际核对 UUID、Attachment、宿主连接和 Guest 状态。in-use 卡住时，不能只 reset-state 为 available 后再次挂到别的机器；旧写端仍活跃可能造成双写与损坏。

Detach 前应用停写、文件系统处理、Guest/主机连接清理和控制状态都应完成，强制操作必须有 fencing 与数据保护前提。

## 5. 快照、备份和 Multiattach

Snapshot 与 Backup 的后端、依赖与故障域可能不同，卷快照不自动具有应用一致性。Multiattach 还需要驱动/卷类型和上层共享访问支持，不能把同一个普通文件系统同时挂到两台机器读写。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Cinder 显示 available，但卷仍在旧 Guest 中可写，能否再次挂载？**

答：不能仅按状态操作，需核对真实连接并隔离旧写端，否则可能造成双写；改状态不是 fencing。

**问：RBD 卷为何不一定在宿主出现 /dev/sdX？**

答：QEMU 可以经 librbd 等路径直接访问后端，宿主块映射不是所有驱动的共同前提。
