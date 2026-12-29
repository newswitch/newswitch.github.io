---
title: "ElasticQuota、Koordinator 和 ACK 任务队列：资源够了为何还在等"
sidebar_label: "15. ElasticQuota 与队列"
sidebar_position: 15
description: "沿配额对象、任务准入和节点调度区分 Koordinator 与 ACK 任务队列的实现和限制。"
tags: [Kubernetes, Koordinator, ACK, ElasticQuota, 调度]
---

# ElasticQuota、Koordinator 和 ACK 任务队列：资源够了为何还在等

团队的 GPU 配额上限是 12，已用 7。新任务只要 4 张卡，为什么连 Pod 都没有？另一份任务已经有 Pod，同样申请 4 张卡却提示 `FailedScheduling`。两个任务可能等在不同地方。

## 1. 谁在批准哪一种请求

| 机制 | 决策对象 | 能看到的典型结果 |
|---|---|---|
| Kubernetes ResourceQuota | 需要通过命名空间准入的对象 | 控制器创建 Pod 被拒绝，父对象常有 FailedCreate |
| 任务队列 | 受其管理的一整个任务 | 作业尚未解除挂起，或队列单元仍未获准 |
| 调度器配额插件 | 绑定到某配额组的工作负载 | 节点有余量，组内预算仍可能不足 |
| 节点过滤与设备插件 | 一份 Pod 的实际放置和设备交付 | 没有候选节点，或绑定后无法分配设备 |

先用 `kubectl api-resources` 确认 API 组、作用域和资源名。同名 Queue 可以来自不同项目。安装 CRD 仅表示 API 能接受这种对象；要再找谁在运行、谁更新了状态、这份任务是否属于它。

## 2. 两种常见实现，不能拼成一条必经链路

**Koordinator 层级弹性配额。** 从根到叶的每一层都有可能约束下一层。`min` 描述保障，`max` 描述上限。运行时可用份额还与父级能力、同级需求和借用规则有关。调度器需要结合已用量与运行时份额做决定。保障数不是一组永远空闲的物理卡。收回借用还受回收策略、可抢占性和工作负载退出时间影响。

**ACK 的 ack-kube-queue。** 在启用了文档所述 ElasticQuotaTree 集成的配置中，叶子配额可以关联 Queue，支持的作业以 QueueUnit 参与资源申请。以受管的挂起 RayJob 为例：

```text
提交作业 → 队列组件关联 QueueUnit → 判断预算和出队顺序
        → 允许后解除挂起 → 作业控制器创建 Pod → 调度器选节点
```

普通 Deployment 未必参加这个流程。ACK 的 ElasticQuota 分组插件与社区实现也不能仅凭标签互换。只看到 `koordinator-root-quota` 字样，不足以画出一棵已经生效的树。应核对实际父子关系、绑定方式、控制器版本和任务状态。

在支持 `kube-queue/queue-policy` 的 ACK 配置中，`Block` 可以让排在前面的高优先级任务阻止低优先级任务借用它正在等待的配额。代价是短任务可能在有局部空闲时仍然等待。它不意味着所有新任务都停了，更不是 Pod 被抢占的证据。

## 3. 用三个上界算一次

假设资源都按同一种整卡计算，不考虑其他约束。叶子组上限 12，已计入 7；父级上限 20，同级加本组已计入 17。当前没有可回收份额。下面是教学账本，不是某个调度器的完整源码公式。

1. 只看叶子：`12 - 7 = 5`，申请 4 看起来可行。
2. 加上父级：`20 - 17 = 3`，若严格执行父级上限，申请被挡住。再检查运行时份额是否更小。
3. 即使后来释放两份父级预算，节点可用卡分别为 3、2、1，单个四卡 Pod 仍然无法放置。两份双卡 Pod 则在整卡数量上可行，但这是另一种作业形态，不能替模型随意改并行方式。

另一个常见陷阱是把所有叶子 `max` 相加，再把它当成物理总量。上限可以描述错峰使用，不能同时兑现。按 CPU 计算还有可用额度，也不意味着 GPU、内存和主机端口都满足。

### 3.1 份额归还、节点打分与实际释放有时间差

训练队列从另一组借了四张卡，保障组来了一个四卡任务。假设系统支持回收且该任务属于可管理的作业类型。把“应该归还”拆成一段可以观察的过程：

```text
12:00  保障组提出请求，队列重新计算可用份额
12:01  借用作业开始保存检查点，旧容器还在运行
12:03  旧 Pod 退出，分配记录和节点设备状态逐步更新
12:04  目标 Pod 进入节点过滤，候选集仍可能为空
```

