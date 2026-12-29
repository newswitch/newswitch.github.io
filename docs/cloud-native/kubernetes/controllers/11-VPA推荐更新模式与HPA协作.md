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

### 5.1 推荐翻倍，为什么三个副本只有一个发生变化

假设 Deployment 有三个副本，每个应用容器请求 1 GiB 内存，推荐值变成 2 GiB。以下只讨论 `Recreate`，且推荐差异已经达到更新器的处理条件。PDB 选中这三个 Pod，`minAvailable: 2`，三份起初都健康。

| 时刻 | 事件 | 观察结果 |
|---|---|---|
| T0 | 更新器选中一个旧 Pod，请求驱逐 | 预算最多允许同时少一份健康副本 |
| T1 | ReplicaSet 补出新 Pod，准入时应用推荐值 | 新 UID 的请求为 2 GiB，旧两份仍为 1 GiB |
| T2 | 每个合格节点的剩余可分配内存按请求计算都只有 1.5 GiB | 新 Pod 仍然 Pending，不能靠跨节点相加满足请求 |
| T3 | 仅两份健康，预算没有余量 | 后续自愿驱逐受阻；先解决替补放置问题 |

```bash
kubectl get vpa api-demo -n learning -o json |
  jq '{mode:.spec.updatePolicy.updateMode,rec:.status.recommendation.containerRecommendations}'
kubectl get pdb -n learning -o custom-columns='NAME:.metadata.name,HEALTHY:.status.currentHealthy,NEEDED:.status.desiredHealthy,ALLOW:.status.disruptionsAllowed'
kubectl get pods -n learning -o json |
  jq '.items[] | {name:.metadata.name,uid:.metadata.uid,phase:.status.phase,req:[.spec.containers[] | {name,requests:.resources.requests}]}'
```

先确认预算的选择器和工作负载确实重叠。若新 Pod 根本未创建，查 ReplicaSet 的 FailedCreate 事件、配额和准入；有对象却未绑定才去看 FailedScheduling。若使用 `InPlaceOrRecreate`，还要先查[原地调整进度](../pods-workloads/12-原地调整资源与生效验证.md)，不要直接假定发生了驱逐。

**问题：** 能不能把 PDB 放宽，让剩下两份跟着更新？

**答案：** 放宽预算不能制造一块连续可调度的单节点余量，反而可能继续丢失服务副本。先检查新规格能否落地、是否需要增加合格节点，再判断预算。参见[中断预算与驱逐](../pods-workloads/08-Pod中断预算.md)及[上游预算配置](https://kubernetes.io/docs/tasks/run-application/configure-pdb/)。

### 5.2 同一个推荐，如何区分新建时注入与原地调整

先记下旧 Pod 的 UID、容器 ID 和资源配置，再沿时间线看变化。若 Deployment 模板仍是 500m，刚创建的副本却已是 2 CPU，优先核对准入时的变更记录。即使与 VPA 推荐相等，也要排除其他准入插件。若是存量 UID 上的请求从 500m 变到 2 CPU，才继续追踪 [kubelet 的分配与容器的实际限制](../pods-workloads/12-原地调整资源与生效验证.md)。两种路径的终点可能一模一样，只读最新的 `spec` 无法复原过程。

PDB 管的是经驱逐接口发起的自愿中断，不会替容器预留额外 CPU，也挡不住节点故障或 kubelet 重启。若同一应用只有部分副本发生变化，还应按节点分组，参见 [ACK 新旧节点的资源账与更新记录](../../public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md)。

## 6. HPA 与 VPA 为什么可能互相影响

CPU 使用量不变时，VPA 把 Request 从 250m 调成 500m，CPU 利用率会从 80% 变成 40%。若 HPA 根据同一个百分比指标决策，就可能缩容；缩容又改变单 Pod 负载，两个反馈环相互作用。

一种清晰分工是 HPA 根据队列、吞吐等业务指标控制副本，VPA 在确认兼容的范围内管理资源；另一种是 VPA 先 `Off` 给建议，由人工或受控发布固定 Request。它们都需要测量，不能把“改用业务指标”当作无条件稳定保证。

还要把节点容量纳入闭环。VPA 提高单 Pod Request 后，Pod 可能 Pending；HPA 扩副本同样可能 Pending。容量总需求近似为副本数乘单副本 Request，再加系统、Sidecar 和碎片预算，而不是只比较某一个 Request 数字。

### 6.1 晚到的节点为什么刚上线就空闲

假设原来有四个副本，每个请求 1 CPU，平均用量 600m，HPA 目标利用率为 60%。负载瞬间翻倍，简化为总需求 4.8 CPU。先忽略限流、采样缺失、伸缩容忍区间与稳定窗口：

1. 若仍按每份 1 CPU 换算，目标约为 `ceil(4.8 / 0.6) = 8`。HPA 更新期望数量，但现有节点若只能再放两份，就有两份 Pending。
2. 节点扩缩容器看见不可调度的 Pod，按节点池模板评估能否放得下，再向供应端申请。副本目标从四变八，不意味着瞬间新增四份吞吐。
3. 若另一轮发布把每份 request 改为 2 CPU，并且所有副本都已按新值运行，同样总需求理论上只需 `ceil(4.8 / 1.2) = 4` 份。总请求仍为八核，单个副本却更难塞进碎片空间。若 VPA 只是给推荐，不能提前用这个数重算现状。

实际系统在不同时间采样。热点消失后，节点仍可能处于供应、启动或缩容冷却期。把 HPA 的 current/desired、实际 Pod request、FailedScheduling 原因、节点池活动和就绪时间排到同一条时间线上。若先看到节点到位、后看到工作负载回落，不能仅凭一张低利用率截图断定扩容算法错误。

### 6.2 总共八核没变，为什么新副本一直 Pending

继续用上面的例子。四台机器扣完其他负载后，每台给这组服务留下 2 核。原来每台两个 1 核副本，恰好放满。假设先替换其中一个，新的 Pod 经准入后请求 2 核，而另外七个旧副本还在运行。

```text
A 剩 1 核，B 剩 0 核，C 剩 0 核，D 剩 0 核
此刻想放一份 2 核的 Pod：无处可放
最终想放四份各 2 核的 Pod：如果顺利转换，每台放一份即可
```

设此时控制器期望仍为 8，PDB 要求 7 份健康。第一份退出后，第二次主动驱逐可能被阻止。即使预算允许再退出一份，若退出的是 B 上的副本，就变成 A、B 各剩 1 核，仍不满足。**终态放得下，不代表每个中间状态都放得下。** 这里推演的是替换式更新，不是原地更新；若 HPA 同时改变期望数，要按实际对象重新计算。

排查时把 VPA 的推荐、Deployment 模板、实际新旧 Pod 请求分开列。新 Pod 根本没创建时查配额与准入；创建后未绑定才看[节点供给](../operations/cluster/09-节点池与自动扩缩容.md)。规划变更时可先准备能装下整份新请求的临时容量，再观察新副本和预算恢复。不能把临时放宽 PDB 当成生成 CPU 的办法。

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
