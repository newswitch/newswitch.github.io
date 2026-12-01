---
title: "PFC 原理、缓冲阈值与风险"
sidebar_label: "04. PFC 原理、缓冲阈值与风险"
sidebar_position: 4
description: "理解按优先级暂停、Xoff/Xon、Headroom、Pause 传播、PFC Storm、死锁与 Watchdog。"
tags: [PFC, IEEE 802.1Qbb, Xoff, Xon, Headroom, Pause Storm]
---

# PFC 原理、缓冲阈值与风险

Priority Flow Control 在某优先级的接收缓冲接近耗尽时，向上游发送 Pause，暂时停止该
Priority 的传输。它降低瞬时溢出丢包，但会传播反压，不能代替容量和 ECN。

## 1. 为什么不是 802.3x 全局 Pause

全局 Pause 会暂停端口全部流量，造成严重 Head-of-Line Blocking。PFC 可对 0～7 的
Priority 分别暂停，让 Lossless 类与其他业务分离。

```text
Priority 3 缓冲接近 Xoff
→ 下游向上游发送 PFC Pause(P3)
→ 上游停止发送 P3
→ 其他 Priority 仍可发送
```

前提是每一跳 Priority 和 Queue 映射一致。

## 2. Xoff、Xon 与 Headroom

- Xoff：达到阈值时发送 Pause；
- Xon：缓冲下降到恢复阈值后恢复发送；
- Headroom：Pause 生效前容纳在途数据的保留空间。

Headroom 至少要覆盖：

```text
链路传播中的数据
+ 对端收到 Pause 前继续发送的数据
+ 本端处理和调度延迟
+ 最大帧
+ 设备实现和安全余量
```

概念估算：

```text
在途字节 ≈ 链路速率(bit/s) × 反应时间(s) / 8
```

实际阈值必须使用交换 ASIC/NIC 厂商的 Buffer 模型、线缆距离、端口速率和 MTU 计算。
不能把另一型号交换机的 Xoff/Xon 数值直接复制。

### 2.1 先规定缓冲计量对象

一种常见模型在入口 Priority Group（PG，优先级组）核算占用，并为暂停生效前仍到达的数据保留 Headroom；ECN 则可能按出口队列的拥塞水位标记。这两份计数可能受相同流量影响，但不是天然相同的一个数。

```text
输入端口与优先级
→ 入口 PG / 共享缓冲关系
→ 交换与调度
→ 出口队列与实际发送
```

具体 ASIC 可能采取不同的共享与核算方式。比较 Xoff 与 ECN 阈值之前，先确认单位、入口/出口口径、静态/动态阈值，以及这些值究竟表示“已用空间”还是“保留余量”。

### 2.2 一个带单位的 Headroom 预算

构造一个**单输入端口、单受保护类别**的简化预算，假设：

| 输入量 | 教学假设 |
| --- | --- |
| 链路速率 R | 400 Gbit/s，使用十进制 bit/s |
| 总反应时间 T | 1.2 μs，含本端触发、Pause 发送/传播、上游响应及剩余在途数据到达的预算 |
| 额外最大帧预算 F | 9216 byte，不含在上项时间预算中 |
| 其他余量 M | 8192 byte |
| 分配粒度 | 256 byte 一格 |

为了保守，假设这段窗口没有可抵扣的排空量，并按整个端口线速持续到达计算：

```text
反应窗口到达字节 = R × T / 8
                = 400 × 10^9 × 1.2 × 10^-6 / 8
                = 60000 byte

原始 Headroom 预算 = 60000 + 9216 + 8192
                  = 77408 byte

按 256 byte 向上取整 = ceil(77408 / 256) × 256
                     = 77568 byte = 75.75 KiB
```

这不是某一交换机的推荐配置。T 的分解、最大帧是否已经被包含、实际占用粒度、内部元数据和厂商预留模型都会改变结果。若 T 已包含完整最大帧尾部，就不能未经说明又重复加入同一份 F；若厂商以 cell 或特殊记账字节核算，也不能直接把 77568 填入参数。

