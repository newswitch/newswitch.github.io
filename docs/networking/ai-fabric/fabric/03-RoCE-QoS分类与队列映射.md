---
title: "RoCE QoS 分类与队列映射"
sidebar_label: "03. RoCE QoS 分类与队列映射"
sidebar_position: 3
description: "建立从 NIC Traffic Class、DSCP/PCP、交换优先级到硬件队列、PFC 和 ECN Profile 的端到端映射。"
tags: [RoCE, QoS, DSCP, PCP, Traffic Class, DCBX, ETS]
---

# RoCE QoS 分类与队列映射

PFC 和 ECN 都作用于特定优先级/队列。若分类错误，参数再正确也不会保护目标流量，
甚至会暂停错误业务。

## 1. 完整映射链

```text
RDMA 应用 / NIC 的报文标记策略
→ IP DSCP 与 ECN；带 VLAN 时还可有 PCP
→ 交换机入口分类 / Trust / 重标记策略
→ Switch Priority / Priority Group
→ Traffic Class
→ Egress Queue
→ 对应的调度和缓冲资源

入口优先级 / PG → PFC 保护与 Headroom
出口队列等拥塞计量对象 → ECN Profile（以芯片模型为准）
```

这是一组关联关系，不是每台芯片完全相同的串行流水线。入口优先级组 PG 与出口 TC/Queue 可能分别参与缓冲核算，PFC 与 ECN 的计量对象也可能不同；不能只因为数值相同就把它们视为同一个对象。

## 2. DSCP、ECN 与 PCP

IPv4/IPv6 Traffic Class 中：

```text
高 6 位：DSCP
低 2 位：ECN
```

修改 DSCP 时必须保留 ECN 位，反之亦然。

### 2.1 用一个字节区分分类与拥塞信号

用 DSCP=26、ECN=`10`（ECT(0)，能够接收 ECN 信号）构造示例：

```text
DSCP                    011010  （26）
ECN                     10      （ECT(0)）
组合后的 IP DS 字节     01101010 = 0x6A = 106

发生拥塞标记后 ECN      11      （CE）
组合后的 IP DS 字节     01101011 = 0x6B = 107
```

DSCP 仍是 26，变化的是 ECN。若分类器正确只取 DSCP 的高 6 位，这两个包仍应属于同一服务类别。若把整个字节当 DSCP 匹配，拥塞标记反而可能改变队列，这是字段解释错误。

这个算例中的 26 是教学选择，不是要求 RoCE 全部使用该 DSCP。应用接口若把参数命名为 Traffic Class，还应确认它接收的是整个 8 位字段，还是单独的 DSCP/服务类别，不能只看名称就填写 26 或 106。

802.1Q VLAN Tag 中 PCP 为 3 位，可表达 0～7 的二层优先级。无 VLAN 报文没有 PCP 字段，
但交换机内部仍可根据 DSCP 映射优先级。

## 3. Trust Boundary

入口端口可以：

- Trust DSCP；
- Trust PCP；
- 不信任端点，统一重标记；
- 按应用/UDP 端口分类；
- 使用 DCBX 协商部分 DCB 参数。

训练节点通常属于受控基础设施，但仍要防止普通业务错误标记进入 Lossless Queue。

设计表：

| 入口类型 | Trust | RoCE 分类 | 普通业务 |
|---|---|---|---|
| GPU Node NIC | DSCP/PCP，按平台 | 映射 Lossless TC | Best Effort |
| 存储节点 | 单独类别 | 按协议和 SLO | 不自动进入 RoCE TC |
| 管理端口 | 不信任高优先 | 重标记 | 管理 TC |
| 外部边界 | 重标记 | 默认不信任 | 策略分类 |

## 4. Traffic Class 与 Queue

交换 ASIC 可能只有有限硬件 Queue。多个 Switch Priority 可以映射同一 TC/Queue。

需要明确：

- RoCE Data 在哪个 Queue；
- CNP 在哪个 Queue；
- Routing/Control 在哪个 Queue；
- Storage/Best Effort 在哪个 Queue；
- Queue 调度是 Strict Priority 还是 WRR/DWRR；
- 每个 Queue 的 Buffer Pool 和 ECN Threshold。

CNP 通常需要低延迟传回发送端，但严格优先队列必须有边界，避免错误流量饿死其他业务。

## 5. ETS

Enhanced Transmission Selection 为 Traffic Class 分配最小带宽/权重，并共享剩余带宽。

它解决拥塞时的调度，不保证报文不丢。与 PFC、ECN 分工：

```text
ETS：谁获得多少发送机会
ECN：队列拥塞时反馈源端降速
PFC：缓冲接近危险水位时按优先级暂停上游
```

## 6. DCBX

DCBX 通过 LLDP 交换 PFC、ETS 和 Application Priority 等信息。

必须决定：

- 主机还是交换机作为配置权威；
- Willing/Non-Willing 行为；
- 不一致时是否自动接受；
- DCBX 未建立时默认值；
- 固件升级后策略是否变化。

自动协商能减少手工错误，也可能把错误配置传播到端点。生产要监控实际 Oper 状态，而不只看 Admin 配置。

## 7. CNP 分类

RoCEv2 拥塞通知包也需要正确分类和队列：

- CNP 被丢或排队过久，会延迟发送端降速；
- CNP 与 RoCE Data 使用完全相同拥塞队列，可能在拥塞时回不去；
- CNP 标记和调度必须与 NIC/交换机设计一致。

不要凭某厂商默认值假设所有环境都使用同一 DSCP/PCP。

### 7.1 一份端到端映射的理论示例

