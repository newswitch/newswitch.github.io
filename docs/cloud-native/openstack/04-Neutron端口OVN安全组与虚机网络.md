---
title: "Neutron 端口、OVN、安全组与虚机网络"
sidebar_label: "04. Neutron 端口、OVN、安全组与虚机网络"
sidebar_position: 4
description: "将逻辑网络和宿主数据路径对应，解释端口绑定、OVN/OVS、浮动地址、MTU 与虚机启动网络。"
tags: [OpenStack, Cinder, 虚拟化]
---

# Neutron 端口、OVN、安全组与虚机网络

## 1. 逻辑对象与物理路径

Neutron Network、Subnet、Port、Router 和安全规则描述逻辑网络，ML2 驱动和相应后端把它们落实到宿主与交换网络。OVN/OVS 是常见实现之一，不是所有 OpenStack 部署的唯一网络。

Port ACTIVE 反映特定绑定状态，不自动证明 Guest 已配置地址、DNS 或默认路由。[Neutron 2026.2](https://docs.openstack.org/neutron/2026.2/admin/)、[OVN](https://docs.ovn.org/en/latest/intro/what-is-ovn.html)。

## 2. 请求如何离开 Guest

```text
Guest NIC → Tap / Virtio / 相应加速接口
→ 宿主交换与逻辑流 → Underlay / Overlay
→ 目标端口或逻辑路由/NAT → 返回
```

SR-IOV 等加速路径可能绕开部分软件交换步骤，因此不能在任意宿主接口抓不到包就宣布没有流量。

## 3. 查询入口

```bash
openstack network list
openstack subnet list
openstack port show learning-port
openstack router list
```

实际诊断使用 UUID，核对 binding host、设备归属、固定 IP、安全组和状态。不同 Role 看到的字段不同，不能把权限隐藏误判为没有配置。

## 4. Floating IP 与 NAT

Floating IP 的外部地址映射、Router 路径、安全组和 Underlay 必须一起通。公网地址已分配，不代表 Guest 服务监听；入站成功还需要正确返回路径。

DHCP/metadata、静态配置与 Guest Agent 也参与启动网络。cloud-init 无法取元数据可能影响密钥和初始化，但不是所有业务包都经过 metadata 服务。

## 5. MTU 与安全

Overlay 封装需要预算，Guest、宿主、隧道与物理链路的 MTU 应按实际协议核对。小包通、大请求超时要用真实目标和报文证据分析 PMTU，不能用任意 VIP 的 ICMP 失败直接认定。

安全组/端口安全与连接跟踪的行为按后端实现确认。排查先保留规则与流量证据，不先清空流表或关闭安全。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Port ACTIVE，但 Guest 无法访问数据库，是否一定是底层交换机坏？**

答：不是，Guest 地址/路由、DNS、过滤、Overlay、返回路径和应用监听都可能失败。

**问：Floating IP 分配成功是否代表端口已对公网开放？**

答：不代表，还需映射、路由、安全策略和真实监听一致，地址存在只是一个对象状态。
