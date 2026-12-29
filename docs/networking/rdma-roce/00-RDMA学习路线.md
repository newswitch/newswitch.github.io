---
title: "RDMA、RoCE 与 InfiniBand：从一次传输到整张网络"
sidebar_label: "00. RDMA 学习路线"
sidebar_position: 0
description: "按通信对象、传输协议、GPU 数据路径和交换网络区分 RDMA 与 AI Fabric 的学习入口。"
tags: [RDMA, RoCE, InfiniBand]
---

# RDMA、RoCE 与 InfiniBand：从一次传输到整张网络

两台服务器能跑通 RDMA，不代表 64 台同时通信就不会拥塞。把问题按规模拆开，避免从一条慢链路直接跳到交换网配置。

1. **一次操作**：[RDMA 概述](./01-RDMA技术详解（一）：RDMA概述.md) → [Send / Receive](./02-RDMA技术详解（二）：RDMA-Send-Receive操作.md) → [队列与完成事件](./ai-cluster/03-RDMA对象队列与数据路径.md)。说清谁提交请求，谁报告完成。
2. **两台主机**：对比 [InfiniBand](./ai-cluster/04-InfiniBand-Fabric原理.md) 和 [RoCEv2](./ai-cluster/05-RoCEv2报文寻址与转发.md)，再读[可靠传输与重试](./ai-cluster/17-RoCE可靠传输PSN确认重试与背压.md)。
3. **设备到网卡**：[GPU/NIC 亲和](./ai-cluster/06-GPU-NIC拓扑与NUMA亲和.md) → [GPUDirect RDMA](./ai-cluster/07-GPUDirect-RDMA原理与实践.md)。分清主机内存中转和设备直接访问。
4. **多个通信参与者**：[NCCL 算法](./ai-cluster/02-NCCL集合通信算法与协议.md) → [基准对照](./ai-cluster/09-RDMA与NCCL基准测试方法.md)。单对吞吐正常而多对同时下降，再进入 [AI Fabric 组网与拥塞控制](../ai-fabric/00-AI集群网络从零到精通学习路线.md)。

[集合通信专题](./ai-cluster/00-第一阶段学习路线.md) · [网络命令参考](../commands/00-网络命令参考库学习路线.md)
