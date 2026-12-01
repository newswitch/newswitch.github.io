---
title: "VXLAN EVPN M-LAG 与 RoCE 的分层协同"
sidebar_label: "08. VXLAN EVPN M-LAG 与 RoCE 的分层协同"
sidebar_position: 8
description: "区分接入冗余、Overlay 控制面、隧道数据面和 RDMA 传输，通过普通业务与 AI 通信路径解释四种技术的组合边界。"
tags: [VXLAN, EVPN, M-LAG, RoCE, 网络分层]
---

# VXLAN EVPN M-LAG 与 RoCE 的分层协同

VXLAN、BGP-EVPN、M-LAG、RoCE 经常同时出现在数据中心方案中，但它们不处于同一层，也不是一个请求必须按顺序经过的四个软件。

理解它们，应先问四个不同的问题：接入线缆如何冗余、远端位置如何获知、跨网络报文如何封装、应用数据如何在端点间传输。再把需要的机制组合到具体路径中。

## 1. 四种技术各负责什么

| 技术 | 核心问题 | 主要状态或对象 | 不是它直接负责的事 |
| --- | --- | --- | --- |
| M-LAG | 服务器怎样跨两台交换机建立聚合接入 | 聚合身份、成员、伙伴协调与保护状态 | 为任意租户发布全网主机位置 |
| BGP-EVPN | 谁能到达某 MAC、IP、前缀或以太网段 | 路由、RD/RT、ESI、服务导入与依赖 | 为每一份业务数据执行封装 |
| VXLAN | 怎样在 IP 网络上传送指定逻辑网络的帧 | VTEP、VNI、FDB、封装和承载下一跳 | 自动提供 RDMA 可靠性或加密 |
| RoCEv2 | RDMA 设备怎样借以太网/IP 传输数据 | QP、MR、PSN、完成与拥塞反馈 | 自动创建租户二层 Overlay 或跨机框聚合 |

Underlay 路由仍是独立的一层：它使封装端点或 RoCEv2 端点之间具有 IP 可达性。它可以使用静态路由、BGP、OSPF、IS-IS 等不同方案，不能把 Underlay 简化为一个固定协议。

## 2. 控制消息和客户数据不是同一条路线

```mermaid
flowchart TB
    C["EVPN 控制面<br/>发布和撤销可达信息"] --> T["服务路由与 FDB<br/>邻居与下一跳"]
    H["客户主机发出的帧"] --> T
    T --> V["VTEP 执行 VXLAN 封装"]
    V --> U["Underlay 按外层 IP 转发"]
    U --> D["远端 VTEP 解封装并交付"]
```

图中的箭头表示控制面影响转发状态，不表示客户帧被装进 BGP UPDATE。RR（Route Reflector，路由反射器）如果只承担控制面，就不必成为客户数据的中转点。

因此，BGP 邻居正常与业务正常之间还隔着服务导入、路径解析、表项安装和真实转发。反过来，已有数据面状态可能让部分业务在控制面短时变化期间继续工作；能持续多久取决于状态与故障类型。

## 3. 普通业务可以使用 VXLAN EVPN 而不使用 RoCE

假定虚拟机 A、B 位于不同 Leaf，同属一个租户二层服务。应用使用普通 TCP：

```text
应用 TCP 数据
→ 主机以太网帧
→ 接入 Leaf 根据 EVPN 形成的 FDB 找到远端
→ VXLAN 封装
→ IP Underlay
→ 远端 Leaf 解封装
→ B 的 TCP 协议栈与应用
```

这里没有 QP、MR 或 RDMA 操作。VXLAN 提供逻辑网络承载，TCP 提供应用字节流的可靠传输；二者不能因为“都在传数据”而相互替代。

A 的接入可以单归属，也可以使用 M-LAG，或者使用 EVPN Multihoming。选哪种接入方式，不会把普通 TCP 自动变成 RoCE。

## 4. RoCEv2 可以直接运行在三层 Fabric

假定两台训练服务器的 RDMA 网口位于一个规划好的路由网络中，目标 GID/IP 与路由有效，没有额外租户隧道：

```text
通信库提交 RDMA 工作请求
→ 发送 RNIC 生成 RoCEv2 UDP/IP 报文
→ Leaf / Spine 按目的 IP 转发
→ 接收 RNIC 按 QP 与权限处理数据
→ 通过对应完成和同步语义交给应用
```

这条路径不要求先经过 VXLAN，也不要求一定使用 EVPN。RoCEv2 的 IP 封装和 RC 可靠传输分层见 [RoCE 报文](../rdma-roce/ai-cluster/05-RoCEv2报文寻址与转发.md)与 [RC 可靠传输](../rdma-roce/ai-cluster/17-RoCE可靠传输PSN确认重试与背压.md)。

路径可达也不等于性能良好。还要考虑端点速率、路径容量、QoS、队列、拥塞反馈与设备能力。

## 5. 管理网络与训练网络可以采用不同接入模型

同一台 AI 服务器可能同时连接管理/业务网和训练数据网：

| 网络用途 | 一种可能的设计 | 分析重点 |
| --- | --- | --- |
| 管理、镜像拉取、普通业务 | Bond 加 M-LAG 接入租户网络 | 聚合成员、网关、Overlay 与业务策略 |
| 大规模训练通信 | 多个独立 RDMA 端口与多 Rail | QP 到端口的选择、Rail 故障域、集合通信映射 |