如果四张卡释放在两台不同主机上，单 Pod 仍然放不下。即使恰好空在一台主机，卷拓扑、标签或端口也可能把它过滤掉。只有存在可行候选，打分权重才有机会决定选哪一台。调整打分无法让作业提前出队，也不能把正在保存进度的卡变成空闲卡。

再区分[混部与资源回收](./16-Koordinator混部与资源回收.md)：节点因在线延迟变差而限制低优先级 CPU 消耗，并不意味着 GPU 作业被释放或队列信用更新。对照队列状态、Pod 生命周期、设备分配记录和节点干扰信号；禁止把不同组件的四个时间点都称作“调度耗时”。

## 4. 从“没启动”缩小范围

```bash
kubectl api-resources -o wide | grep -Ei 'quota|queue|podgroup|reservation'
kubectl -n demo get resourcequota
kubectl -n demo get deploy,rs,pods
kubectl -n demo get events --sort-by=.metadata.creationTimestamp | tail -n 25
```

先确认作业类型、目标命名空间和实际版本。使用第一条结果中的全限定资源名查对应对象；集群级资源不要用命名空间数量替代。读取失败、没有该 API、列表为空、状态没有写入、状态明确为零是五种结果。

| 摘要（演示） | 接下来核对 |
|---|---|
| 作业挂起，QueueUnit 等待 | 作业关联、等待原因、资源向量、前序作业和父级配额 |
| ReplicaSet 报 exceeded quota | 哪个 ResourceQuota、哪种资源、这次创建新增多少 |
| Pod 未绑定，报端口冲突 | 看实际 Pod 的 hostPort，不要先提高配额 |
| Pod 已绑定，报设备分配失败 | 查目标机设备插件和 kubelet，不要重复提交作业 |

**问题：** 配额对象有 `min/max`，没有 `used`，能用它减出剩余量吗？
**答案：** 不能。先确认该实现把计量放在状态、注解、指标还是调度器内部。把同一时窗内关联的任务和已预留资源列出来；只有请求汇总时，明确称为估算。事后静态快照也无法重建那一刻的所有占用。

### 4.1 有额度，为什么任务还处于挂起状态

假设 `demo` 命名空间已归属叶子配额，且任务由 ACK 队列接管。先查实际作业，再查队列单元，不能用同名来猜关联：

```bash
uid=$(kubectl get job report -n demo -o jsonpath='{.metadata.uid}')
kubectl get queueunits.scheduling.x-k8s.io -n demo -o json | jq --arg uid "$uid" '
  .items[] | select(any(.metadata.ownerReferences[]?; .uid==$uid)) |
  {target:.spec.consumerRef, queue:.spec.queue, request:.spec.request,
   replicas:[.spec.podSet[]?.count], status:.status}'
kubectl get job report -n demo -o jsonpath='{.spec.suspend}{"\n"}'
```

以文档中的 QueueUnit 生命周期为例，实际状态字段和事件以安装的 CRD 与组件版本为准：

| 观察到的组合 | 应继续查什么 |
|---|---|
| Enqueued，挂起 | `consumerRef` 指向谁、队列对应哪片叶子、申请总量、父级限制和前序作业 |
| Reserved，挂起 | 启用了 AdmissionCheck 时，核对哪个外部检查还未通过；没有启用时可能根本不经过这一步 |
| Dequeued，仍挂起 | 出队和解除挂起是分开的更新。持续不变时，查 Job Extensions 的协调日志、写入权限和冲突 |
| 已解除挂起，无 Pod | 检查 Job 控制器和准入拒绝事件；若已绑定则查目标节点 |

没有 QueueUnit 结果时，先排除权限、命名空间和关联方式差异，再确认任务类型是否受管。不要手工改 `suspend` 绕开队列。迁往社区集群可对照 [Kueue 的预留与准入](../../../../gpu/cluster/scheduling/13-Kueue队列配额与工作负载准入.md)，状态名和插件都不能直接复制。

### 4.2 为什么换了策略，小任务也不走了

同一叶子队列，排在最前的训练申请 8 张卡，当前可用 6 张。后面有个低优先级的 2 卡评测。假设其它资源满足、没有其他队列干扰：

- `Priority`：按优先级等规则排序。大任务暂不满足时，可能继续尝试后面的评测。利用率提高，但连续小任务也可能让大任务长时间凑不齐卡。
- `Block`：队首任务硬阻塞所属配额时，低优先级任务不能借用它正在等待的份额。眼前的 6 张卡可能闲置，并非设备掉卡。
- `Intelligent`：假设阈值为 4，队首优先级为 5 时按阻塞处理，为 3 时按允许继续尝试的方式处理。查目标配额节点的 `attributes` 中 `kube-queue/queue-policy` 和 `kube-queue/priority-threshold`，不要假定改了父节点就同步改变所有子队列。

