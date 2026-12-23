---
title: "K8s 学习路线"
sidebar_label: "00. K8s 学习路线"
sidebar_position: 0
description: "按 Part I～III 组织的 Kubernetes 学习路线。"
tags: [Kubernetes, 学习路线]
date: 2026-07-24
categories: 云原生
---

# K8s 学习路线

如果从 [Kubernetes 官方文档](https://kubernetes.io/docs/home/)过来，可以按下面五种目的选入口。这里沿技术问题组织内容，示例独立编写。官方任务中的命令和字段先对照目标集群版本，再判断是否依赖插件、特性门控和权限。

| 要弄懂什么 | 官网入口 | 站内先从哪里读 |
|---|---|---|
| 谁负责把节点变成可用容量 | [Getting started](https://kubernetes.io/docs/setup/) | [集群纳管](./operations/cluster/05-多环境集群新增节点纳管与验收.md)与[托管和自建对照](../public-cloud/alibaba-cloud/ack/02-从ACK手册到自建集群.md) |
| API 写成功后控制器如何得知变化 | [Concepts](https://kubernetes.io/docs/concepts/) | [版本与监听](./architecture/05-API对象版本与ListWatch.md) → [控制器实现](./extensions/development/05-client-go-informer源码分析.md) |
| 跨命名空间访问为何失败 | [Tasks](https://kubernetes.io/docs/tasks/) | [DNS 分层检查](../../networking/kubernetes/service-routing/09-Pod域名解析与CoreDNS排障.md) → [Service](../../networking/kubernetes/service-routing/02-Service.md) |
| 滚动发布时旧请求会不会断 | [Tutorials](https://kubernetes.io/docs/tutorials/) | [端点终止时间线](./pods-workloads/10-Pod终止与EndpointSlice摘流.md) |
| 字段属于哪个版本、谁管理这项配置 | [Reference](https://kubernetes.io/docs/reference/) | [API 发现与 explain](./commands/01-kubectl配置发现与字段解释.md) → [变更与字段冲突](./commands/03-kubectl声明式变更与安全删除.md) |

也可以沿一次失败的扩容来读：没有新 Pod，先看[准入配额](./scheduling/10-LimitRange默认值与ResourceQuota准入.md)；有 Pod 但没有节点，算[故障域](./scheduling/11-拓扑分布约束与故障域.md)和[节点供给](./operations/cluster/09-节点池与自动扩缩容.md)；绑定后拿不到地址，查[IPAM](../../networking/kubernetes/cni/05-Pod地址分配与IPAM容量.md)；跑过又消失，辨别[驱逐与 OOM](./pods-workloads/11-节点压力驱逐与OOM辨别.md)。如果连这些查询都开始排队，回到 [API 并发隔离](./architecture/06-APF请求排队与并发隔离.md)。

本专栏按 **Part I · 基础架构与核心抽象 → Part II · 平台能力与生产实践 → Part III · 扩展机制与新范式** 组织。

与 [Kubernetes GPU 集群专栏](../../gpu/cluster/00-Kubernetes-GPU集群学习路线.md) 可并行：本专栏打 K8s 底座，GPU 专栏侧重算力与推理。

学习原理章节的同时，建议使用 [Kubernetes 与容器命令参考库](./commands/00-Kubernetes与容器命令参考库学习路线.md)完成动手闭环。参考库将 `kubectl` 的 API 发现、查询、变更、Pod 调试、发布维护和权限/指标，与 Helm、Kustomize、kubeadm、etcdctl、crictl、ctr、nerdctl、Docker、Podman 和 runc/OCI 工具链结合起来。原理文章解释系统为什么这样设计，命令文章负责把对象、参数、输出、安全边界和排障证据连起来。

## 1. Part I · 基础架构与核心抽象 {/* #part-i--基础架构与核心抽象 */}

### 1.1 Kubernetes 架构 {/* #kubernetes-架构已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./architecture/00-本章导读.md) | 章节引言与目录 |
| [概述](./architecture/01-概述.md) | 控制面 / 节点 |
| [设计理念](./architecture/02-设计理念.md) | 分层与 API |
| [Etcd 解析](./architecture/03-Etcd解析.md) | 存储与一致性 |
| [资源对象](./architecture/04-资源对象.md) | 对象模型 |
| [API 对象版本与 List-Watch](./architecture/05-API对象版本与ListWatch.md) | 观察进度、重连、冲突和字段归属 |
| [APF 与 API 排队](./architecture/06-APF请求排队与并发隔离.md) | 优先级、并发席位与等待指标 |

### 1.2 开放接口 {/* #开放接口已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./interfaces/00-本章导读.md) | 章节引言与目录 |
| [概述](./interfaces/01-概述.md) | CRI / CNI / CSI 总览 |
| [CRI](../containers/interfaces/02-容器运行时接口-CRI.md) | 容器运行时接口 |
| [CNI](../../networking/kubernetes/interfaces/03-容器网络接口-CNI.md) | 容器网络接口 |
| [CSI](../../storage/kubernetes/interfaces/04-容器存储接口-CSI.md) | 容器存储接口 |

### 1.3 Pod {/* #pod已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./pods-workloads/00-本章导读.md) | 章节引言与目录 |
| [概述](./pods-workloads/01-概述.md) | 什么是 Pod、单/多容器模式、资源共享 |
| [Pod 解析](./pods-workloads/02-Pod解析.md) | 结构、设计理念、与控制器关系 |
| [Init 容器](./pods-workloads/03-Init容器.md) | 顺序初始化、资源与排障 |
| [Pause 容器](./pods-workloads/04-Pause容器.md) | Infra 容器与命名空间共享 |
| [Sidecar 容器](./pods-workloads/05-Sidecar容器.md) | 边车模式与原生 Sidecar |
| [生命周期](./pods-workloads/06-Pod生命周期.md) | Phase、Condition、重启策略 |
| [Pod Hook](./pods-workloads/07-Pod-Hook.md) | postStart / preStop |
| [中断预算](./pods-workloads/08-Pod中断预算.md) | PDB 与自愿中断 |
| [探针](./pods-workloads/09-存活与就绪探针.md) | Liveness / Readiness / Startup |
| [终止与端点摘流](./pods-workloads/10-Pod终止与EndpointSlice摘流.md) | preStop、旧连接与终止时间线 |
| [驱逐与 OOM](./pods-workloads/11-节点压力驱逐与OOM辨别.md) | 用事件和容器状态区分中断来源 |

### 1.4 集群资源管理 {/* #集群资源管理已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./scheduling/00-本章导读.md) | 章节引言与目录 |
| [概述](./scheduling/01-概述.md) | 机制总览 |
| [Node](./scheduling/02-Node.md) | 节点 |
| [Namespace](./scheduling/03-Namespace.md) | 命名空间 |
| [Label](./scheduling/04-Label.md) | 标签 |
| [Annotation](./scheduling/05-Annotation.md) | 注解 |
| [污点和容忍](./scheduling/06-污点和容忍.md) | Taint / Toleration |
| [垃圾收集](./scheduling/07-垃圾收集.md) | GC |
| [资源调度](./scheduling/08-资源调度.md) | 调度 |
| [服务质量等级](./scheduling/09-服务质量等级.md) | QoS |
| [默认请求与配额准入](./scheduling/10-LimitRange默认值与ResourceQuota准入.md) | 副本缺失、默认值与滚动峰值 |
| [拓扑分布与故障域](./scheduling/11-拓扑分布约束与故障域.md) | minDomains、maxSkew 与接替条件 |

### 1.5 控制器 {/* #控制器已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./controllers/00-本章导读.md) | 章节引言与目录 |
| [概述](./controllers/01-概述.md) | 工作负载总览 |
| [Deployment](./controllers/02-Deployment.md) | 无状态 |
| [StatefulSet](./controllers/03-StatefulSet.md) | 有状态 |
| [DaemonSet](./controllers/04-DaemonSet.md) | 每节点一份 |
| [RC / ReplicaSet](./controllers/05-ReplicationController与ReplicaSet.md) | 副本控制器 |
| [Job](./controllers/06-Job.md) | 批处理 |
| [CronJob](./controllers/07-CronJob.md) | 定时任务 |
| [Ingress 控制器](./controllers/08-Ingress控制器.md) | 入口 |
| [HPA](./controllers/09-HPA.md) | 水平扩缩 |
| [准入控制器](./controllers/10-准入控制器.md) | Admission |
| [VPA](./controllers/11-VPA推荐更新模式与HPA协作.md) | 推荐值、更新方式与 HPA 协作 |

### 1.6 服务发现与路由 {/* #服务发现与路由已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](../../networking/kubernetes/service-routing/00-本章导读.md) | 章节引言与目录 |
| [概述](../../networking/kubernetes/service-routing/01-概述.md) | 总览 |
| [Service](../../networking/kubernetes/service-routing/02-Service.md) | Service |
| [拓扑感知路由](../../networking/kubernetes/service-routing/03-拓扑感知路由.md) | Topology Aware Routing |
| [Ingress](../../networking/kubernetes/service-routing/04-Ingress.md) | Ingress |
| [Gateway API](../../networking/kubernetes/service-routing/05-Gateway-API.md) | Gateway API |
| [Gateway API 推理扩展](../../networking/kubernetes/service-routing/06-Gateway-API推理扩展.md) | 推理扩展 |
| [迁移到 Gateway API](../../networking/kubernetes/service-routing/07-迁移到Gateway-API.md) | 从 Ingress 迁移 |
| [LoadBalancer 与 MetalLB](../../networking/kubernetes/service-routing/08-LoadBalancer与MetalLB地址通告.md) | VIP 分配、通告、转发与 Local 策略 |
| [Pod DNS 与 CoreDNS](../../networking/kubernetes/service-routing/09-Pod域名解析与CoreDNS排障.md) | 跨命名空间解析、缓存与网络策略 |

### 1.7 身份与权限认证 {/* #身份与权限认证已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./security/identity/00-本章导读.md) | 章节引言与目录 |
| [概述](./security/identity/01-概述.md) | 总览 |
| [ServiceAccount](./security/identity/02-ServiceAccount.md) | 服务账号 |
| [RBAC](./security/identity/03-RBAC.md) | 基于角色的访问控制 |
| [SPIFFE](./security/identity/04-SPIFFE.md) | 工作负载身份 |
| [SPIRE](./security/identity/05-SPIRE.md) | SPIFFE 运行时 |
| [工作负载身份联邦](./security/identity/06-工作负载身份联邦与临时凭证.md) | OIDC、角色信任、临时凭证与轮换 |

### 1.8 网络 {/* #网络已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](../../networking/kubernetes/cni/00-本章导读.md) | 章节引言与目录 |
| [概述](../../networking/kubernetes/cni/01-概述.md) | 网络模型总览 |
| [Flannel](../../networking/kubernetes/cni/02-Flannel.md) | 子网分配与不同转发后端 |
| [Calico](../../networking/kubernetes/cni/03-Calico.md) | 路由、封装选择与网络策略 |
| [Cilium](../../networking/kubernetes/cni/04-Cilium.md) | eBPF 网络 |
| [Pod 地址与 IPAM](../../networking/kubernetes/cni/05-Pod地址分配与IPAM容量.md) | 地址池、弹性网卡、路由和跨节点通信 |

### 1.9 存储 {/* #存储已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](../../storage/kubernetes/volumes/00-本章导读.md) | 章节引言与目录 |
| [概述](../../storage/kubernetes/volumes/01-概述.md) | 存储系统总览 |
| [配置与密文管理](../../storage/kubernetes/volumes/02-配置与密文管理.md) | ConfigMap / Secret 总述 |
| [ConfigMap](../../storage/kubernetes/volumes/03-ConfigMap.md) | 配置 |
| [Secret](../../storage/kubernetes/volumes/04-Secret.md) | 密文 |
| [ConfigMap 热更新](../../storage/kubernetes/volumes/05-ConfigMap热更新.md) | 热更新 |
| [Volume](../../storage/kubernetes/volumes/06-Volume.md) | 卷 |
| [持久化卷](../../storage/kubernetes/volumes/07-持久化卷.md) | PV / PVC |
| [Storage Class](../../storage/kubernetes/volumes/08-StorageClass.md) | 动态供给 |
| [本地持久化存储](../../storage/kubernetes/volumes/09-本地持久化存储.md) | Local PV |

## 2. Part II · 平台能力与生产实践 {/* #part-ii--平台能力与生产实践 */}

### 2.1 安全 {/* #安全已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./security/cluster/00-本章导读.md) | 章节引言与目录 |
| [概述](./security/cluster/01-概述.md) | 安全总览 |
| [认证与鉴权](./security/cluster/02-认证与鉴权.md) | Authn / Authz |
| [ValidatingWebhook](./security/cluster/03-ValidatingWebhook.md) | 验证 Webhook |
| [NetworkPolicy](../../networking/kubernetes/security/04-NetworkPolicy.md) | 网络策略 |
| [管理集群中的 TLS](./security/cluster/05-管理集群中的TLS.md) | TLS |
| [Kubelet 的认证授权](./security/cluster/06-Kubelet的认证授权.md) | Kubelet |
| [TLS Bootstrap](./security/cluster/07-TLS-Bootstrap.md) | 节点证书引导 |
| [IP 伪装代理](./security/cluster/08-IP伪装代理.md) | IP masquerade |
| [Kubeconfig 用户认证授权](./security/cluster/09-Kubeconfig用户认证授权.md) | kubeconfig |
| [kubeconfig 或 token 认证](./security/cluster/10-kubeconfig和token认证.md) | 认证方式 |
| [用户与身份认证](./security/cluster/11-用户与身份认证.md) | 用户身份 |
| [安全最佳实践](./security/cluster/12-Kubernetes安全最佳实践.md) | 最佳实践 |

### 2.2 访问集群 {/* #访问集群已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./operations/access/00-本章导读.md) | 章节引言与目录 |
| [概述](./operations/access/01-概述.md) | 访问方式总览 |
| [kubectl](./operations/access/02-kubectl命令行工具.md) | 命令行 |
| [集群访问方式详解](./operations/access/03-集群访问方式详解.md) | 方法总览 |
| [kubeconfig 与跨集群](./operations/access/04-kubeconfig与跨集群访问.md) | 多集群 |
| [端口转发](./operations/access/05-端口转发访问.md) | port-forward |
| [通过 Service 访问](./operations/access/06-通过Service访问.md) | Service |
| [从外部访问 Pod](./operations/access/07-从外部访问Pod.md) | 外部访问 |
| [k9s](./operations/access/08-k9s.md) | 终端 UI |
| [Devtron](./operations/access/09-Devtron.md) | 应用平台 |
| [Dashboard](./operations/access/10-Kubernetes-Dashboard.md) | Web UI |

### 2.3 扩展 Kubernetes {/* #扩展-kubernetes已完成 */}

可与 [k8s-gpu 专栏](../../gpu/cluster/00-Kubernetes-GPU集群学习路线.md) 对照阅读 DRA / GPU 调度篇。

| 篇 | 说明 |
| --- | --- |
| [本章导读](./extensions/00-本章导读.md) | 章节引言与目录 |
| [概述](./extensions/01-api-operators/01-概述.md) | 扩展总览 |
| [API 扩展机制](./extensions/01-api-operators/02-API扩展机制.md) | API Extension |
| [APIService](./extensions/01-api-operators/03-APIService.md) | API 聚合层 |
| [CRD](./extensions/01-api-operators/04-CRD.md) | 自定义资源定义 |
| [控制器与 Operator](./extensions/01-api-operators/05-控制器与Operator模式.md) | Controller / Operator |
| [Kubebuilder](./extensions/01-api-operators/06-Kubebuilder.md) | 开发脚手架 |
| [Operator SDK](./extensions/01-api-operators/07-Operator-SDK.md) | Operator 工具链 |
| [Admission Webhook](./extensions/01-api-operators/08-Admission-Webhook扩展.md) | 准入扩展总览 |
| [Validating Webhook](./extensions/02-admission/09-Validating-Webhook扩展.md) | 验证 |
| [Mutating Webhook](./extensions/02-admission/10-Mutating-Webhook扩展.md) | 变更 |
| [调度架构扩展](./extensions/03-scheduling/11-调度架构扩展.md) | 调度扩展 |
| [Scheduler Framework](./extensions/03-scheduling/12-Scheduler-Framework插件.md) | 调度插件 |
| [DRA](./extensions/03-scheduling/13-动态资源分配-DRA.md) | 动态资源分配 |
| [GPU 与 AI 调度](./extensions/03-scheduling/14-GPU与AI调度.md) | GPU / AI |
| [队列与配额](./extensions/03-scheduling/15-ElasticQuota与Koordinator和ACK任务队列.md) | ElasticQuota 与任务准入 |
| [Koordinator 混部](./extensions/03-scheduling/16-Koordinator混部与资源回收.md) | 批资源、干扰、CPU 抑制和驱逐 |

### 2.4 多集群管理 {/* #多集群管理已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](./multi-cluster/00-本章导读.md) | 章节引言与目录 |
| [概述](./multi-cluster/01-概述.md) | 多集群管理总览 |
| [多集群架构与 API 演进](./multi-cluster/02-多集群架构与API演进.md) | Federation / MCS / Gateway |
| [Karmada](./multi-cluster/03-Karmada.md) | 多集群编排 |
| [k0rdent](./multi-cluster/04-k0rdent.md) | 多集群控制平面 |

### 2.5 命令与调试 {/* #命令与调试已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](./troubleshooting/00-本章导读.md) | 章节引言与目录 |
| [使用 kubectl](./troubleshooting/01-使用kubectl.md) | 命令行基础 |
| [kubectl 速查表](./troubleshooting/02-kubectl速查表.md) | 常用命令速查 |
| [调试 Kubernetes](./troubleshooting/03-调试Kubernetes.md) | 排障流程 |

### 2.6 集群运维 {/* #集群运维已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](./operations/cluster/00-本章导读.md) | 章节引言与目录 |
| [概述](./operations/cluster/01-概述.md) | 集群运维总览 |
| [调度与资源管理](./operations/cluster/02-调度与资源管理.md) | 调度与资源 |
| [集群生命周期管理](./operations/cluster/03-集群生命周期管理.md) | kubeadm 创建 / 升级 / 维护 |
| [版本发布管理](./operations/cluster/04-版本发布管理.md) | 版本与发布 |
| [新增节点](./operations/cluster/05-多环境集群新增节点纳管与验收.md) | 接入条件与验收 |
| [kubeadm 高可用部署](./operations/cluster/06-kubeadm高可用集群部署实战.md) | 节点与控制面组件 |
| [升级前检查与回退](./operations/cluster/07-Kubernetes生产集群升级前检查与故障回退.md) | API 与插件兼容性 |
| [分层排障](./operations/cluster/08-Kubernetes常见故障分层定位与只读取证.md) | 只读证据与下一步判断 |
| [节点池与自动扩缩容](./operations/cluster/09-节点池与自动扩缩容.md) | 从 KEDA、HPA 到节点组供给 |
| [应用备份与跨集群恢复](./operations/cluster/10-应用备份与跨集群恢复.md) | 资源对象、快照、Velero 数据搬运 |

### 2.7 部署应用 {/* #部署应用已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](./operations/application-delivery/00-本章导读.md) | 章节引言与目录 |
| [Terraform](./operations/application-delivery/01-Terraform.md) | IaC 管理集群与应用 |
| [Helm](./operations/application-delivery/02-Helm.md) | 包管理 |
| [应用开发部署流程](./operations/application-delivery/03-应用开发部署流程.md) | 开发与部署流程 |
| [迁移传统应用](./operations/application-delivery/04-迁移传统应用.md) | 以 Hadoop YARN 为例 |
| [部署有状态应用](./operations/application-delivery/05-部署有状态应用.md) | StatefulSet |
| [CI/CD](./operations/application-delivery/06-CI-CD.md) | 持续集成与交付 |
| [Kustomize](./operations/application-delivery/07-Kustomize.md) | 配置管理 |
| [ArgoCD](./operations/application-delivery/08-ArgoCD.md) | GitOps |
| [Argo Rollout](./operations/application-delivery/09-Argo-Rollout.md) | 渐进式交付 |
| [Volcano](./operations/application-delivery/10-Volcano.md) | 批处理调度 |

### 2.8 可观测性 {/* #可观测性已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](../../sre/observability/kubernetes/00-本章导读.md) | 章节引言与目录 |
| [概览](../../sre/observability/kubernetes/01-概览.md) | 可观测性总览 |
| [监控系统](../../sre/observability/kubernetes/02-监控系统.md) | Metrics / Prometheus |
| [Kiali](../../sre/observability/kubernetes/03-Kiali.md) | 服务网格观测 |
| [日志管理](../../sre/observability/kubernetes/04-日志管理.md) | Logging |
| [链路追踪](../../sre/observability/kubernetes/05-链路追踪.md) | Tracing |
| [可视化仪表板](../../sre/observability/kubernetes/06-可视化仪表板.md) | Dashboards |
| [告警系统](../../sre/observability/kubernetes/07-告警系统.md) | Alerting |
| [OpenTelemetry](../../sre/observability/kubernetes/08-OpenTelemetry.md) | 可观测性标准 |

### 2.9 开发指南 {/* #开发指南已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](./extensions/development/00-本章导读.md) | 章节引言与目录 |
| [概述](./extensions/development/01-概述.md) | 开发总览 |
| [SIG 与工作组](./extensions/development/02-SIG与工作组.md) | 社区组织 |
| [配置开发环境](./extensions/development/03-配置开发环境.md) | 本地开发环境 |
| [client-go 示例](./extensions/development/04-client-go示例.md) | 客户端库示例 |
| [client-go informer 源码分析](./extensions/development/05-client-go-informer源码分析.md) | Informer 源码 |
| [测试指南](./extensions/development/06-测试指南.md) | 测试 |
| [Operator](./extensions/development/07-Operator.md) | Operator 开发 |
| [高级开发指南](./extensions/development/08-高级开发指南.md) | 进阶 |
| [社区贡献](./extensions/development/09-社区贡献.md) | 参与贡献 |
| [Minikube](./extensions/development/10-Minikube.md) | 本地集群 |

### 2.10 服务网格 {/* #服务网格已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](../service-mesh/00-本章导读.md) | 章节引言与目录 |
| [什么是服务网格](../service-mesh/01-什么是服务网格.md) | Service Mesh 概念 |
| [什么是 Istio](../service-mesh/02-什么是Istio.md) | Istio 简介 |
| [你是否需要 Istio](../service-mesh/03-你是否需要Istio.md) | 选型考量 |
| [什么是 Envoy](../service-mesh/04-什么是Envoy.md) | Envoy 代理 |
| [服务网格部署模式](../service-mesh/05-服务网格部署模式.md) | 部署模式 |
| [Envoy 构建模块](../service-mesh/06-Envoy构建模块.md) | Envoy 组件 |
| [HTTP 连接管理器](../service-mesh/07-HTTP连接管理器.md) | HCM |

## 3. Part III · 扩展机制与新范式 {/* #part-iii--扩展机制与新范式 */}

与 GPU / AI 相关内容可与 [k8s-gpu 专栏](../../gpu/cluster/00-Kubernetes-GPU集群学习路线.md) 对照阅读。

### 3.1 Serverless {/* #serverless已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](../serverless-edge/serverless/00-本章导读.md) | 章节引言与目录 |
| [概述](../serverless-edge/serverless/01-概述.md) | Serverless 总览 |
| [Knative](../serverless-edge/serverless/02-Knative.md) | Knative 简介 |
| [Knative Serving](../serverless-edge/serverless/03-Knative-Serving.md) | Serving |
| [Knative Eventing](../serverless-edge/serverless/04-Knative-Eventing.md) | Eventing |
| [Kubernetes 原生模式](../serverless-edge/serverless/05-Kubernetes原生Serverless模式.md) | 原生模式 |
| [OpenFaaS](../serverless-edge/serverless/06-OpenFaaS.md) | OpenFaaS |

### 3.2 边缘计算 {/* #边缘计算已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](../serverless-edge/edge/00-本章导读.md) | 章节引言与目录 |
| [概述](../serverless-edge/edge/01-概述.md) | 边缘计算总览 |
| [KubeEdge](../serverless-edge/edge/02-KubeEdge.md) | 云原生边缘框架 |
| [K3s](../serverless-edge/edge/03-K3s.md) | 轻量发行版 |
| [OpenYurt](../serverless-edge/edge/04-OpenYurt.md) | 零侵入边缘平台 |
| [SuperEdge](../serverless-edge/edge/05-SuperEdge.md) | 单集群多区域 |

### 3.3 云原生 {/* #云原生已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](../fundamentals/00-本章导读.md) | 章节引言与目录 |
| [什么是云原生](../fundamentals/01-什么是云原生.md) | 概念 |
| [设计哲学](../fundamentals/02-云原生的设计哲学.md) | 设计理念 |
| [次世代应用](../fundamentals/03-Kubernetes次世代云原生应用.md) | Post-K8s |
| [应用定义](../fundamentals/04-云原生应用的定义.md) | 应用定义 |
| [快速入门](../fundamentals/05-云原生快速入门.md) | 入门 |
| [CNCF](../fundamentals/06-CNCF.md) | 基金会 |
| [社区](../fundamentals/07-云原生社区.md) | 中国社区 |
| [角色与分工](../fundamentals/08-角色与分工.md) | 角色 |
| [规范模型](../fundamentals/09-云原生应用规范模型.md) | 规范 |

### 3.4 AI 原生 {/* #ai-原生已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](./ai-native/00-本章导读.md) | 章节引言与目录 |
| [概述](./ai-native/01-概述.md) | AI 原生总览 |
| [从云原生到 AI 原生](./ai-native/02-从云原生到AI原生.md) | 演进 |
| [AI 基础设施](./ai-native/03-Kubernetes-AI基础设施架构.md) | 基础设施 |
| [AI Gateway](./ai-native/04-AI-Gateway.md) | 网关 |
| [大模型部署](./ai-native/05-大模型部署与调优.md) | 部署调优 |
| [vLLM](./ai-native/06-vLLM实践.md) | vLLM |
| [工作负载调度](./ai-native/07-AI工作负载调度.md) | 调度 |
| [推理优化](./ai-native/08-模型推理优化.md) | 推理优化 |
| [可观测性](./ai-native/09-AI应用可观测性.md) | 观测 |
| [安全与最佳实践](./ai-native/10-安全与最佳实践.md) | 安全 |
| [HAMi](./ai-native/11-HAMi.md) | 算力虚拟化 |
| [设备插件](./ai-native/12-设备插件.md) | Device Plugin |
| [AI 工作组](./ai-native/13-AI相关工作组.md) | 社区 WG |

## 4. 参考资料 {/* #参考 */}

- [Kubernetes 官方文档](https://kubernetes.io/zh-cn/docs/home/)
