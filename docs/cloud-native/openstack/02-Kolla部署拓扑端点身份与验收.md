---
title: "OpenStack Kolla 部署拓扑、端点、身份与验收"
sidebar_label: "02. OpenStack Kolla 部署拓扑、端点、身份与验收"
sidebar_position: 2
description: "介绍 Kolla-Ansible 部署的前提、Inventory、网络、配置、安全与分层验收，避免把单节点工具当生产拓扑。"
tags: [OpenStack, Cinder, 虚拟化]
---

# OpenStack Kolla 部署拓扑、端点、身份与验收

## 1. 先定拓扑再执行安装

控制、网络、计算和存储角色可以组合或独立部署，但故障域、容量与升级影响不同。学习单节点能帮助理解接口，不能验证独立故障域的 HA。

Kolla-Ansible 使用容器化服务和 Ansible 编排；DevStack 主要用于开发测试，不作为生产部署默认。版本必须选择相互兼容的 OpenStack/Kolla、发行版、容器运行时与 Ansible 集合。[Kolla-Ansible 2026.2](https://docs.openstack.org/kolla-ansible/2026.2/)。

## 2. 前置规划

明确管理/存储/租户/外部网络、DNS、NTP、MTU、地址池、VIP、端点证书、磁盘与账户权限。Inventory 中每个主机角色都应可追溯，密码/密钥保存在受管秘密中，不放文章或 Git。

数据库、消息、身份和存储都有自己的备份/恢复方案；只备份容器配置不足以恢复云资源。

## 3. 部署阶段的命令语义

在专用、授权的安装环境中，常见阶段形态如下；本文不运行：

```bash
kolla-ansible --help
kolla-ansible -i inventory prechecks
kolla-ansible -i inventory deploy
```

help 读取工具说明；prechecks 会联系目标并检查前提，不是离线语法认证；deploy 会实际更改目标并部署服务。Inventory、globals、密码与版本需完整准备，不可只复制最后一条命令。[部署指南](https://docs.openstack.org/kolla-ansible/2026.2/user/quickstart.html)。

部署前还需按当前版本指南准备主机、依赖与容器镜像；阶段之间不能用旧版脚本随意混搭。

## 4. Public/Internal/Admin Endpoint

Service Catalog 提供端点坐标，客户端选择 Region 与接口类型。内部可达不表示公网可达，外部证书与内部服务证书也需要正确链路。一个服务的 Catalog 指向旧 VIP，会产生“入口正常但调用下一跳失败”。

## 5. 验收的层次

先验证端点/TLS/身份，再查服务与后端，随后在独立学习项目中设计镜像、网络、实例和卷的完整请求；本文不实际创建。最后验证日志、指标、权限、备份和恢复。

不能仅以容器全为 Up 证明部署成功；控制面进程、依赖健康、资源 API 和 Guest 业务都应有自己的判据。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：prechecks 通过是否证明生产部署可用？**

答：不等于，它检查定义的前提，不能覆盖实际网络、存储、业务和恢复全部情况。

**问：为什么不把 DevStack 单机流程称作生产高可用部署？**

答：它的用途和故障域设计不同，单节点接口学习无法证明多节点服务的可用性与恢复能力。
