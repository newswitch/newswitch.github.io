---
title: "多集群、多网络、East-West Gateway、服务发现与故障域"
sidebar_label: "12. 多集群与多网络"
sidebar_position: 12
description: "比较 Istio 多集群控制面拓扑、服务发现、信任、East-West Gateway 和跨集群故障边界。"
tags: [Istio, Multicluster, Multi-network, East-West Gateway, Failover]
---

# 多集群、多网络、East-West Gateway、服务发现与故障域

多集群不是简单把两个 Kubeconfig 交给 Istio。必须设计控制平面归属、服务发现、网络可达、信任域、故障转移和跨集群流量成本。

## 1. 关键维度

| 维度 | 选择 |
| --- | --- |
| 控制面 | 单主、主—远端、多主 |
| 网络 | 扁平可直达、不同网络经 Gateway |
| 信任 | 共享 Root、Trust Domain Alias 或隔离 |
| 服务 | 同名合并、Cluster-local、显式 Export |
| 流量 | 本地优先、区域/集群 Failover、全局负载 |

## 2. 跨网络路径

以 Sidecar 为例，决定路径的是源代理拿到的可达地址，不是集群数量：

```text
同一可路由网络：源代理 → 远端 Pod 的入站代理 → 应用
不同网络示例：源代理 → 目标网络的东西向网关 → 远端入站代理 → 应用
```

不是每次跨集群请求都必须经过两座网关。前者需要端点可直达；后者需要服务发现知道网络边界、网关地址与目标身份。统一对外的南北向入口解决的是另一个问题。

Gateway 地址、SNI、证书和 Network Label 必须正确。LB Ready 不代表远端 Endpoint 可用。

### 2.1 注册集群可以列出 Pod，为什么代理没收到新规则

管理通道能访问 Kubernetes API，只说明管理端与 API Server 之间的链路可用。按[注册集群接入 ASM 的前提](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-asm-to-manage-applications-in-registered-external-kubernetes-clusters)，还要检查外部数据面与网格控制面之间的网络。迁到自建 Istio 时也要分别验证以下方向：

| 方向 | 对照证据 | 失败时的典型差异 |
| --- | --- | --- |
| 控制面读取远端服务 | 远端 Service、EndpointSlice 与代理中的地址 | 本地后端随变更更新，远端地址长期不变 |
| 工作负载代理连接控制面 | 受管实例的代理同步视图，或对应控制面的 `istioctl proxy-status` | 同一批代理都没有新路由，旧流量可能正常 |
| 业务代理访问目标 | 实际选中的地址、连接错误、网关和目标侧日志 | 新配置已到，但只要选远端就连接失败 |

若代理不在同步列表，先确认查询的是正确的实例和修订版本。不要用管理员终端连通性代替代理所在网络的连通性。

## 3. 服务发现

控制面要获得远端 Service/Endpoint 信息并为数据平面生成网络可达地址。Remote Secret 权限是高敏感控制面凭据；限制读取范围并轮换审计。

同名服务合并会把流量扩到多个集群，发布前确认 Cluster-local 和 Failover Priority，避免无意跨区产生延迟和费用。

### 3.1 统一入口下，怎样证明第二个集群真的承接了流量

[同一 VPC 下的 ASM 多集群入口](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-asm-to-deploy-an-application-in-multiple-clusters-in-the-same-vpc)将多个集群的服务置于统一入口后。换成社区网格，仍要逐项确认服务是否合并、流量能否到达和故障时的容量。用各自的只读上下文比较：

```bash
for ctx in cluster-a cluster-b; do
  kubectl --context "$ctx" -n catalog get svc price -o wide
  kubectl --context "$ctx" -n catalog get endpointslice -l kubernetes.io/service-name=price -o wide
done
```

假设 A 有 6 个就绪端点，B 有 4 个。入口只看到 6 个时，先查发现范围、同名服务合并和网络视图；跨网络可能只展示网关地址，不能要求一定显示 10 个 Pod IP。若代理能选择 B，但 B 侧从无请求日志，按连接、证书和日志采集排除。若 B 确实收到请求，再按集群对比应用成功率。不要从端点数量推断必然是 60:40。

再算一次容量：高峰共 800 次/秒，每个端点在目标延迟下承接 100 次/秒。A 不可用时 B 只能承接 400 次/秒。即使路由切换完全正确，也需要预留、扩容或降级；单次 200 不能证明容灾达标。参见 [Istio 部署模型](https://istio.io/latest/docs/ops/deployment/deployment-models/)。

## 4. 故障边界

- 远端 Kubernetes API 不可用；
- 单集群 Istiod 不可用；
- East-West Gateway/LB 故障；
- 集群间网络分区；
- Root/Trust Domain 不一致；
- DNS/服务发现陈旧；
- 跨集群 Endpoint 健康但依赖不完整。

Failover 前确认目标集群有足够容量和依赖数据。网格只能转移网络请求，不能同步数据库或 Session。

## 5. 验收

用两个集群部署同名服务，验证本地优先和故障转移；分别隔离 API、Istiod、Gateway 和网络，记录现有/新连接、配置更新和恢复。通过证书 Principal 证明跨集群身份正确。

参考：[Istio Multicluster](https://istio.io/latest/docs/setup/install/multicluster/)。
