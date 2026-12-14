---
title: "OpenStack 与 Cinder 学习路线"
sidebar_label: "00. OpenStack 与 Cinder 学习路线"
sidebar_position: 0
description: "从身份、计算、网络和块存储的数据路径到部署、卷操作、HA、升级与故障分析，理解 OpenStack。"
tags: [OpenStack, Cinder, 虚拟化]
---

# OpenStack 与 Cinder 学习路线

OpenStack 是一组通过 API 协作的云基础设施服务，不是安装一个进程。Keystone 管身份，Nova 管计算，Neutron 管网络，Glance 管镜像，Cinder 管块存储生命周期；Ceph 等可作为后端，但不是 OpenStack 本身。

本组采用 2026.2 Hibiscus 正式系列的文档入口，不把 master 开发分支当生产基线。[版本状态](https://releases.openstack.org/)、[2026.2 文档](https://docs.openstack.org/2026.2/index.html)。

## 1. 阅读路线

1. [组件和请求](./01-Keystone-Nova-Neutron-Glance与请求路径.md)。
2. [部署、端点和安全](./02-Kolla部署拓扑端点身份与验收.md)。
3. [Cinder 卷与 Ceph/SAN](./03-Cinder卷生命周期os-brick与数据路径.md)。
4. [网络与计算连接](./04-Neutron端口OVN安全组与虚机网络.md)。
5. [HA、升级和故障](./05-HA升级备份容量与分层排障.md)。

虚机执行机制另见 [KVM/QEMU/libvirt](../virtualization/00-KVM-QEMU-libvirt学习路线.md)，SAN 数据路径另见 [存储网络](../../storage/san/00-SAN与多路径学习路线.md)。本组只写原理/步骤，不安装控制面、连接云账号或创建虚机。

## 2. 控制面和数据面

创建卷：用户 → Cinder API → 身份/数据库/消息 → Scheduler → Volume Driver → 后端；虚机 I/O：Guest → 虚拟设备/QEMU → 后端客户端/块路径 → 存储。正常 I/O 不必每个块都经过 Cinder API。

### 2.1 思考与答案 {/* #思考与答案 */}

**问：Cinder API 故障是否意味着已有虚机每一次磁盘读写都立即失败？**

答：不能推断，既有数据路径可能继续运行，但创建、挂载等控制操作会受影响；仍需检查后端和计算侧。

**问：使用 Ceph 后是否不再需要 Cinder？**

答：取决于架构。Ceph 提供存储能力，Cinder 负责云卷生命周期、授权协调和对外 API，两者职责不同。