假定一套 Fabric 信任受控端点的 DSCP，表中的内部编号仅为示意。实际平台可能合并或拆分其中的映射。

| 流量 | 线上 DSCP | 入口内部优先级 | 出口 TC/Queue | PFC 设计 | 调度与拥塞处理 |
| --- | --- | --- | --- | --- | --- |
| RoCE Data | 26 | 3 | TC3/Q3 | 只保护设计中的数据优先级 | 按权重调度，关联数据队列 ECN 策略 |
| CNP | 48 | 6 | TC6/Q6 | 本例不启用 | 低延迟返回，避免被数据积压阻塞 |
| 普通业务 | 0 | 0 | TC0/Q0 | 本例不启用 | Best Effort，具有自己的容量与丢弃边界 |

DSCP=26 并不是“全网第 26 个队列”。第一台交换机把它映射成优先级 3，下一台也必须通过自己的分类得到预期结果。内部 TC 编号不一定需要跨设备逐字相同，但线上标记、逐跳分类与 PFC 优先级关系必须保持设计语义。

沿一份 Data 包逐跳推导：端点写入 `0x6A`，Leaf 识别 DSCP=26 并归入数据队列；拥塞时 ECN 变为 CE；下一跳仍按 DSCP=26 分类；接收 RNIC 识别拥塞后产生 CNP；CNP 按自己的类别及时返回。**把 CNP 放回同一条严重积压的数据队列，可能让反馈越拥塞越慢。**

这里的 CNP 分类与调度是一种明确设计，不等于所有网卡都使用相同标记或相同队列编号。

### 7.2 为什么一跳错误就可能破坏整条关系

假定中间 Spine 不再信任 DSCP，而是只按 PCP 分类；经过三层接口的包没有可用 VLAN PCP，结果进入默认类别。两端 NIC 和其余 Leaf 配置正确，也不能补回这一跳已经改变的队列行为。

另一类问题是多个内部优先级共用同一物理队列或缓冲池：看似把普通业务标成别的类别，仍可能在硬件中共享阻塞点。因此要分别说明：

- 分类是否分开。
- 调度资源是否分开。
- 缓冲和 Headroom 是否分开。
- PFC 暂停范围是否只覆盖预期流量。

逻辑标签不同不等于资源完全隔离，配置值相同也不表示两款 ASIC 的资源关系相同。

## 8. 端到端验证

### 8.1 主机 {/* #主机 */}

```bash
ip -d link show <netdev>
ethtool --show-priv-flags <netdev>
mlnx_qos -i <netdev>
lldptool -t -i <netdev>
```

工具取决于驱动和发行版。记录 Admin 与 Oper：

- Trust State；
- DSCP/PCP 映射；
- PFC Enabled Priority；
- ETS/TC；
- Application TLV；
- ECN/DCQCN。

### 8.2 交换机 {/* #交换机 */}

检查每个 Hop：

```text
Ingress Classification
Priority→TC
TC→Queue
PFC Priority
ECN Profile
Queue Scheduler
Buffer Pool
```

### 8.3 数据面 {/* #数据面 */}

抓包/计数器证明：

- 数据包 DSCP/PCP；
- ECN Mark 是否出现；
- 进入哪个 Queue；
- PFC Pause 只作用于设计 Priority；
- 普通业务没有误入 Lossless Queue。

## 9. 配置漂移矩阵

| 错误 | 结果 |
|---|---|
| NIC 发 DSCP，交换机 Trust PCP | 流量进默认队列 |
| 两端 PFC Priority 不一致 | Pause 无法端到端生效 |
| Data 与 CNP 同一低权重队列 | 拥塞反馈延迟 |
| 普通存储流被标成 RoCE | Pause Storm 影响扩大 |
| 中间一跳重写 DSCP | 后续 ECN/PFC Profile 失效 |
| DCBX 覆盖静态配置 | 重启后 Oper 状态改变 |

## 10. 实验

1. 画出两端 NIC 和所有交换 Hop 的映射。
2. 用 RoCE 流量验证目标 Queue 字节增长。
3. 用普通 TCP 流量验证 Best Effort Queue。
4. 制造 NIC DSCP 与交换 Trust 不匹配。
5. 观察 RDMA 性能、Queue、PFC、ECN 变化。
6. 修复后再次抓包和比较计数。
7. 重启端口/节点，确认 Oper 状态保持。

## 11. 掌握标准

看到一个 RoCE 数据包，能够沿每一跳说出 DSCP/PCP、内部 Priority、TC、Queue、Buffer、
PFC 和 ECN Profile；能用计数器证明流量实际进入目标队列。

## 12. 思考与解答

**IP DS 字节从 0x6A 变成 0x6B，DSCP 是否改变？**

没有。高 6 位仍为 26，低 2 位从 ECT(0) 变成 CE。分类与拥塞信号要按字段分别解释。

**两台交换机的 TC 编号不同，是否一定配置错误？**

不一定。内部编号可以不同，关键是线上标记在每一跳都映射到设计中的资源、调度和保护关系。相同编号也不能证明资源模型相同。

**把 CNP 放在和数据完全相同的拥塞队列，有什么风险？**

反馈可能被数据积压阻塞，使发送端迟迟不能降速。CNP 的分类、速率边界与调度需要独立说明，而不是只保证它能路由回来。

## 13. 参考资料 {/* #参考资料 */}

- [NVIDIA RoCE Commands and Counters](https://docs.nvidia.com/networking/display/nvidiaonyxusermanualv3104006/roce%2Bcommands)
- [IEEE 802.1 Data Center Bridging](https://1.ieee802.org/dcb/)
- [RFC 3168 DS 字段中的 ECN](https://www.rfc-editor.org/rfc/rfc3168)
