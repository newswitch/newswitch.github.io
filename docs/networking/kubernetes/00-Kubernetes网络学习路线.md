---
title: "Kubernetes 网络：从 Pod 地址追到一次真实连接"
sidebar_label: "00. Kubernetes 网络学习路线"
sidebar_position: 0
description: "用地址分配、跨节点传输、服务选路、策略与入口五个问题理解 CNI、Service、DNS 和网关。"
tags: [Kubernetes, CNI, Service, DNS]
---

# Kubernetes 网络：从 Pod 地址追到一次真实连接

先画两条线：一条是新 Pod 如何得到地址；另一条是客户端拿到服务名后怎样连到后端。前者涉及运行时与网络插件，后者还要看名称解析、后端选择、策略和路由。一张架构图里的相邻方框不一定都是数据包经过的跳点。

## 1. 跟着一次连接走

| 问题 | 阅读入口 | 读完要分得清 |
| --- | --- | --- |
| 地址从哪里来 | [CNI 接口](./interfaces/03-容器网络接口-CNI.md) → [IPAM](./cni/05-Pod地址分配与IPAM容量.md) | 谁调用插件、谁分配地址、地址池为什么耗尽 |
| 怎样跨节点 | [实现总览](./cni/00-本章导读.md) → [Flannel](./cni/02-Flannel.md) 或 [Calico](./cni/03-Calico.md) | 内外层地址、路由和回程是否对称 |
| 服务名指向谁 | [CoreDNS](./service-routing/09-Pod域名解析与CoreDNS排障.md) → [Service](./service-routing/02-Service.md) → [端点摘流](../../cloud-native/kubernetes/pods-workloads/10-Pod终止与EndpointSlice摘流.md) | 域名解析、候选端点和已建立的连接是三种状态 |
| 在哪里选择后端 | [Cilium](./cni/04-Cilium.md) → [Socket LB](./cni/07-Cilium无kube-proxy与Socket负载均衡.md) | 应用发起连接的地址和首个 SYN 上的目标可能不同 |
| 谁有权访问 | [NetworkPolicy](./security/04-NetworkPolicy.md) → [策略执行点](./security/05-网络策略执行点与跨层丢包定位.md) | 源端出站、目的端入站和底层网络分别允许什么 |
| 怎样对外提供服务 | [Ingress](./service-routing/04-Ingress.md) · [Gateway API](./service-routing/05-Gateway-API.md) · [LoadBalancer](./service-routing/08-LoadBalancer与MetalLB地址通告.md) | 控制器写了哪条配置，真正的连接由谁发起 |

## 2. 带着现象回查

- **Pod IP 正常，ClusterIP 偶发超时**：先看[同源、同后端对照](../../sre/incidents/09-凌晨一点的那通告警-Pod直连正常但ClusterIP偶发超时.md)，再看[组件替换与请求路径](../../projects/ai-cluster-internals/19-组件替换与请求路径辨认.md)。单个后端直连成功不能代表所有端点。
- **仅域名失败**：比较[节点 DNS 缓存与 CoreDNS](./service-routing/11-CoreDNS与节点本地缓存.md)，区分解析超时、空记录与连接超时。
- **只有旧连接失败**：从[长连接、摘流和重试](./service-routing/14-长连接与流式请求的超时摘流和重试.md)看连接是谁维持的。

[服务发现与路由目录](./service-routing/00-本章导读.md) · [回到 Kubernetes 主线](../../cloud-native/kubernetes/01-从一个Pod开始读懂集群.md)
