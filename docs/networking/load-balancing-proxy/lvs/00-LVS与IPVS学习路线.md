---
title: "LVS 与 IPVS 学习路线"
sidebar_label: "00. LVS 与 IPVS 学习路线"
sidebar_position: 0
description: "从内核转发、VIP/Real Server 和 NAT/DR/TUN 到 Keepalived、ARP、连接和故障排查，学习 LVS。"
tags: [LVS, IPVS, 负载均衡]
---

# LVS 与 IPVS 学习路线

LVS 通常通过 Linux IPVS 在内核进行相应 L4 调度。它与 Nginx/HAProxy 的应用层代理不同，也不等于 Kubernetes 中任何版本的默认 Service 实现。

## 1. 阅读路径

[模式与数据路径](./01-VIP-RealServer-NAT-DR-TUN与回程.md) → [部署、HA 与排障](./02-Keepalived-ARP连接同步容量与排障.md)。

复用 [VRRP](../../routing-switching/vrrp/00-VRRP学习路线.md) 的选主原理，但 VIP 高可用和业务转发是两个状态机。本组不配置 VIP、IPVS、ARP 或内核参数，不改变网络。[IPVS 文档](https://www.kernel.org/doc/html/latest/networking/ipvs-sysctl.html)、[Keepalived](https://www.keepalived.org/doc/)。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：有 Keepalived VIP 是否就已经有负载均衡？**

答：不一定，VIP 管归属，IPVS/代理与后端健康负责转发，二者可组合但不等同。

**问：IPVS 是否会像 HTTP 代理一样按 URL 路径路由？**

答：通常其 L4 角色不解析同等应用层路由，应由适用网关/代理处理 HTTP 语义。