若在这个简化模型中另行分配 80 KiB，即 81920 byte，可用余量为 `81920-77568=4352 byte`，不是 4.352 KiB。GiB/KiB 与十进制 Gbit/s 的单位不能混用。

### 2.3 Headroom 不能只算一次再全芯片共用

四个输入端口都可能同时需要上例的保护量。若设计为每端口独立预留，其预算合计为：

```text
4 × 77568 = 310272 byte = 303 KiB
```

真实硬件可能使用共享 Headroom、动态池或不同端口类别，不能简单以端口数相乘替代全部池设计；但这个算例说明，单端口预算合格不代表全芯片缓冲一定够。

还要区分总共享池耗尽与单 PG 达到阈值。其他流量抢占共享资源，可能使一个看似具有足够 Headroom 的类别失去预期保护条件。应把预留、共享上限和并发假设一起解释，参见 [NVIDIA PFC 与缓冲阈值说明](https://networking-docs.nvidia.com/onyxum/3104006/priority-flow-control-pfc)。

### 2.4 Xoff 与 Xon 之间为什么留回差

在“按已用字节核算”的简化模型中，假设 Xoff=160 KiB、Xon=96 KiB。占用上升到 Xoff 时触发暂停，下降到 Xon 后才允许恢复，相差 64 KiB，避免水位在同一点附近反复暂停、恢复。

若没有新输入，排空这 64 KiB、出口速率固定为 400 Gbit/s：

```text
排空时间 = 64 × 1024 × 8 / (400 × 10^9)
         = 1.31072 μs
```

实际还有新输入、调度竞争与 Pause 的刷新/定时规则，因此这不是固定 Pause 时长。回差能减少频繁切换，却不会创造带宽，也不能修复一个持续过载的出口。

### 2.5 不要用 ECN 闭环时间直接代替 Pause 反应时间

Headroom 主要覆盖相邻发送者停止之前仍会到达的数据；ECN 所需空间则与“标记后，远端接收并反馈，发送端降速”的较长闭环有关。

假定标记后总输入 800 Gbit/s、出口 400 Gbit/s，20 μs 后才开始产生足够降速，简化队列增量为：

```text
(800 - 400) × 10^9 × 20 × 10^-6 / 8
= 1000000 byte ≈ 976.6 KiB
```

它与前面的 75.75 KiB 不矛盾：作用窗口、计量对象和所覆盖的输入不同。只有先把对象映射到同一缓冲模型，才能讨论阈值之间应留多少空间。完整的反馈推导见 [ECN/CNP 与 DCQCN](./05-ECN-CNP与DCQCN拥塞控制.md)。

## 3. Pause 如何传播

下游端口拥塞：

```text
Receiver/Leaf Queue 满
→ Pause 上游 Spine
→ Spine 对相应输入/上游继续反压
→ Pause 可能传播到更多发送端
```

如果拥塞是短暂微突发，Pause 很快解除；如果接收端卡死或容量长期不足，Pause 会持续扩散。

## 4. PFC Storm

PFC Storm 表现为某 Priority 长时间或高频 Pause，可能由：

- 接收端口/主机停止消费；
- 错误线缆/链路降速；
- 下游队列映射错误；
- 持续 Incast 超过出口容量；
- Pause 帧或 PFC 配置异常；
- 共享 Buffer 被其他队列耗尽；
- PFC Deadlock。

影响不仅是“发送慢”，还可能让无关流经过共享上游时一起阻塞。

## 5. PFC Deadlock

多个端口/队列形成循环等待，每个都等待下游释放 Credit/Buffer。

风险与以下因素有关：

- 循环拓扑和流量依赖；
- Priority/Virtual Lane 数量；
- 路由；
- PFC 域过大；
- 缓冲分配；
- 恢复/Watchdog 机制。

避免策略：

- 尽量使用无环 Clos 转发和合理路由；
- 限制 PFC 只在必要 Priority 和域；
- ECN 提前降速；
- 监控长 Pause；
- 使用平台支持的 Deadlock Detection/Recovery；
- 故障恢复行为经过演练。

## 6. PFC Watchdog

Watchdog 可检测队列持续被 Pause，并采取恢复动作，例如临时让队列变为 Lossy 或丢弃以打破死锁。

这是可用性和无损性的权衡：

- 不恢复：可能无限阻塞；
- 恢复并丢包：RC 重试或作业失败，但 Fabric 恢复流动。

阈值和动作必须与作业超时、RC 重试和告警联动。

## 7. PFC 不是越多越好

只在承载目标 RDMA 流量的 Priority 启用。不要：

- 对所有 8 个 Priority 启用；
- 把普通 TCP、管理、存储全部放入同一 Lossless Queue；
- 只开 PFC 不开/不调 ECN；
- 把持续 Pause 当成“零丢包成功”；
- 忽略 Pause Duration，只看 Frame Count。

PFC 持续增加通常说明容量、拥塞控制或接收端存在问题。

## 8. 关键指标

每端口、每 Priority：

```text
PFC Rx Frames / Duration
PFC Tx Frames / Duration
Queue Current / Max Watermark
No-buffer Discards
ECN Marked Packets
CNP Packets
RoCE Retransmission / Error
端口吞吐和 Link State
```

解释方向：

- 设备 Tx PFC：它让上游暂停，说明本地/下游拥塞；
- 设备 Rx PFC：它被下游要求暂停；
- 计数方向定义以厂商文档为准。

## 9. 故障树

```text
PFC Tx 持续增长
├── 本端出口是否拥塞
├── 下游是否回发 Pause
├── 接收主机是否消费
├── 端口是否降速
├── Queue/Buffer 映射是否正确
├── ECN 是否提前生效
└── 是否形成拥塞树/死锁
```

不要只在告警端口改阈值。告警端口可能只是拥塞传播链中的中间节点。

## 10. 实验

在隔离 Fabric：

1. 保存 PFC/Queue/ECN 初始计数。
2. 制造短时 Incast，观察 Xoff/Pause/恢复。
3. 制造持续接收端瓶颈，观察 Pause 传播。
4. 错配一跳 PFC Priority，观察丢包和重试。
5. 触发 Watchdog 测试，记录恢复和作业行为。
6. 开启/调整 ECN 后对比 PFC Duration。
7. 恢复配置并清除实验状态。

不能在承载生产训练的 Fabric 上随意制造 PFC Storm。

## 11. 掌握标准

能够根据端口速率和反应时间解释 Headroom 需求；看到 PFC 告警时沿下游寻找真正拥塞点；
能说明为什么持续 Pause 是风险信号，而不是“无损网络工作正常”的证明。

## 12. 思考与解答

**上例为什么不是只分配 60000 byte？**

60000 只覆盖 R×T/8。按本例明确的假设，还要增加未计入 T 的最大帧预算和额外余量，并按分配粒度向上取整；真实设备可能有不同核算方式。

**单端口 Headroom 足够，是否证明全芯片不会因缓冲不足丢包？**

不能。多个端口、类别和共享池可能同时占用资源，还要看预留、共享上限、并发和实际计量模型。

**ECN 的反馈延迟能否直接填入 PFC Headroom 公式？**

不能机械替代。两者保护的窗口与输入范围不同，且 ECN 和 PFC 可能使用不同计量对象，必须先统一模型。

**Xoff 与 Xon 相差 64 KiB，是否意味着每次暂停固定 1.31072 μs？**

不是。该数值只是无新输入、固定 400 Gbit/s 排空速率下的计算。实际暂停还受流入、调度、Pause 定时与刷新影响。

## 13. 参考资料 {/* #参考资料 */}

- [NVIDIA Priority Flow Control Documentation](https://docs.nvidia.com/networking/display/nvidiaonyxusermanualv3104606lts/priority%2Bflow%2Bcontrol%2B%28pfc%29)
- [IEEE 802.1Qbb Priority-based Flow Control](https://1.ieee802.org/dcb/802-1qbb/)