排序只决定先试谁。另一个 [Capacity Scheduling](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-capacity-scheduling/) 场景中，若组的 Min=4、Max=8、已用 6，其他组有 5 张闲卡，即使允许借用也最多再用 2 张。不能把 Min 加到 Max 上，实际还受共享池和回收条件限制。

### 4.3 四个 Pod 要在同一区，为什么有五张卡仍然失败

四个单卡 worker 要一起进同一个拓扑域。A 区可放 3 个，B 区可放 2 个；总量足够，任一区都不够。B 区再释放 2 张卡后，如果第一个 Pod 已经绑定在 A，简单的“后续 Pod 跟随第一个”仍可能卡住。支持跨域重试的组调度可重新对候选域求解，前提是插件启用、分组正确且没有卷把任务固定在 A。

```bash
kubectl get nodes -L topology.kubernetes.io/zone
kubectl get pods -n demo -o custom-columns='NAME:.metadata.name,SCHED:.spec.schedulerName,NODE:.spec.nodeName'
kubectl get pod worker-0 -n demo -o json | jq '.metadata | {labels,annotations}'
```

核对最终 Pod 的元数据，而非只看 Job 的 `metadata`。ACK 手册里一种集成读 `pod-group.scheduling.sigs.k8s.io/name` 和同前缀的 `min-available` **标签**；另一种读 `gang.scheduling.koordinator.sh/name` 和同前缀的 `min-available` **注解**。前缀中的 `sigs` 也不能用来推断 PodGroup 的 API 版本。按集群和调度器版本选一种，另查组的拓扑约束及节点标签。组放置成功后，镜像、挂载和应用会合仍然可能失败。

[ACK 成组调度](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/work-with-gang-scheduling) · [拓扑域重试](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/topology-aware-scheduling) · [原生调度组](../../scheduling/14-从Workload到组合PodGroup.md)

### 4.4 两机十六卡，等待时间到底花在哪里

例子：两台机器各需 8 张整卡。目标是每步耗时，不是把卡占满。下表为简化的首次启动记录，各时间点来自不同组件，要先对齐时钟与任务 UID。

| 时刻 | 证据 | 从这一步不能推出什么 |
|---|---|---|
| 10:00 | 作业已入队，角色 Pod 尚未生成 | 不能断定调度器找不到卡 |
| 10:02 | 队列准入，两个 Worker 已创建 | 不能证明可拼出两组同机八卡 |
| 10:03 | 进程均可见本地设备 | 不能证明全局 rank 唯一、训练网可达 |
| 10:05 | 首次集合通信完成 | 不能证明数据集已热 |
| 10:09 | 第一个 batch 读完 | 不能把前九分钟全算成模型计算 |

先从管理机运行 `kubectl get pods -n train -o wide`，比对作业条件、事件和绑定节点。ACK 云原生 AI 套件的任务角色与每机进程数决定预期成员；两机各 8 进程才是 16 个 rank。[共享显存额度](../../../../gpu/cluster/sharing/12-ACK共享GPU与cGPU显存计量和选卡.md) 的总和不能代替整卡和互联要求。

灵骏场景再核对节点池、RDMA 插件、共享或独占方式，以及每个 rank 实际选择的网卡。管理网络能连主节点，不证明 [计算网络](../../../../networking/ai-fabric/production/01-Kubernetes-AI多网络架构.md) 跑的是预期链路。若集合通信已经正常，比较同一批数据冷读和热读时的源端吞吐、缓存命中、预热范围和 Worker 位置，见 [Fluid 数据集](../../../../storage/training-data-plane/08-Fluid数据集编排预热与缓存故障定位.md)。

**能否靠热缓存恢复训练？** 缓存只缩短取数。更换一台节点会同时改变拓扑、成员和缓存位置。先按框架确认是否支持弹性重组，否则从 [完整训练断点](../../operations/cluster/16-容器检查点卷快照与训练断点.md) 恢复，再分开计时。

## 5. 参考资料 {/* #参考资料 */}

[Koordinator 分层弹性配额](https://koordinator.sh/docs/user-manuals/capacity-scheduling) · [ACK 配额树与任务队列](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/improve-resource-utilization-with-elasticquotatree-and-task-queues) · [QueueUnit](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/queueunit) · [ACK 队列策略与版本边界](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-the-queue-policy-for-ack-kube-queue)

[回到集群学习路线](../../../../projects/ai-cluster-internals/00-统一学习路线.md) · [回到案例：副本选址与调度打分](../../../../projects/ai-cluster-internals/05-副本选址与调度打分.md)
