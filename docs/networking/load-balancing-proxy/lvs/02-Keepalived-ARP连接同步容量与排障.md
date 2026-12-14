---
title: "LVS Keepalived、ARP、连接同步、容量与排障"
sidebar_label: "02. LVS Keepalived、ARP、连接同步、容量与排障"
sidebar_position: 2
description: "给出规划与验收步骤，区分 VRRP、健康检查、连接同步和业务会话，并按双向证据定位故障。"
tags: [LVS, IPVS, 负载均衡]
---

# LVS Keepalived、ARP、连接同步、容量与排障

## 1. 部署阶段

先选 NAT/DR/TUN 与真实拓扑，规划 VIP、Director、Real Server、返回路由、ARP/隧道、过滤和故障域，再配置 IPVS/Keepalived 与应用健康，验证新连接和长连接，最后设计切换与恢复。

配置 VIP、内核 sysctl 和路由会改变生产网络，本文不执行，也不提供脱离拓扑的一键脚本。[Keepalived](https://www.keepalived.org/doc/)。

## 2. VRRP 和健康检查

VRRP 决定 VIP 归属，IPVS 规则决定转发，Checker 判断相应后端条件。VIP 在主节点不证明后端正常，所有后端失败时管理策略应明确定义，而非盲目切换两个同样无法服务的 Director。

VRRP 网络/优先级、故障追踪、抢占和共享依赖需一起评估，不能因有两台机器就承诺没有脑裂。

## 3. ARP 与源地址

DR 场景目标保有 VIP 相关地址时需控制不正确的 ARP 应答，具体策略按内核/网络设计。不要对所有接口一律套用一组 arp_ignore/arp_announce 来掩盖冲突。

安全和反向路径过滤同样可能影响回程；修改前读取当前配置和路径，避免修复一业务却破坏其他网络。

## 4. 连接同步不是应用复制

IPVS 连接同步可帮助部分转发状态接续，但不复制 HTTP Session、数据库事务、进程内缓存和全部协议状态。故障切换仍可能丢连接，客户端必须重连/确认结果。

```bash
ipvsadm -Ln --stats
ip -br addr
ip route
```

只读观察当前 Namespace 的状态，不配置/清空规则。IPVS 与 Netfilter/Conntrack 有各自状态和参数，不把一个表正常当成另一个表也正常。[内核 IPVS](https://www.kernel.org/doc/html/latest/networking/ipvs-sysctl.html)。

## 5. 排障与容量

入口无包看 DNS/VIP/ARP/路由；有请求无后端看规则/调度/健康；后端已收无返回看回程/过滤；切换后断流看 VIP、连接同步、客户端与业务幂等。NAT 模式还应预算返回流量，不能套 DR 的 Director 带宽模型。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：连接同步开启后是否可以承诺用户完全无感切换？**

答：不能，它只同步部分转发状态，网络收敛和应用状态仍可能导致中断。

**问：VIP 主备正常，但全部业务失败，为什么？**

答：VIP 归属与后端健康/路由/应用是不同状态机，应继续核对转发规则与目标。
