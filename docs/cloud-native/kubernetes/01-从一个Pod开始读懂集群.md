---
title: "从一个 Pod 开始读懂 Kubernetes 集群"
sidebar_label: "01. Kubernetes 入门与分层导航"
sidebar_position: 1
description: "从提交 Deployment 到接流、滚动发布与故障恢复，分层进入网络、存储、调度、扩展和集群运维。"
tags: [Kubernetes, Pod, 学习路线]
---

# 从一个 Pod 开始读懂 Kubernetes 集群

假设你发布了一个副本数为 3 的服务。提交成功后，为什么控制台可能显示 3 个 Pod、2 个 Ready、只有 1 个后端收到请求？先沿下面六步认识每个数字是谁写的，再查它们为什么不一致。

## 1. 第一次读，跟着一次发布走

| 阶段 | 读什么 | 能回答再往下走 |
| --- | --- | --- |
| 1. 接受请求 | [集群架构](./architecture/00-本章导读.md) · [API 与资源](./interfaces/00-本章导读.md) · [身份与准入](./security/00-集群身份与安全路线.md) | API 返回成功时，哪些事情还没发生？ |
| 2. 创建副本 | [Deployment](./controllers/02-Deployment.md) · [ReplicaSet](./controllers/05-ReplicationController与ReplicaSet.md) · [Pod 生命周期](./pods-workloads/06-Pod生命周期.md) | 谁决定补副本，谁负责运行容器？ |
| 3. 选择节点 | [资源与调度](./scheduling/00-本章导读.md) · [Pending 分层](./scheduling/12-调度门控与Pending分层.md) | 有空闲 CPU 为什么还不能绑定？ |
| 4. 准备运行环境 | [kubelet 同步](./pods-workloads/13-kubelet同步循环与节点重启.md) · [网络与服务发现](../../networking/kubernetes/00-Kubernetes网络学习路线.md) · [存储与数据管理](../../storage/kubernetes/00-Kubernetes存储学习路线.md) | 调度完成与获得地址、挂好卷、启动进程有什么区别？ |
| 5. 接收请求 | [探针](./pods-workloads/09-存活与就绪探针.md) · [Service](../../networking/kubernetes/service-routing/02-Service.md) · [拓扑路由](../../networking/kubernetes/service-routing/03-拓扑感知路由.md) | Ready、进入候选集、收到新连接分别由什么决定？ |
| 6. 维护与恢复 | [摘流和终止](./pods-workloads/10-Pod终止与EndpointSlice摘流.md) · [部署与集群运维](./operations/00-部署与集群运维路线.md) | 旧 Pod 不再接收新连接时，已建立的连接在哪里？ |

回到例子：先在同一时间窗比对副本的归属、就绪条件与 EndpointSlice。即使有两个可用后端，客户端若只复用一条已建立的 TCP 连接，也可能只命中一个。用多条独立连接的结果与当前转发策略核对，不能凭一张流量图判定调度失败。

## 2. 已有具体目标，直接进入专题

- **读懂生产故障**：[现场取证](./troubleshooting/00-本章导读.md) → [按故障现象找文章](../../learning/06-按故障现象查找.md)；已知对象和字段可查[命令参考](./commands/00-Kubernetes与容器命令参考库学习路线.md)。
- **给集群增加能力**：[扩展开发与 Operator](./extensions/00-本章导读.md) → [生态与工作负载选型](./ecosystem/00-生态与工作负载选型.md)。
- **部署模型**：[AI 原生](./ai-native/00-本章导读.md) → [设备、调度与共享](../../gpu/cluster/00-Kubernetes-GPU集群学习路线.md) → [独立 GPU 与 NPU 集群](../../projects/ai-cluster-internals/00-统一学习路线.md)。
- **跨集群与托管环境**：[多集群管理](./multi-cluster/00-本章导读.md) · [ACK 与自建集群对照](../public-cloud/alibaba-cloud/ack/02-从ACK手册到自建集群.md)。

需要逐项查阅对象、官方手册和高级特性时，打开 [Kubernetes 完整知识索引](./00-Kubernetes学习路线.md)。
