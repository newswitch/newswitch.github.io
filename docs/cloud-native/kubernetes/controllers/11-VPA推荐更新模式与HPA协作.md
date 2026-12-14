---
title: "VPA 资源推荐、更新模式与 HPA 协作"
sidebar_label: "11. VPA 与 HPA 协作"
sidebar_position: 11
description: "解释 VPA Recommender、Updater、Admission Controller，比较更新模式、原地调整和 HPA 反馈冲突。"
tags: [Kubernetes, VPA, HPA, 资源管理]
---

# VPA 资源推荐、更新模式与 HPA 协作

HPA 主要改变副本数，VPA（Vertical Pod Autoscaler）主要为每个容器推荐或调整 CPU、内存资源。节点自动扩缩容解决可用节点容量，三者处在不同控制层；部署 VPA 不会自动增加 GPU 卡数或无限提高节点容量。

## 1. VPA 不是内置就能用

VPA 属于单独安装的组件和 CRD，不是创建普通 Deployment 就自动启用的能力。部署前确认 Kubernetes、VPA 正式版本、Metrics Server、证书、Admission Webhook 与权限，并检查 CRD 实际允许的模式。

本篇以 2026-12-10 官方文档为依据，基础示例只使用 `Off`，不触发自动资源变更。新模式依赖具体 VPA、Kubernetes 和运行时能力，不能照着滚动文档认定旧集群也能原地更新。[官方概述](https://kubernetes.io/docs/concepts/workloads/autoscaling/vertical-pod-autoscale/)说明了这些模式与安装边界。

## 2. 三个组件如何配合

```mermaid
flowchart TB
    A[资源使用与历史样本] --> B[Recommender 推荐器]
    B --> C[VPA Status 建议值]
    C --> D[Updater 更新器]
    D --> E[按模式更新或驱逐]
    F[新 Pod 创建请求] --> G[Admission Controller]
    C --> G
    G --> H[带推荐资源的 Pod]
```

Recommender 分析使用与历史信号，生成建议；Updater 根据模式和策略处理现有 Pod；Admission Controller 在适用的 Pod 创建路径中写入资源配置。`Off` 模式只保留建议，不应被理解成所有组件都不工作。

VPA 通常不会把 Deployment 模板中的 YAML 永久改成推荐值。要区分声明式模板、实际 Pod 规格、VPA 建议以及原地更新状态；否则 Git 中 Request 没变时，容易误判 VPA 没有生效。

## 3. 先读推荐，不急于自动更新

下面假设隔离集群已安装匹配版本的 VPA，且 `api-demo` Deployment 已存在：

```yaml
apiVersion: autoscaling.k8s.io/v1
kind: VerticalPodAutoscaler
metadata:
  name: api-demo
  namespace: learning
spec:
  targetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: api-demo
  updatePolicy:
    updateMode: "Off"
  resourcePolicy:
    containerPolicies:
      - containerName: app
        controlledResources: [cpu, memory]
        controlledValues: RequestsOnly
        minAllowed:
          cpu: 100m
          memory: 128Mi
        maxAllowed:
          cpu: "2"
          memory: 2Gi
```

`minAllowed/maxAllowed` 约束的是推荐资源范围，不会增加节点容量；`RequestsOnly` 表示只管理 Requests，不替你保证现有 Limits 足够。容器名必须与目标一致，模板中新加 Sidecar 时也需检查是否被正确管理。

```bash
kubectl -n learning get vpa api-demo -o yaml
kubectl -n learning describe vpa api-demo
kubectl -n learning get pods -l app=api-demo -o wide
```

关注 `.status.recommendation.containerRecommendations` 中的 `target`、上下界和容器名，以及 Conditions 是否提示样本不足。建议尚未生成不一定是故障，可能没有足够历史或指标未接通。

## 4. 推荐值不是简单的实时峰值

VPA 使用资源历史、采样与策略计算建议，不是固定取“当前 CPU × 1.2”。启动阶段、周期任务、工作集增长、OOM 与真实流量分布都会影响解读。短期压测结果不能代替完整业务周期。

`target` 是希望设置的资源水平；上下界表达推荐范围与更新判定所需信息，不是应用永远不会超出的数学保证。对于 JVM、缓存、批处理和模型服务，需要结合堆、堆外、缓存预分配、页缓存与并发，而不能只看一个平均 RSS。

特别是内存不足已经导致容器 OOM 时，采样间隔可能没有记录到最高点。修复需要同时检查 OOM 证据、Limit、节点压力和应用内存模型，不能简单认为 VPA 建议偏小就代表应用没有问题。

## 5. 更新模式有什么区别

| 模式 | 典型行为 | 需要注意 |
| --- | --- | --- |
| Off | 生成建议，不自动应用 | 适合评估，仍依赖正常指标 |
| Initial | 创建新 Pod 时应用 | 现有 Pod 不会因此立即改变 |
| Recreate | 通过驱逐与重建应用建议 | 关注 PDB、可用副本、预热和持久状态 |
| InPlaceOrRecreate | 尝试原地调整，必要时回退驱逐 | 需要版本和功能支持，不保证永不重启 |
| InPlace | 支持该模式的版本仅尝试原地更新 | 不可行时等待重试，不能当作旧版通用能力 |

`Auto` 在 VPA 1.4.0 起被标为弃用，不能继续把它作为没有版本说明的推荐模式。原地 Resize 是 Kubernetes 能力，是否由 VPA 使用还取决于 VPA 实现、Feature Gate、资源类型与节点条件。

因此，“Kubernetes 支持原地调整”和“本集群 VPA 能无中断更新这个应用”是两个不同判断。上线前核对安装版本的 [VPA 文档](https://github.com/kubernetes/autoscaler/tree/master/vertical-pod-autoscaler/docs)及实际 CRD Schema，不向不支持模式的 CRD 提交新枚举值。

## 6. HPA 与 VPA 为什么可能互相影响

CPU 使用量不变时，VPA 把 Request 从 250m 调成 500m，CPU 利用率会从 80% 变成 40%。若 HPA 根据同一个百分比指标决策，就可能缩容；缩容又改变单 Pod 负载，两个反馈环相互作用。

一种清晰分工是 HPA 根据队列、吞吐等业务指标控制副本，VPA 在确认兼容的范围内管理资源；另一种是 VPA 先 `Off` 给建议，由人工或受控发布固定 Request。它们都需要测量，不能把“改用业务指标”当作无条件稳定保证。

还要把节点容量纳入闭环。VPA 提高单 Pod Request 后，Pod 可能 Pending；HPA 扩副本同样可能 Pending。容量总需求近似为副本数乘单副本 Request，再加系统、Sidecar 和碎片预算，而不是只比较某一个 Request 数字。

## 7. 常见现象如何排查

| 现象 | 排查重点 |
| --- | --- |
| 没有推荐 | 指标、目标对象、容器名、样本时间和推荐器状态 |
| 有建议但资源不变 | 更新模式、Webhook、已有 Pod 与模板差异 |
| 更新后 Pending | 单节点可容纳性、配额、LimitRange、调度约束和节点扩容 |
| 更新后服务抖动 | 驱逐、PDB、Readiness、连接排空、预热与副本数 |
| Request 和 Limit 不协调 | `controlledValues`、原始 Limit、准入策略和应用约束 |

## 8. 自检与解答

**问题：`Off` 是否关闭了推荐？**

没有。它关闭自动应用，推荐器仍可写入 Status。适合观察，但前提是指标和目标选择正确。

**问题：VPA 增加 Request，是否立即给容器更多物理内存？**

不能这样理解。Request 影响调度与资源保障语义，Limit 和 cgroup 才涉及限制边界；应用方式还取决于创建、驱逐或原地更新状态。物理容量受节点约束。

**问题：HPA 与 VPA 能否一起使用？**

可以设计协作，但不能不加分析地让二者围绕同一资源百分比各自调节。先明确控制目标、指标分母、更新时间和容量边界，再验证稳定性。
