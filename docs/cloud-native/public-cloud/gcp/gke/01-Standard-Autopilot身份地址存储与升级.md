---
title: "GCP GKE Standard、Autopilot、身份、地址、存储与升级"
sidebar_label: "01. GCP GKE Standard、Autopilot、身份、地址、存储与升级"
sidebar_position: 1
description: "区分 GKE 管理模式、工作负载身份、Pod 地址和 CSI，解释升级、扩缩容与数据责任边界。"
tags: [GCP, 公有云, 平台工程]
---

# GCP GKE Standard、Autopilot、身份、地址、存储与升级

## 1. Standard 与 Autopilot

Standard 给予更多节点管理能力，Autopilot 托管更多节点与资源管理职责，同时有相应工作负载、权限和计费约束。不能把 Standard 的宿主机脚本原样放到 Autopilot，再以权限失败认定集群故障。[GKE 模式](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/autopilot-overview)。

选择前确定 GPU、特权、存储、网络和节点定制需求；受支持能力会随版本变化，不根据旧博客一概判断“某模式永远不支持某设备”。

## 2. 三层访问

Google Cloud IAM 决定云资源访问，Kubernetes 授权控制 API 资源，Workload Identity Federation for GKE 把工作负载与云侧权限联系起来。它不代表 Pod 自动成为项目管理员。

ServiceAccount、Namespace、项目/身份池、资源策略和 SDK 凭证链要对齐；节点身份不应成为所有工作负载的过宽通用身份。[GKE 工作负载身份](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/workload-identity)。

## 3. 地址、节点与存储

Pod/Service 地址范围、节点池、区域和 IP 分配会限制容量。CPU 有余量但 Pod IP 不足仍会失败；Autoscaler 也不能突破项目配额、Subnet 或调度限制。

CSI 持久盘还受位置、访问模式、拓扑与云身份影响。PVC Bound、节点 Ready 与数据库恢复成功是三种状态，应分别验证。

## 4. 查询和配置写入区分

```bash
gcloud container clusters list --project=learning-project
```

这是查询集群列表。获取集群凭据的命令会修改本地 kubeconfig，后续使用必须隔离配置与上下文；不能把用户日常集群上下文覆盖后再靠记忆判断目标。

## 5. 升级与扩缩容

先核对 Release Channel、版本支持、API 弃用、插件与驱动，预留节点和地址容量，再考虑维护策略、节点替换、PDB、驱逐与数据状态。PDB 约束部分自愿中断，不是所有故障的保险。

扩容后还需要镜像/模型加载和应用就绪，缩容则要考虑连接排空、训练任务与本地缓存。不能只按当前 CPU 比例计算节点数。[GKE 升级](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/cluster-upgrades)。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：为何不能把宿主机初始化脚本直接用于所有 GKE 模式？**

答：不同模式的节点控制、权限、镜像与管理边界不同，必须按受支持扩展方式实施。

**问：节点池扩容失败，是否只有配额一种原因？**

答：不是，区域容量、地址、组织策略、镜像、调度与服务依赖都可能限制，应按具体错误取证。
