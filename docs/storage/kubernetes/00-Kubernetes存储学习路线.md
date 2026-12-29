---
title: "Kubernetes 存储：从容器内路径追到真实后端"
sidebar_label: "00. Kubernetes 存储学习路线"
sidebar_position: 0
description: "区分卷声明与真实数据，沿静态绑定、动态制备、拓扑、挂载和恢复查找文章。"
tags: [Kubernetes, CSI, PVC]
---

# Kubernetes 存储：从容器内路径追到真实后端

Pod 里的 `/data` 究竟在哪里？先按 `volumeMounts[].name` 对照 `volumes[]`。如果来源是 PVC，就到同一命名空间找声明，再按绑定的卷名查 PV。若来源是配置投射或临时卷，直接查 PV 可能从第一步就走错了。

## 1. 先读一份声明，再补原理

1. 看 [Volume](./volumes/06-Volume.md) 和 [PV/PVC](./volumes/07-持久化卷.md)，分清容器挂载点、声明、卷对象与后端存储。
2. 对照[两份完整 YAML](./volumes/14-从完整清单追踪静态卷与动态制备.md)，把共享已有目录与每个副本独立申请磁盘画成两条线。
3. 读 [StorageClass](./volumes/08-StorageClass.md)、[CSI 接口](./interfaces/04-容器存储接口-CSI.md) 和[挂载过程](../ai-workloads/05-Kubernetes-CSI挂载链路与故障排查.md)，把创建、附着与节点挂载分开。不是每个后端都需要附着。
4. 换一个节点，问[本地卷](./volumes/09-本地持久化存储.md)的拓扑有什么限制，再看[快照与一致性](./volumes/11-卷快照与一致性恢复.md)能保留哪一刻的数据。

## 2. 根据最后一个成功的阶段查

| 现象 | 下一步 | 为什么 |
| --- | --- | --- |
| 声明一直 Pending | [卷调度与容量](./volumes/10-存储容量调度与卷健康.md) | 先确认是否在等首个消费者，再查制备事件 |
| 已 Bound 仍无法启动 | [CSI 故障排查](../ai-workloads/05-Kubernetes-CSI挂载链路与故障排查.md) | 对象已绑定不代表节点能挂载、进程能访问 |
| 挂载成功，模型读取慢 | [从模型卷到设备内存](../../projects/ai-cluster-internals/08-从模型卷到设备内存.md) | 依次区分后端读取、节点缓存、数据处理与设备传输 |
| 改了配置仍读到旧值 | [ConfigMap 热更新](./volumes/05-ConfigMap热更新.md) · [外部密钥投射](./volumes/12-外部凭据CSI挂载与Secret同步.md) | 区分文件更新、环境变量与进程重新加载 |
| 数据卷有空间，Pod 仍被驱逐 | [临时存储计量](./volumes/13-节点临时存储计量与磁盘空间追查.md) | 容器日志和可写层可能耗尽的是节点文件系统 |

[卷与配置完整目录](./volumes/00-本章导读.md) · [回到 Kubernetes 主线](../../cloud-native/kubernetes/01-从一个Pod开始读懂集群.md)
