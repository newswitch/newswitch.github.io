---
title: "从 ACK 手册到自建集群：哪些能力需要重新实现"
sidebar_label: "02. 从 ACK 手册到自建集群"
sidebar_position: 2
description: "按 ACK 操作指南拆分可复用的 Kubernetes 对象、开源控制器和依赖具体基础设施的行为。"
tags: [ACK, Kubernetes, 架构, 迁移]
---

# 从 ACK 手册到自建集群：哪些能力需要重新实现

设想把一个在线推理服务从托管集群迁到自建机房。所有 YAML 都能提交，仍有四个问题：谁提供新机器？外部流量怎么进来？谁有权拿到模型？原来的数据能否读出来？跟着这些问题读[ACK 操作指南](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/)，每次都找出 **API 对象、执行它的控制器、控制器依赖的设施、最终可验证的结果**。

## 1. 按能力找文章

| 手册主题 | 先读通用实现 | 换环境时重新验证 |
|---|---|---|
| 集群、组件、节点池 | [纳管](../../../kubernetes/operations/cluster/05-多环境集群新增节点纳管与验收.md)与[升级](../../../kubernetes/operations/cluster/07-Kubernetes生产集群升级前检查与故障回退.md) | 控制面由谁维护，节点镜像和插件谁升级 |
| 工作负载和弹性伸缩 | [节点池与自动扩缩容](../../../kubernetes/operations/cluster/09-节点池与自动扩缩容.md) | 新增副本时谁能供应真正满足模板的机器 |
| 网络 | [地址分配](../../../../networking/kubernetes/cni/05-Pod地址分配与IPAM容量.md)与[外部入口](../../../../networking/kubernetes/service-routing/08-LoadBalancer与MetalLB地址通告.md) | 地址池、路由、通告、负载均衡和真实后端 |
| 存储 | [CSI 调用链](../../../../storage/ai-workloads/05-Kubernetes-CSI挂载链路与故障排查.md)与[OSS 挂载](../oss/03-ACK-OSS-CSI与ossfs挂载链路.md) | 数据语义、拓扑和挂载端身份 |
| 授权 | [工作负载身份联邦](../../../kubernetes/security/identity/06-工作负载身份联邦与临时凭证.md) | 新签发方的信任与凭证轮换 |
| 备份中心 | [应用跨集群恢复](../../../kubernetes/operations/cluster/10-应用备份与跨集群恢复.md) | 脱离源后端能否还原一致数据 |
| 调度与混部 | [队列](../../../kubernetes/extensions/03-scheduling/15-ElasticQuota与Koordinator和ACK任务队列.md)与[节点回收](../../../kubernetes/extensions/03-scheduling/16-Koordinator混部与资源回收.md) | 谁准入、谁选节点、谁处理运行时干扰 |
| GPU | [显存计量](../../../../gpu/cluster/sharing/12-ACK共享GPU与cGPU显存计量和选卡.md)与[HAMi](../../../kubernetes/ai-native/11-HAMi.md) | 申请单位、隔离边界和设备故障影响 |
| 可观测与诊断 | [指标](../../../../projects/ai-cluster-internals/11-从设备指标到弹性伸缩.md)与[日志](../../../../projects/ai-cluster-internals/15-从容器日志到SLS与ELK.md) | 告警能否定位到同一实例与请求 |
| Knative、批量编排 | [Serving](../../../serverless-edge/serverless/03-Knative-Serving.md)与[Argo Workflows](../../../../automation/argo-workflows/00-ArgoWorkflows从零到精通学习路线.md) | 控制器、队列、重试和幂等条件 |
| 服务网格、沙箱 | [服务身份](../../../kubernetes/security/identity/04-SPIFFE.md)与[容器隔离](../../../../sre/security/06-seccomp-AppArmor容器沙箱与设备访问控制.md) | 信任域、运行时能力和设备访问 |

## 2. 用一次迁移检验理解

假设机器已入群、挂载成功、容器能运行，但外部请求超时，应该先改哪份配置？先从调用方逐层验证外部地址、实际后端与同一请求的引擎日志。若地址根本未分配，先找认领该 Service 的控制器；若引擎已开始处理，转到排队与流式响应。两个故障都可能显示同一个“服务不可用”。

本文对照常用生产能力，并不表示开源组件与托管产品逐项等价。Windows 容器、图形化应用、机密计算和特定厂商的智能诊断内部实现不在这条主线内，购买与计费步骤也不纳入。
