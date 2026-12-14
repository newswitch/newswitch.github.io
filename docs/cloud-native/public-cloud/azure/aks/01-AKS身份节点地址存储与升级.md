---
title: "Azure AKS 身份、节点、地址、存储与升级"
sidebar_label: "01. Azure AKS 身份、节点、地址、存储与升级"
sidebar_position: 1
description: "解释 AKS 管理身份、Kubelet 与 Pod 工作负载身份，以及 CNI 地址、CSI、升级和扩缩容的故障边界。"
tags: [Azure, 公有云, 平台工程]
---

# Azure AKS 身份、节点、地址、存储与升级

## 1. 控制面、节点与工作负载

AKS 托管控制面，节点池和工作负载仍有镜像、版本、网络、存储及资源责任。不同管理/网络模式的地址与权限设计不同，不能照搬其他云 CNI 参数。[AKS 概念](https://learn.microsoft.com/en-us/azure/aks/intro-kubernetes)。

管理 Azure 资源的集群身份、节点/Kubelet 身份与 Pod Workload Identity 各负责不同路径，权限不应无限叠加到一个通用身份上。

## 2. 工作负载身份

Entra Workload ID 需要正确的联邦关系、ServiceAccount 与应用 SDK 配置，并在目标资源上授予必要权限。Kubernetes Namespace 是身份坐标的一部分，不是云资源权限的自动来源。[AKS 工作负载身份](https://learn.microsoft.com/en-us/azure/aks/workload-identity-overview)。

Pod 能拉镜像，不证明它能访问 Blob；Kubelet 拉取身份与业务进程访问存储可能是两条授权链。

## 3. 查询和 kubeconfig 写入

```bash
az aks list --resource-group rg-learning --output table
az aks show --resource-group rg-learning --name aks-learning --output json
```

以上为查询。get-credentials 会修改本地 kubeconfig，应使用独立文件和明确上下文，不能无提示覆盖用户现有连接。[AKS CLI](https://learn.microsoft.com/en-us/cli/azure/aks?view=azure-cli-latest)。

## 4. 地址与存储容量

节点/Pod 地址范围、Subnet、网络插件模式、配额、节点池和调度约束共同限制 Pod 数量。节点有 CPU 不代表能继续分配地址。CSI 卷还受 AZ、访问模式、权限和节点挂载状态约束。

有状态应用缩容与节点替换要考虑卷重挂、数据库角色和剩余副本，不能仅按 HPA 指标决定是否可驱逐。

## 5. 升级与节点替换

先核对受支持版本与升级顺序、API 弃用、CNI/CSI、驱动和工作负载兼容；为 Surge/替换节点预留配额与地址，设置维护策略并核对 PDB 和排空时间。PDB 不保护所有非自愿故障。

升级后验证 DNS、CNI、CSI、身份、入口与真实业务，控制面版本升级不等于每个业务镜像已升级。[AKS 升级](https://learn.microsoft.com/en-us/azure/aks/upgrade-cluster-conceptual)。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：节点可以拉 ACR 镜像，Pod 为何仍不能读取 Blob？**

答：拉取和业务访问可能使用不同身份，目标服务权限、网络和 SDK 配置也不同。

**问：升级需要多一个临时节点，为何会因地址不够失败？**

答：Surge/替换也消耗 Subnet、Pod 地址和配额，不能只按当前节点数做容量预算。
