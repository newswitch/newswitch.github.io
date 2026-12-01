---
title: "RoCE 可靠传输与接收端背压"
sidebar_label: "17. RoCE 可靠传输与接收端背压"
sidebar_position: 17
description: "沿一条 RC QP 解释 WR、报文、PSN、ACK、RNR 和完成事件，区分丢包恢复、接收资源不足与拥塞控制。"
tags: [RoCE, RDMA RC, PSN, ACK, RNR, 背压]
---

# RoCE 可靠传输与接收端背压

RoCEv2 使用 UDP/IP 承载报文，但“UDP 不保证可靠”不等于“RoCE 应用只能接受丢数据”。可靠性可以由更上层的 RDMA Transport 提供。这里讨论最常见的 RC（Reliable Connection，可靠连接）模型，不把它推广到 UD 等其他传输类型。

理解本篇需要先分清 [QP、CQ、MR 与 WR](./03-RDMA对象队列与数据路径.md)，以及 [RoCEv2 报文分层](./05-RoCEv2报文寻址与转发.md)。核心问题是：一份请求被拆成多个包后，设备如何判断缺了什么、该重发什么，以及何时可以向应用报告完成。

RNIC（RDMA Network Interface Controller）指支持 RDMA 的网卡。下文的发送 RNIC、接收 RNIC 是端点设备，不是沿途交换机。

## 1. 一次操作不等于一个网络包

假定应用提交一份 12 KiB 的 Send，当前路径允许每个数据包承载 4 KiB 的 RDMA 数据。忽略头部开销对本例分片数量之外的影响，这次操作需要三个数据包。

```text
一个 Work Request
├── Packet 1：前 4 KiB
├── Packet 2：中间 4 KiB
└── Packet 3：最后 4 KiB
```

WR（Work Request，工作请求）属于应用接口层；WQE（Work Queue Element，工作队列元素）是设备执行所需的队列描述；Packet 是在线上传输的单位；CQE（Completion Queue Entry，完成队列项）用于报告相应工作完成。它们不是数量相等的一组对象。

一个 WR 可能产生多个包；ACK 可能采用累计确认等方式，并非每个数据包后面必然立即出现一份 ACK；并非每个成功的发送 WR 都必须按相同方式产生可轮询 CQE，发送侧还涉及 signaled/unsignaled 策略。

## 2. PSN 表达的是传输序列

PSN（Packet Sequence Number，报文序列号）是 RC 可靠传输维护顺序、检测重复和缺口所需的状态之一。它不是全网 revision，也不是某个应用的任务 ID。

