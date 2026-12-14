---
title: "腾讯云 TKE 身份、节点、网络、存储与升级"
sidebar_label: "01. 腾讯云 TKE 身份、节点、网络、存储与升级"
sidebar_position: 1
description: "解释 TKE 托管模式、CAM/RBAC、节点和 Pod 地址容量、存储挂载及控制面节点升级边界。"
tags: [腾讯云, 公有云, 平台工程]
---

# 腾讯云 TKE 身份、节点、网络、存储与升级

## 1. Kubernetes 与云资源双层管理

TKE 集群形态和节点管理模式决定控制面、CVM/节点、网络与扩展的责任边界。CAM 管云资源调用，Kubernetes 授权控制集群对象；工作负载访问 COS 等服务还需适当云身份，不能由 Namespace 自动推导权限。[TKE 文档](https://cloud.tencent.com/document/product/457)、[访问管理](https://intl.cloud.tencent.com/document/product/457/11542)。

## 2. 地址也是调度资源

Pod 网络模式、子网可用地址、ENI/相关资源配额与节点规格共同限制调度。CPU/GPU 余量足够但网络分配失败时，扩业务副本只会增加 Pending。

节点池扩容前检查地域容量、地址、镜像、驱动与污点标签；CNI 初始化成功与业务 DNS/Service 连通也要分别验证。

## 3. 存储与身份

CBS/CFS/COS 具有不同协议和访问语义，CSI 插件把云能力暴露给 Kubernetes，但不抹平 Zone、访问模式、权限和恢复差异。PVC Bound、挂载完成、文件权限和数据库可恢复是不同检查点。

COS 挂载不能默认承担任意数据库随机写、锁与目录原子性。数据保护要回到真正后端，而不是只看 PVC 是否还存在。

## 4. 查询与接入

```bash
tccli tke DescribeClusters --region ap-guangzhou --Limit 20
```

它只请求集群管理信息，不获取无限管理员权限，也不修改 kubectl 当前上下文。接入时单独配置受限 kubeconfig 和目标，避免将生产上下文与学习环境混用。

## 5. 升级的真实前提

按官方受支持路径核对控制面/节点版本偏差、API 弃用、CNI/CSI、驱动和应用兼容，预留地址与容量后安排节点排空。控制面和节点升级是不同阶段，不能只完成一个版本字段变化就宣布整体完成。

官方页面中可能同时存在历史版本示例和近期更新日期，应以目标集群当前可选正式版本与对应兼容矩阵为准，不把旧 1.x 例子当成今天的新建推荐。[升级说明](https://cloud.tencent.com/document/product/457/32192)。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：为什么控制面升级后仍要检查节点和插件？**

答：它们有独立生命周期与兼容限制，控制面升级不自动证明 kubelet、CNI/CSI 和驱动都完成升级。

**问：PVC Bound 是否说明数据库数据可靠？**

答：不是，它只说明卷绑定关系；挂载、写入一致性、后端故障和可恢复备份仍要独立管理。
