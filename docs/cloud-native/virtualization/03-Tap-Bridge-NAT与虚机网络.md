---
title: "Tap、Bridge、NAT 与虚机网络"
sidebar_label: "03. Tap、Bridge、NAT 与虚机网络"
sidebar_position: 3
description: "从 Guest Virtio-net 到 Tap、Bridge、路由/NAT 与物理链路，解释虚机网络和过滤的分层诊断。"
tags: [KVM, QEMU, libvirt]
---

# Tap、Bridge、NAT 与虚机网络

## 1. 常见软件路径

```text
Guest NIC → Virtio-net → QEMU/vhost → Tap
→ Linux Bridge/OVS → 宿主路由或物理网卡 → 网络
```

具体后端可能使用用户态网络、vhost-user 或 SR-IOV，不是所有流量都经过相同 Tap/Bridge。应先读域接口定义，再选择抓包位置。[libvirt 网络](https://libvirt.org/formatnetwork.html)。

## 2. Bridge 与 NAT 不同

Bridge 侧重二层连接，Guest 可能直接进入某个二层网络；NAT 网络通过宿主转换地址提供对应访问。默认 libvirt 网络常包含特定 DHCP/DNS 与转发设置，但不把发行版默认当成普遍规则。

Guest 有 IP 不代表有正确默认路由、DNS 或外网授权；NAT 出站成功不代表公网可以直接连入 Guest。

## 3. 只读对应对象

```bash
virsh domiflist learning-vm
virsh net-list --all
ip -br link
ip route
```

宿主命令仅展示，不改变桥或规则。将 Guest MAC、域接口、Tap/Bridge、宿主 NIC 和物理交换端口对应；设备名可能随创建变化，不凭 vnet0 假定属于固定 Guest。

## 4. 过滤与 MTU

Guest 防火墙、libvirt nwfilter、宿主 Netfilter/OVS、云安全组和物理网络都可能过滤。开启 Bridge 不表示自动绕过所有 L3 过滤。

封装、VLAN 与 Overlay 需要有效 MTU 预算。小包可达、大流量失败时对真实路径检查 PMTU/分片与 ICMP 反馈，不能随意把所有接口 MTU 同时调小作为根治。

## 5. 抓包的视角

Host 抓包可能受卸载、虚拟接口和硬件旁路影响。看到校验和异常不一定是真坏包，未在某个接口看到流量也不一定没发送；用两端、关联时序与实际路径验证。抓包可能包含敏感数据，应限定目标、时长和权限。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Guest 能访问公网，为什么外部访问 Guest 不通？**

答：NAT 出站不等于入站映射，还要配置适用入口、路由与过滤，并确认 Guest 监听。

**问：所有虚机包都会经过宿主 Linux Bridge 吗？**

答：不会，OVS、用户态、vhost-user 和直通等路径可能不同，必须按域配置确定。