在一条已建立的 QP 传输关系中，接收端需要知道下一份期望报文的位置。用于初始化的发送、接收 PSN 与目标 QP 等参数，属于 QP 建立时需要匹配的状态，见 [ibv_modify_qp 属性说明](https://man7.org/linux/man-pages/man3/ibv_modify_qp.3.html)。

以下只用连续的 Send 数据包举例，避开 Read 请求与响应的额外序列规则：

| 数据包 | PSN | 接收端在顺序接收模型中的变化 |
| --- | --- | --- |
| 第一包 | 100 | 接受后继续等待 101 |
| 第二包 | 101 | 接受后继续等待 102 |
| 第三包 | 102 | 接受后才能完成这份消息所需的后续处理 |

真实 PSN 是有限位宽的序号，存在回绕，不能用无限增长的普通整数比较替代协议序列规则。本例的小整数只帮助看清依赖关系。

## 3. 正常传输的两条方向

```mermaid
sequenceDiagram
    participant App as 发送应用
    participant S as 发送 RNIC
    participant R as 接收 RNIC
    participant Peer as 接收应用
    Peer->>R: 提前发布接收 WQE
    App->>S: 提交 Send WR
    S->>R: 数据包 PSN 100、101、102
    R-->>S: 按协议返回确认
    R-->>Peer: 报告接收完成
    S-->>App: 满足条件后报告发送完成
```

图中两个完成事件不表示接收应用已处理业务，也不规定两端 CPU 轮询到事件的先后顺序。网络协议处理、CQE 生成和应用实际读取 CQ，是不同阶段。

RC 成功完成与本地缓冲区复用的关系需要按操作语义判断。对于这里的 Send，发送方得到成功完成后可以按接口约定复用相应发送缓冲；但它不能因此宣布“远端订单已经入库”。如果需要业务确认，还要由上层协议返回结果。

## 4. 中间一个包丢失会发生什么

继续使用前三个包，假定 101 丢失，102 到达：

```text
接收端已经接受 100
接收端期望 101，却观察到 102
→ 发现序列缺口
→ 通过序列错误反馈或发送端超时等机制触发恢复
→ 补齐缺失的传输状态后才能推进相关完成
```

在基础按序接收与回退重传模型中，缺口可能使后续已到达报文不能直接推进完成，甚至带来重复发送。丢一个包的代价因此可能大于重发这一个包的字节数。

这不是所有 RNIC 的固定算法。部分设备支持增强的乱序接收或重传优化，具体依赖硬件、固件和功能条件。NVIDIA 的 [RoCE OOO 说明](https://networking-docs.nvidia.com/mlnxenswum/587061lts/rdma-over-converged-ethernet-roce)明确把乱序处理作为需要确认支持的能力；不能统一写成“所有 RoCE 都按 TCP SACK 工作”，也不能写成“所有乱序必然丢弃”。

## 5. ACK 丢失不等于数据没有到达

可能存在这样的状态：接收端已经接受了数据，但发送端没有及时获得确认。

```text
数据送达接收端
→ 返回确认丢失或延迟
→ 发送端迟迟不能推进已确认位置
→ 触发相应重试
```

可靠协议需要识别重复，不能把重试无条件当成新的应用消息执行。因此，发送端等待 ACK，说明它缺少确认，不足以单独判定正向数据丢在哪一跳。

也不要把这一点推广成应用层“恰好一次”。连接失败后应用重新提交一笔业务，已经是另一层操作；是否重复执行仍取决于业务 ID、幂等与事务设计。

## 6. RNR 为什么不是交换机缓冲满

RNR（Receiver Not Ready，接收端未就绪）表示相应操作所需的接收资源未准备好。以 Send 为例，接收应用需要提前 Post Receive，让 RNIC 知道把消息交到哪一组接收缓冲。

```text
发送端还有 Send WQE
接收端没有可用 Receive WQE
→ 无法按本次操作语义接收
→ 返回 RNR 反馈
→ 发送端按 RNR 等待与重试规则处理
```

这与某台交换机出口队列满不同：链路可以没有丢包，接收主机也可以仍有很多空闲内存，只是应用尚未发布可用接收描述。

| 操作 | 是否按 Send 那样消耗接收 WQE | 接收侧主要条件 |
| --- | --- | --- |
| Send | 是 | 可用接收 WQE 与足够的接收缓冲 |
| 普通 RDMA Write | 否 | 目标 MR、地址、权限与传输状态有效 |
| RDMA Write with Immediate | 需要接收 WQE 承载通知语义 | 数据写入目标 MR，立即数通知通过接收完成交付 |
| RDMA Read | 不按 Send 模型使用接收队列 | 远端访问权限与 responder 资源等 |

普通 Write 的远端地址来自请求，不是从 Receive WQE 里任选一块缓冲。Write with Immediate 还要区分数据目的地与通知资源，见 [RDMA 编程指南](https://networking-docs.nvidia.com/doca/archive/3-6-0/rdma-aware-networks-programming-guide)。

## 7. 两组重试参数处理不同失败

| 参数组 | 处理的主要情况 | 无法代替什么 |
| --- | --- | --- |
| ACK 超时与普通 retry | 未及时得到所需确认、相关传输恢复 | 无法创建缺失的路由或恢复坏链路 |
| min RNR timer 与 RNR retry | 对端暂时没有相应接收资源 | 无法替接收应用发布新的 WQE |

延长等待能容忍更长的暂时停顿，也可能延迟真正故障的暴露；增加重试能扩大恢复窗口，也可能让资源不足长期隐藏。

这些属性可能采用编码值而非直接毫秒数，特殊值还可能具有不同含义。解释一个参数时必须同时给出单位、编码和适用 QP 类型，不能把配置中的数字直接读成秒。

## 8. 三种背压与反馈分别在控制什么

| 机制 | 作用位置 | 主要处理的问题 |
| --- | --- | --- |
| RNR | RDMA 端到端传输与接收资源 | 相应操作缺少接收 WQE 等条件 |
| ECN/CNP/DCQCN | 网络拥塞信号与发送 RNIC | 降低过大的注入速率，让队列回落 |
| PFC | 相邻以太网端口、指定优先级 | 在接收缓冲危险时暂停上游该类发送 |

它们可以相互影响，但不是同一个开关。接收应用不消费可能导致资源不能补充；PCIe 或内存路径过慢也可能影响 NIC 消费与反压。分析需要从资源的生产与消费关系出发，而不是见到等待就增加 PFC。

一套启用了 PFC 的网络仍需要 RC 可靠传输；RC 能重试也不意味着可以忽略丢包率、乱序和拥塞成本。支持有损 RoCE 的平台同样需要端到端能力与性能条件，不能只靠 UDP/IP 字样作判断。

## 9. Completion 仍不是全局完成

```text
本地 WR 被接受
≠ 数据已到远端
≠ 相应 WR 已成功完成
≠ 远端应用已读到
≠ 一次 Collective 或业务事务已结束
```

轮询 CQ 取走的是完成报告，不是直接查询交换机有没有包。若应用不及时回收完成事件，CQ 也有自身资源边界；[ibv_poll_cq](https://man7.org/linux/man-pages/man3/ibv_poll_cq.3.html)说明了 CQ 轮询与溢出的关系。

跨 QP、跨 CPU/GPU 执行流也不能自动继承某一条 QP 的全部顺序。涉及 GPU 消费时，应继续结合 [GPUDirect 生命周期](./13-GPUDirect内存注册DMA-BUF与生命周期.md)和 [One-Sided 同步](./11-NVSHMEM与GPU-One-Sided通信模型.md)分析。

## 10. 从错误名称推导可能层级

| 观察 | 首先能说明什么 | 还不能说明什么 |
| --- | --- | --- |
| RNR Retry Exceeded | 相应接收未就绪的重试未能恢复 | 一定是光模块或交换机丢包 |
| Transport Retry Exceeded | 所需确认/传输恢复未在窗口内完成 | 已唯一定位到某个交换机 |
| Remote Access Error | 远端地址或权限等访问条件存在问题 | 单纯提高链路带宽能够修复 |
| 大量重试但最终成功 | 可靠机制在掩盖部分异常 | 网络性能已经正常 |

这些是分类入口，不是完整诊断。ACK 回程、对端 QP 状态、路径错误和设备实现都可能影响最终观察。

## 11. 思考与解答

**一次 12 KiB Send 拆成三个包，是否必然产生三个发送 CQE？**

不是。包数与 WR 完成数不是同一统计口径；发送侧还受完成信号策略影响。

**RoCEv2 使用 UDP，为什么还能返回可靠的 Send 完成？**

因为本文的 RC 由 RDMA Transport 维护顺序、确认与恢复，UDP/IP 负责承载。不能把 RC 的语义推广到全部 RDMA Transport。

**网卡持续报 RNR，但交换机没有 Drop，是否矛盾？**

不矛盾。接收 WQE 不足可以发生在完全没有网络丢包的路径上。

**发送完成是否证明远端 GPU 已经开始计算？**

不是。传输完成、设备可见性、流同步与应用消费属于不同层次，需要对应的同步协议。

**开启逐包多路径一定会提高 RoCE 吞吐吗？**

不一定。路径分散可能带来乱序，收益取决于 RNIC 的乱序接收、重传能力和拓扑条件，不能脱离设备能力推导。

## 12. 参考资料

- [NVIDIA RDMA-aware Networks Programming Guide](https://networking-docs.nvidia.com/doca/archive/3-6-0/rdma-aware-networks-programming-guide)
- [NVIDIA RoCE 与 Out-of-Order 能力](https://networking-docs.nvidia.com/mlnxenswum/587061lts/rdma-over-converged-ethernet-roce)
- [rdma-core QP 属性接口](https://man7.org/linux/man-pages/man3/ibv_modify_qp.3.html)
- [rdma-core CQ 完成接口](https://man7.org/linux/man-pages/man3/ibv_poll_cq.3.html)
- [NVIDIA Cumulus RoCE 有损与无损模式](https://docs.nvidia.com/networking-ethernet-software/cumulus-linux-59/Layer-1-and-Switch-Ports/Quality-of-Service/RDMA-over-Converged-Ethernet-RoCE/)
