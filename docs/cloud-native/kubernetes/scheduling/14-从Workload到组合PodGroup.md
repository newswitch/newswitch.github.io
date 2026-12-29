---
title: "八张空卡仍不能启动：从 Workload 到组合 PodGroup"
sidebar_label: "14. 从 Workload 到组合 PodGroup"
sidebar_position: 14
description: "用两组四卡的算例解释原生 Workload、PodGroup、CompositePodGroup、分层门槛与运行期故障。"
tags: [Kubernetes, PodGroup, Gang Scheduling, AI Infra]
---

# 八张空卡仍不能启动：从 Workload 到组合 PodGroup

一个任务需要两组 Worker。每组四个 Pod，各用一张加速卡，组内必须落在同一个高速互联域；两组允许在不同域。队列已放行八张卡，为什么还可能连一组都没启动？

## 1. 从模板读到本次执行

先区分 Kubernetes 原生调度 API 与第三方同名对象。下面按 v1.38 的上游接口讲概念，不表示集群默认具备。原生 Workload 和 PodGroup 从 v1.37 起为 Beta，组合组从 v1.38 起为 Beta，这些入口默认关闭。先核实 `scheduling.k8s.io/v1beta1`、GenericWorkload、CompositePodGroup 以及目标调度和工作负载控制器支持，再谈调度结果。

| 看什么 | 表达什么 | 不负责什么 |
|---|---|---|
| Job 或训练控制器 | 需要哪些角色、多少个 Pod、失败后怎么办 | 不代表已有可行位置 |
| Workload | 组策略模板，供支持它的控制器实例化 | 不记录每个进程当前状态 |
| CompositePodGroup | 本次执行的非叶子组，子项仍是组 | 不直接把单个 Pod 当作下一级组 |
| PodGroup | 叶子组，约束同组 Pod | 不代表进程已会合 |
| Pod | 通过 `spec.schedulingGroup.podGroupName` 关联组 | 单个绑定成功不代表整组 Ready |

教学关系图，两个计数的单位不同：

```text
root（CompositePodGroup，gang.minGroupCount = 2 个子组）
├── worker-a（PodGroup，gang.minCount = 4 个 Pod） → A0 A1 A2 A3
└── worker-b（PodGroup，gang.minCount = 4 个 Pod） → B0 B1 B2 B3
```

叶子组通过 `spec.parentCompositePodGroupName` 关联上级。这里的门槛约束本轮可调度的最低数量，不等于副本控制器的目标数，也不是要求所有容器同一毫秒启动。单靠两个数字并不会自动施加高速互联域约束，必须另外表达拓扑并确认调度实现支持。

### 1.1 四张卡、两个 Pod、八个进程，门槛按什么算

先把三个单位分开。假设一台机器空闲四张卡，每个 Pod 要四张 GPU，作业共两个 Pod，每个启动四个进程。下面写的是原生 **Job 的 spec 片段**，集成前提见第 4 节。它只说明调度要求，不是能独立运行的训练程序。

```yaml
spec:
  parallelism: 2
  completions: 2
  completionMode: Indexed
  scheduling:
    schedulingPolicy:
      gang:
        minCount: 2
```

