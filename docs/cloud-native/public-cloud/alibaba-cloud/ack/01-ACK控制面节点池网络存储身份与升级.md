---
title: "ACK 控制面、节点池、网络、存储、身份与升级"
sidebar_label: "01. 托管集群边界与运维"
sidebar_position: 1
description: "把 ACK 托管边界与 Kubernetes 原理连接起来，解释节点池、Pod 地址、云身份、CSI、入口和升级恢复。"
tags: [阿里云, ACK, Kubernetes, Terway, RRSA]
---

# ACK 控制面、节点池、网络、存储、身份与升级

ACK 是阿里云容器服务 Kubernetes。使用托管控制面不意味着应用、节点、插件、身份和数据都由平台替租户负责。学习 ACK 应在已有 Kubernetes 原理上识别云资源与托管边界，而不是重写另一套 Pod、Service 教程。

从产品手册学习通用能力，先看[从 ACK 手册到自建集群](./02-从ACK手册到自建集群.md)，再回来对照下列托管边界。

## 1. 托管什么仍需按集群类型确认

托管控制面、不同节点形态和附加组件有各自责任边界。创建集群时记录类型、正式 Kubernetes 版本、地域/可用区、网络插件、节点 OS/运行时、组件与支持周期。

控制面健康不代表所有业务有冗余。节点池、工作负载分布、PDB、数据副本、备份和入口容量仍需分别设计。控制面产品的保障不能直接作为业务 SLA。

## 2. 节点池是批量生命周期边界

节点池组织规格、镜像、系统配置、标签/Taint、扩缩容和维护策略。加入已有 ECS 还涉及节点身份、运行时、网络、磁盘与旧工作负载风险，不是把 IP 填进去就完成纳管。

优先以批准的节点池配置生成可替换节点，验证加入、可调度、网络、CSI、设备与实际任务。手工修改单节点后，要确认是否会被后续维护或重建覆盖。

通用新增节点检查见 [集群节点纳管](../../../kubernetes/operations/cluster/05-多环境集群新增节点纳管与验收.md)；云产品的节点条件另按 [ACK 已有 ECS 纳管](https://www.alibabacloud.com/help/en/ack/ack-managed-and-ack-dedicated/user-guide/add-existing-ecs-instances-to-an-ack-cluster)核对。

## 3. Terway、Flannel 与地址预算

ACK 的 Terway 和 Flannel 在 Pod 地址来源、路由与功能上不同。Terway 使用适用 VPC 地址/ENI 能力，Flannel 使用其规划的容器网络方式；具体模式与功能应按集群版本和正式组件说明核对。

vSwitch 地址、ENI 限制、节点密度、可用区、Service/Pod CIDR 与互联网络都会影响扩容。创建后改变网络模型不是一个可随意切换的普通开关，规划时要保留增长与迁移空间。[ACK 网络规划](https://www.alibabacloud.com/help/en/ack/ack-managed-and-ack-dedicated/user-guide/kubernetes-cluster-network-planning)提供了插件与地址条件。

教学算例：某子网已扣除保留和其他资源后还有 200 个可用地址，新增 10 个节点的计划路径每节点需要 1 个节点地址和 20 个同时占用的 Pod 地址，则需 210 个，地址预算已经不足。实际占用受 ENI/多地址与 CNI 模式影响，这里不是所有 ACK 模式的固定公式。

## 4. RAM、RBAC、Worker Role 与 RRSA

RAM 控制云资源操作，Kubernetes RBAC 控制集群 API，节点 Worker Role 支持节点相关云能力，应用则应尽可能使用更细粒度的工作负载身份。

RRSA 将 ServiceAccount 与受信任云角色关联，Pod 用 OIDC Token 换取 STS 身份。需要同时配置 OIDC/角色信任、ServiceAccount 范围、注入或 SDK 支持与刷新，不能仅创建一个 SA 就声称完成云权限隔离。见 [ACK 授权](https://www.alibabacloud.com/help/en/ack/ack-managed-and-ack-dedicated/user-guide/authorization-overview/)与 [RRSA](https://www.alibabacloud.com/help/en/ack/ack-managed-and-ack-dedicated/user-guide/use-rrsa-to-authorize-pods-to-access-different-cloud-services)。

还要限制应用取得节点元数据凭证的路径。配置 RRSA 是身份链的一部分，不是忽略节点与网络安全的理由。

## 5. 云盘、NAS、OSS 与 CSI

云盘、共享文件存储与对象存储具有不同的数据语义。PVC/PV/CSI 管理卷与挂载生命周期，不会把 OSS 挂载自动变成具备数据库所需语义的块设备。

记录 StorageClass、可用区拓扑、访问模式、回收策略、扩容、快照和实际后端。Pod 删除、PVC 删除、云盘释放和业务数据清理不是同一动作。重要状态要有应用级恢复与独立备份，不能只相信调度器会把 Pod 再拉起来。

## 6. HPA、节点扩容和入口衔接

HPA 增加副本，节点扩容增加可调度资源，但地址、配额、库存、镜像拉取和应用预热都可能让容量迟迟不到位。CPU Request 和 Limit 的影响仍遵循 Kubernetes 资源模型，见 [HPA](../../../kubernetes/controllers/09-HPA.md)与 [VPA](../../../kubernetes/controllers/11-VPA推荐更新模式与HPA协作.md)。

Service/Ingress 对应的云入口应由受控配置与控制器协调。手动修改云端后端组可能被重新协调，排查要同时看控制器事件、云资源和 EndpointSlice，而不只看任意一层。

## 7. 升级前先确认依赖

确认目标正式版本与支持路径，检查 API 弃用、Webhook、CNI/CSI、DNS、Ingress、设备插件和应用兼容。再检查节点可替换性、PDB、Pod 拓扑、预热和状态恢复。

控制面升级、节点镜像升级和应用发布是不同事件，不能无准备地一次叠加。回退能力依产品支持和数据/版本状态判断，不承诺任何升级都能直接降级。

## 8. 自检与解答

**问题：托管控制面是否免除了应用备份和节点维护？**

没有。责任取决于集群形态，业务数据、工作负载和相应节点/组件仍需按边界维护。

**问题：HPA 建议扩容，为什么 Pod 仍 Pending？**

可能缺 CPU/内存、GPU、地址、配额或符合调度约束的节点，也可能节点扩容与准备尚未完成。期望副本不是实际就绪容量。

**问题：云 RAM 已授权，为什么 `kubectl` 仍被拒绝？**

云身份与集群内 RBAC 是不同授权层，还需确认访问集群身份映射、凭证和具体资源/动词权限。
