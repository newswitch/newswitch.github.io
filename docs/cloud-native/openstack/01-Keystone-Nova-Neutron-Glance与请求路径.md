---
title: "OpenStack Keystone、Nova、Neutron、Glance 与请求路径"
sidebar_label: "01. OpenStack Keystone、Nova、Neutron、Glance 与请求路径"
sidebar_position: 1
description: "解释创建虚机的身份、调度、镜像、网络和卷协调过程，区分数据库状态、异步任务与真实资源。"
tags: [OpenStack, Cinder, 虚拟化]
---

# OpenStack Keystone、Nova、Neutron、Glance 与请求路径

## 1. 谁负责什么

Keystone 颁发受范围约束的身份令牌与服务目录；Nova 管实例调度和生命周期，Placement 表达资源库存/分配；Glance 提供镜像元数据与内容接口；Neutron 管端口、网络和安全；Cinder 管卷。

数据库保存状态，消息系统承载相应服务间工作，缓存/服务发现等属于额外依赖。不能把一个 API 入口返回 202 理解为底层资源已经全部完成。[OpenStack 架构](https://docs.openstack.org/arch-design/)、[2026.2](https://docs.openstack.org/2026.2/index.html)。

## 2. 创建实例经历什么

```mermaid
flowchart TD
  U["客户端 / Keystone 范围"] --> N["Nova API"]
  N --> P["调度与 Placement 资源分配"]
  P --> C["Compute / libvirt / QEMU"]
  C --> I["Glance 镜像 / Cinder 卷"]
  C --> V["Neutron Port / 网络绑定"]
  C --> G["Guest 启动与 cloud-init"]
```

各阶段可能部分完成后失败：资源分配已记录，但卷未挂载；端口已创建，但 Guest 未启动。恢复时应核对关联 ID，而非只看实例 ERROR。

## 3. 只读查看对象

```bash
openstack --version
openstack server list
openstack server show learning-vm
openstack port list --server learning-vm
```

需要预先配置受限 Cloud/Profile，不在日志中输出 Token 或密码。名称可能重复，真实诊断使用 UUID；查询可因 Scope、Region、权限与分页而不完整。[客户端文档](https://docs.openstack.org/python-openstackclient/latest/cli/command-list.html)。

## 4. 镜像和用户数据

镜像包含启动文件系统与相应元数据，不保证网络、密钥、外部数据和应用依赖都在。cloud-init/User Data 在 Guest 内执行，可能受元数据可达性、DNS、包源、权限与脚本幂等影响；不能把所有初始化失败判为 Nova 故障。

镜像内容、虚拟硬件、固件、CPU 架构和 Guest 驱动需兼容，启动成功也不表示业务服务已预热。

## 5. 状态与实际资源对账

按 Request ID、实例 UUID、端口 UUID、卷/Attachment ID、Compute Host 与后端对象建立关联。控制面状态修正只更改记录，不会自动修复 Guest、存储映射和宿主资源；不要直接在数据库改状态作为通用修复。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Nova 显示实例 ERROR，是否可以直接删除它的卷？**

答：不可以，卷可能仍含唯一数据或被实际使用，需核对关联和数据路径、备份与授权。

**问：镜像可以在一台宿主启动，为何另一台不行？**

答：虚拟硬件、CPU/固件、加速、驱动、存储/网络和宿主兼容可能不同，镜像只是执行链的一部分。