这只是设计示例，不是要求所有集群都如此部署。关键是**服务器有两张网卡，不等于这两张网卡就应该做一个普通 Bond**。

RDMA LAG、Multi-Rail 和应用多路径属于不同能力。操作系统可建立 Bond，也不能单独证明设备支持对应的 RDMA 聚合、性能与故障恢复语义。继续见 [Rail-Optimized 与 Multi-Rail](../ai-fabric/fabric/02-Rail-Optimized与Multi-Rail.md)。

## 6. 如果 RoCE 被放入 VXLAN 之中

某些平台可能让 RDMA 流量经过虚拟化或隧道网络，但必须明确端点、封装与设备支持。不能从“IP 包原则上可以被封装”，推导出端到端 RNIC 卸载、隔离和无损反馈一定成立。

分析时至少画出两套地址：

```text
外层：VTEP-A IP → VTEP-B IP / UDP 4789 / VXLAN VNI
内层：RDMA-A IP → RDMA-B IP / UDP 4791 / RDMA Transport
```

然后分别回答：

1. 谁执行封装，RNIC 的数据是否真的经过这个封装路径？
2. 中间交换机按内层还是外层字段做哈希与 QoS 分类？
3. 内外层 DSCP 如何映射，拥塞产生的 ECN 标记如何传递？
4. MTU 是否同时容纳 RDMA 和额外隧道封装？
5. 是否具有所需的硬件卸载、策略隔离和故障恢复能力？

DSCP 与 ECN 也不能混为一个“优先级数”。前者用于差异化服务分类，后者承载拥塞信号；隧道进入与退出时需要正确处理 ECN，机制背景见 [RFC 6040](https://www.rfc-editor.org/rfc/rfc6040.html)。这不表示任何设备默认都会完整实现所需隧道行为。

## 7. PFC 不是跨整个隧道直接传递的信号

PFC 是相邻以太网端口之间按优先级控制发送的机制。一个端口收到 Pause 后，是否进一步在上游产生反压，取决于本地队列与缓冲状态；它不是把同一份 Pause 原样穿越所有路由器送到最终发送进程。

ECN/CNP 则形成另一种闭环：网络标记、接收端反馈、发送端降速。若存在隧道，外层拥塞是否能正确影响内层接收与反馈，需要单独分析。

所以“VXLAN 能通”与“RoCE 的拥塞控制、PFC 与性能都正确”之间没有自动等号。详细分工见 [QoS 映射](../ai-fabric/fabric/03-RoCE-QoS分类与队列映射.md)和 [PFC](../ai-fabric/fabric/04-PFC原理缓冲阈值与风险.md)。

## 8. 一次故障可能跨越多个机制

假定一侧接入或上联故障，流量绕到存活路径。即使路由和聚合都正确收敛，仍可能出现：

```text
可用路径减少
→ 流量集中到剩余出口
→ 队列积压
→ ECN 标记与发送端降速
→ 极端情况下出现 PFC、丢包或重试
→ 应用完成时间拉长
```

这里的拥塞不一定表示 EVPN 发布了错误路由，可靠传输重试也不一定表示 M-LAG 双主。必须把地址可达、冗余资格、容量和端点传输状态分别判断。

| 典型问题 | 首先对应的机制 |
| --- | --- |
| 两条接入线为什么不能组成同一聚合 | LACP 身份与 M-LAG 协同 |
| 远端主机路由已经收到但没有进入目标租户 | EVPN 导入与依赖 |
| VTEP 可达但客户帧不能交付 | VXLAN、VNI、FDB、MTU 与策略 |
| 链路不丢包却出现 RNR | 接收 WQE 等端点资源 |
| 路径恢复后吞吐下降 | 剩余容量、队列和拥塞控制 |

## 9. 思考与解答

**每一个 RoCE 数据包都要先经过 BGP-EVPN 处理吗？**

不是。BGP-EVPN 发布可达状态，数据面按已形成的表项转发；RoCEv2 也可以直接运行在路由 Fabric 中。

**M-LAG 与 EVPN Multihoming 是否必须同时使用？**

不是。它们可以作为不同接入方案讨论；组合时需要明确产品设计，不能把两套防环和同步机制未经分析地叠加。

**交换机同时支持 VXLAN 与 RoCE，是否证明支持任意 RoCE over VXLAN？**

不能。分别具备两项能力，不表示具体端到端组合、卸载、ECN、MTU 和隔离模型已经受支持。

**为什么单独学完四项技术，还需要理解它们的关系？**

因为一个表象可能跨越多个层级。只有知道谁提供状态、谁转发报文、谁处理可靠性以及谁产生背压，才能避免用错误层的参数解释问题。

## 10. 参考资料

- [RFC 7348 VXLAN 数据面](https://www.rfc-editor.org/rfc/rfc7348)
- [RFC 8365 EVPN Overlay](https://www.rfc-editor.org/rfc/rfc8365)
- [RFC 6040 隧道 ECN 处理](https://www.rfc-editor.org/rfc/rfc6040)
- [Arista MLAG 架构](https://www.arista.com/en/um-eos/eos-multi-chassis-link-aggregation)
- [NVIDIA RoCE 机制与端点能力](https://networking-docs.nvidia.com/mlnxenswum/587061lts/rdma-over-converged-ethernet-roce)
