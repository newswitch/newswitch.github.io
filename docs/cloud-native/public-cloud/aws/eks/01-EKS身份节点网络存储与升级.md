---
title: "AWS EKS 身份、节点、网络、存储与升级"
sidebar_label: "01. AWS EKS 身份、节点、网络、存储与升级"
sidebar_position: 1
description: "解释 EKS 托管边界、集群访问、Pod 工作负载身份、VPC CNI 地址、CSI 权限与升级顺序。"
tags: [AWS, 公有云, 平台工程]
---

# AWS EKS 身份、节点、网络、存储与升级

## 1. 托管控制面不等于托管全部责任

EKS 提供受支持的 Kubernetes 控制面，节点、工作负载、网络配置、扩展组件、数据和身份仍需按部署模式分担。Managed Node Group、Fargate 与其他节点形态并不拥有相同能力和限制。

在已理解 Kubernetes 后，再加上云身份、VPC 地址、节点生命周期与云卷。不要重新把 Pod/Service 概念复制为另一套基础教程。[EKS 文档](https://docs.aws.amazon.com/eks/latest/userguide/what-is-eks.html)。

## 2. 三类身份

管理 EKS API 的 IAM 身份、进入 Kubernetes 后的访问授权、Pod 调用 AWS API 的工作负载身份属于不同边界。为 Pod 配置受支持的 Pod Identity 或 IRSA 等机制时，必须同时核对信任关系、ServiceAccount、目标权限与 SDK 凭证链。

不要把节点的高权限身份当成所有 Pod 的默认授权，也不把 IAM Allow 误认成任意 Kubernetes RBAC 都被授予。[访问控制](https://docs.aws.amazon.com/eks/latest/userguide/access-control.html)。

## 3. 节点和地址一起做容量

VPC CNI 的 Pod 地址分配受实例 ENI、IP/前缀配置、Subnet 可用地址和插件版本影响；CPU/GPU 还有余量但地址不够，Pod 仍可能无法启动。扩容节点前检查 Subnet、配额、节点组和镜像容量，不能只增加 HPA 副本。

EBS CSI 的云 API 权限、卷 AZ、访问模式与 Kubernetes PVC/PV 绑定共同决定挂载结果。PVC Bound 只证明绑定状态，不证明节点挂载和应用文件权限正确。

## 4. 只读查询与 kubeconfig

```bash
aws eks list-clusters --region ap-southeast-1 --profile learning-readonly
```

获取/更新 kubeconfig 虽不创建集群，却会写本地配置；不能把它与纯查询混为一谈。若后续需要接入，使用独立配置文件、明确上下文和受限身份，先确认目标再运行 kubectl。

## 5. 升级步骤

核对官方版本支持、API 弃用与插件兼容，保存恢复材料和容量；按受支持顺序升级控制面、节点/镜像和关键插件，排空节点前检查 PDB、存储、GPU 驱动和剩余容量。控制面升级并不自动升级每个工作节点与用户 Deployment。[EKS 升级](https://docs.aws.amazon.com/eks/latest/userguide/update-cluster.html)。

验证不仅是节点 Ready，还包括 DNS、CNI、CSI、身份、入口流量和业务请求；不要把回退节点镜像当成控制面降级方案。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：扩容节点组仍然有 Pod Pending，可能遗漏什么？**

答：Subnet 地址、实例/ENI 配额、节点标签/污点、存储 AZ、GPU 插件及调度约束都可能成为限制。

**问：Pod 能通过 RBAC 读取 ConfigMap，是否就能读取 S3？**

答：不是，Kubernetes RBAC 与 AWS API 授权分别评估，还要配置正确的工作负载身份和 S3/KMS 权限。