[叶子组的策略](https://kubernetes.io/docs/concepts/workloads/workload-api/policies/)统计 **Pod 数**。两个 Pod 要八张卡，当前只有一份完整位置。设为 `basic` 可先放置一个；设为上面的 `gang`，位置不足时这一轮不会仅凭能放下一个就提交该组。把 `minCount` 改为 1 也不会把训练脚本里的 `--nnodes=2` 改成弹性模式。反过来，把进程总数 8 填成 Pod 数，则只有两个成员的组根本凑不齐。

[Workload](https://kubernetes.io/docs/concepts/workloads/workload-api/) 是策略模板，运行时检查 [PodGroup](https://kubernetes.io/docs/concepts/workloads/podgroup-api/) 自己的策略。Job 控制器创建的 Pod 以组名关联 PodGroup，控制器属主仍是 Job；查 `ownerReferences` 找不到 PodGroup 并不是丢失成员。若排查的是 Kueue 的配额，应查询 `workloads.kueue.x-k8s.io`，不是 `workloads.scheduling.k8s.io`。

## 2. 手算可行域，再看调度结果

假设没有跨组反亲和，域内单卡都能放下一个 Pod，CPU、主存、网卡和配额都足够。每个域做整数除法，先求能容纳多少个完整子组。

| 两域空卡 | 至多能放的完整组 | 推论 |
|---|---:|---|
| 4、4 | 1 + 1 | 两组各占一域，有解 |
| 5、3 | 1 + 0 | 还剩四张散卡，却拼不出第二组 |
| 8、0 | 2 + 0 | 若允许共域则有解；要求两组分散则无解 |

这算的是约束下的上界。实际组调度还要生成候选位置、依次过滤、在已假定占用的基础上检查后续成员，判断组合是否达标，再比较可行布局。混合规格、互相依赖、顺序选择等因素都可能使实际结果比纸面上限差。一个组中的 Pod 要确认使用相同的调度器。

### 2.1 为什么另一机架有四张空卡也补不进来

回到两个各需四卡的 Pod。现有机架 R1 和 R2，给**同一个叶子组**设置了按 `topology.example.com/rack` 同域放置的约束。假设集群支持并已启用 [TopologyAwareWorkloadScheduling](https://kubernetes.io/docs/concepts/workloads/workload-api/topology-aware-scheduling/)，实际 PodGroup 里也能读到该约束。

| 时刻 | R1 空闲 | R2 空闲 | 结果 |
| --- | ---: | ---: | --- |
| 初次放置前 | 8 | 4 | R1 的两个节点各有 4 张卡，可在 R1 成组放置 |
| B 节点故障后 | 0 | 4 | A 仍在 R1，替代 Pod 加入原组时要满足既有拓扑域，R2 不可用 |
| R2 后来又腾出 4 卡 | 0 | 8 | 原组仍受 A 的位置约束；整组重新创建、没有既有成员时才可能在 R2 找到新布局 |

假定每四张卡都在可用的单节点上，且卷、配额与网卡没有额外限制。若八张卡散在四台各空两卡的节点上，连一个四卡 Pod 都放不下。整组重建会牺牲仍可用的进程和未提交进度；等原机架恢复则可能因容量长时间得不到满足而阻塞。选择前先核对恢复点和剩余节点的安全状态。

注意 [Job 集成说明](https://kubernetes.io/docs/concepts/workloads/controllers/job/) 中的版本条件：未启用相应门控时，提交的拓扑字段可能没有出现在派生对象。不能仅凭原始 YAML 就把 Pending 归因于同域约束。

## 3. 看不到组、组不成功、训练无进度

```bash
kubectl api-resources --api-group=scheduling.k8s.io
kubectl -n demo get workloads.scheduling.k8s.io,podgroups.scheduling.k8s.io
kubectl -n demo get compositepodgroups.scheduling.k8s.io root -o yaml
kubectl -n demo get pods -o custom-columns='NAME:.metadata.name,GROUP:.spec.schedulingGroup.podGroupName,SCHED:.spec.schedulerName,NODE:.spec.nodeName'
```

先做发现再按实际资源与名称查询。不要把 Volcano 的 API 组当成原生接口。API 可见但没有运行对象时查作业控制器是否支持、是否启用相应集成；对象齐全但无法放置时按组核对成员、拓扑和调度事件；绑定后查设备交付和容器，再查每个 rank 的会合日志。

**问题：** 根组 `CompositePodGroupInitiallyScheduled=True`，为何训练只看见七个 rank？

**答案：** 该条件记录初次决策，不会随子组后续失败持续重算。可能有一个 Pod 已调度却挂载失败，也可能进程退出或连不到会合地址。按作业代次、Pod UID 和容器重启记录比对。不要直接把最小值从八降到七：应用若仍要求八个进程，七个进程仍会等待。

### 3.1 从替代 Pod 查到整组的历史决定

假设替代 Pod 叫 `worker-b-new`，示例中的命令只读取原生资源：

```bash
kubectl -n demo get pod worker-b-new -o jsonpath='{.spec.schedulingGroup.podGroupName}{"\n"}{.status.conditions}{"\n"}'
kubectl -n demo get podgroups.scheduling.k8s.io worker-b -o yaml
kubectl -n demo get compositepodgroups.scheduling.k8s.io root -o yaml
kubectl -n demo describe pod worker-b-new
```

第二、三条应使用实际组名与父组名，没有父组就跳过第三条。例如读到如下状态（只列教学字段）：

```text
root      CompositePodGroupInitiallyScheduled=True
worker-b  PodGroupInitiallyScheduled=True
B3-new    PodScheduled=False   reason=Unschedulable
```

这三行可以同时成立。[组合组](https://kubernetes.io/docs/concepts/workloads/compositepodgroup-api/) 首次放置成功后，子成员失效不要求重写那次历史决定。根据[组调度条件](https://kubernetes.io/docs/concepts/scheduling-eviction/podgroup-scheduling/)，先核对组的 UID 和条件时间，再查 B3-new 的等待原因：消息指向整组时向上查组门槛与不可行域；指向单个 Pod 时核对它的资源、卷和节点约束。若它已有 `spec.nodeName` 却没加入训练，继续看挂载、设备与会合，而不是降低组门槛。

即使发生[组感知抢占](https://kubernetes.io/docs/concepts/scheduling-eviction/workload-aware-preemption/)，调度器找到候选牺牲者也不等于资源已经释放。旧 Pod 还可能在退出，调度器需要后续调度周期重新检查位置。组的中断策略影响适用的抢占决定，不能让物理断电变成一次有序保存，也不会给新进程恢复优化器。

## 4. 同一份 Job 模板，为什么定时创建时没有组

先确认是否在使用这条路径。以下按 Kubernetes v1.38 的 [Job 与 Workload 集成](https://kubernetes.io/docs/concepts/workloads/controllers/job/)讨论。`WorkloadWithJob` 为默认关闭的 Beta 功能，依赖 `GenericWorkload` 及服务端提供 `scheduling.k8s.io/v1beta1`。API 可见也不证明 Job 控制器、调度器都已启用对应能力。

```bash
kubectl api-resources --api-group=scheduling.k8s.io
kubectl explain job.spec.scheduling --api-version=batch/v1
kubectl get job report -n demo -o json | jq '
  {owner:.metadata.ownerReferences, scheduling:.spec.scheduling,
   group:.spec.template.spec.schedulingGroup, suspended:.spec.suspend}'
```

假设已经启用集成，使用内置控制器，未引用外部 PodGroup，也没有上级控制器指定模板的注解：

| Job 来源 | Job 自己的 `spec.scheduling` | 预期 |
|---|---|---|
| 直接创建，无控制器属主 | 未指定 | 创建 Basic 策略的 Workload 和 PodGroup，不等于强制成组 |
| CronJob 创建 | 未指定 | 有控制器属主，默认不生成这两个调度对象 |
| CronJob 创建 | 通过 `jobTemplate.spec.scheduling` 显式指定 | Job 控制器为每一次执行单独创建，不是 CronJob 共享一组 |

不能把 Job 自己的 `spec.scheduling` 和 Pod 模板的 `spec.schedulingGroup` 叠加来“加强”策略。前者要控制器构造组，后者是让 Pod 指向已有组，归属冲突。

再看挂起：当组归该 Job 所有，控制器保留 Workload，删除当前的组和活跃 Pod。旧组可能因成员还在终止而受终结器保护；迅速恢复时，新组要等旧组删除。核对 uid、删除时间和成员的退出记录，不能看到旧组仍存在就推断挂起失败。切换到 [Kueue](../../../gpu/cluster/scheduling/13-Kueue队列配额与工作负载准入.md) 时，查的是 `kueue.x-k8s.io`，不是本节的对象。

**旧组卡在删除中怎么办？** 按 [PodGroup 生命周期](https://kubernetes.io/docs/concepts/workloads/podgroup-api/lifecycle/)，先列出仍引用旧组的成员，检查 phase、所在节点和删除时间。假设 A 已 Failed、B 还在运行，即使 Job 已经挂起，B 的退出仍可能阻止旧组完成删除。节点失联时还要另行[隔离旧写入者](../../../ai-systems/training/job-lifecycle/03-突发故障恢复重试与唯一执行.md)；清掉终结器不是训练进程已经停止的证据。

[Workload](https://kubernetes.io/docs/concepts/workloads/workload-api/) · [叶子组](https://kubernetes.io/docs/concepts/workloads/podgroup-api/) · [组合组](https://kubernetes.io/docs/concepts/workloads/compositepodgroup-api/) · [组调度算法](https://kubernetes.io/docs/concepts/scheduling-eviction/podgroup-scheduling/) · [原生调度主线](./08-资源调度.md)
