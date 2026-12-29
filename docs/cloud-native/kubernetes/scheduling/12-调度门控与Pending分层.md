---
title: "Pod 一直 Pending，调度器真的选过节点吗"
sidebar_label: "12. 调度门控与 Pending 分层"
sidebar_position: 12
description: "根据 schedulingGates、PodScheduled 条件和节点绑定识别外部依赖未满足、无候选节点与启动失败。"
tags: [Kubernetes, SchedulingGates, 调度]
---

# Pod 一直 Pending，调度器真的选过节点吗

训练平台要等数据集同步完成再启动 Worker。如果先创建普通 Pod 再让 Init 容器等待，节点可能已经为它留出 CPU、内存和昂贵的设备。另一种做法是让 Pod 先存在，但暂时不让调度器为它找位置。

## 1. 谁关门，谁开门

下面是一个教学对象；假设集群另有负责数据准备的控制器。没有这个控制器，写下名称本身不会产生任何同步行为。

```yaml
apiVersion: v1
kind: Pod
metadata:
  namespace: demo
  name: train-worker
spec:
  schedulingGates:
    - name: data.example.com/ready
    - name: queue.example.com/admitted
  containers:
    - name: worker
      image: registry.example.com/training/worker:1
```

创建客户端或准入阶段可以初始化 `spec.schedulingGates`。Pod 创建后允许按任意顺序移除，不能再给同一个 Pod 增加门。队列控制器确认份额后只移除自己那项；数据控制器应核对数据版本和 Pod UID，不能因上一次同名作业已同步就放行新任务。

标准调度路径会等到门清空再尝试选址。门控避免反复调度，却不让对象绕过 API 准入、请求配额，也不预留未来某台机器上的 GPU。外部依赖在放行后失效，不能靠重新加门撤回已经运行的任务。

## 2. 同样一个 Pending，读三列

```bash
kubectl -n demo get pod train-worker -o json | jq '{
  phase:.status.phase, gates:[.spec.schedulingGates[]?.name],
  node:.spec.nodeName, scheduler:.spec.schedulerName,
  scheduled:[.status.conditions[]? | select(.type=="PodScheduled") | {status,reason,message}]
}'
kubectl -n demo describe pod train-worker
```

| 同一流程的不同快照 | 判断 | 下一份证据 |
|---|---|---|
| 有 data 门，没有节点，列表显示 SchedulingGated | 还在等数据控制器 | 同步任务状态、控制器日志和更新权限 |
| 门空，没有节点，FailedScheduling 报 `Insufficient nvidia.com/gpu` | 已经尝试，尚无可行位置 | GPU 资源请求、选择器与拓扑 |
| 门空，已有节点，FailedMount | 已经过了选址阶段 | PVC、CSI 和节点挂载事件 |

`SchedulingGated` 是列表可能展示的原因，不是一个新的 Pod Phase。条件和事件可能暂时缺失；无门且无事件时还要确认 `schedulerName` 对应的调度器是否存在，不能仅凭空白断言资源足够。

### 2.1 调度器拒绝和伸缩器拒绝，是同一个理由吗

```bash
pod_uid=$(kubectl -n demo get pod train-worker -o jsonpath='{.metadata.uid}')
kubectl -n demo get events --field-selector "involvedObject.uid=$pod_uid" \
  --sort-by=.metadata.creationTimestamp
```

用 UID 避免混入同名重建的任务。下列是两次不同判断的示意，事件名取自常见 CA 路径，不是所有供应实现都必须写这些事件。

```text
default-scheduler   FailedScheduling   0/2 nodes are available: 2 Insufficient nvidia.com/gpu
cluster-autoscaler  NotTriggerScaleUp  ... didn't match Pod's node affinity/selector
```

第一行问现有节点；第二行问假设新加节点，候选模板能不能改变结果。两行不矛盾。按整卡资源上报时，前者说请求的卡数放不下，不是程序分配显存失败。后者指向模板上的标签与 Pod 的硬约束；如果原因改为到达组上限，检查的就是边界，而非重打标签。

若看到 `TriggeredScaleUp`，只能说明有扩容动作，继续找[供应申请、节点注册与初始化](../operations/cluster/14-从节点组到动态供给.md)。事件可能合并、过期或按首次创建时间排序。要还原重试，核对最后观测时间、次数和供应侧活动；没有事件时，先查伸缩组件是否部署、是否管理目标池和当前是否有权限读取。

## 3. 让错误发生在正确的层次

- 违反组织规则，根本不应创建：用准入校验。
- 对象合法，尚未获得外部放行：用调度门。
- 必须在节点上访问挂载的权重并检查分片：用 Init 容器。
- 进程已启动，预热尚未完成：用启动、就绪探针控制检查和接流。

**问题：** 队列只有等 Pod 分到 GPU 才移除最后一扇门，会发生什么？

**答案：** 形成循环等待。控制器要先基于队列额度或独立的预留信号放行，之后再核对绑定结果。若把绑定当作开门条件，扩十台机器也不会解除这扇门。

[调度就绪机制](https://kubernetes.io/docs/concepts/scheduling-eviction/pod-scheduling-readiness/) · [默认值与配额](./10-LimitRange默认值与ResourceQuota准入.md) · [选址和评分](./08-资源调度.md)

## 4. 同一张资源表，为什么出现三种失败

设节点可分配 8 CPU、16Gi，已有请求合计 5 CPU、10Gi；新 Pod 请求 3 CPU、6Gi。只剩这一台符合标签。先排除开销和注入变化，按时间读证据：

```bash
kubectl get pod train -o custom-columns='NODE:.spec.nodeName,PHASE:.status.phase,WHY:.status.reason,GATES:.spec.schedulingGates'
kubectl describe pod train
kubectl describe node worker-b
```

1. **没有绑定**。账面刚好够一个。若有未清的 gate，先找负责释放它的控制器；若是两个成员都需上述资源、最小组规模为 2，第二个无处安放。v1.37 起原生 Gang 是默认关闭的 Beta，需 `GenericWorkload`、配套 API 和真实的组关联。两份普通 Pod 不会自动凑组，[组合调度](./14-从Workload到组合PodGroup.md) 还要单独查版本与开关。
2. **已经绑定但没被接纳**。若设备和独占 CPU 分落不同 NUMA 域，节点采用严格拓扑策略，上述总数满足也可能出现 `TopologyAffinityError`。找 kubelet 的接纳记录和设备拓扑；不能把所有已绑定的等待都说成镜像慢。
3. **先运行再退出**。假设已有工作集实际涨到 13Gi，新进程又要 5Gi。调度器按请求做的决定没有自动失效，但节点可用内存可能越过阈值。检查旧 UID 的 `Evicted`、压力事件、容器上次终止状态与内核日志，区分 [节点驱逐与 OOM](../pods-workloads/11-节点压力驱逐与OOM辨别.md)。

若把新请求改为 4 核，才出现普通 CPU 差额。抢占须有可移除的低优先级 Pod，且移除后其他约束也能满足；提名不等于绑定。[PDB](../pods-workloads/08-Pod中断预算.md) 能限制通过 Eviction API 的主动维护，调度抢占仅尽力避开违反预算的选择，节点压力回收也不承诺服从预算。
