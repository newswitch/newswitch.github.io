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

## 5. 参考资料 {/* #参考资料 */}

[Koordinator 分层弹性配额](https://koordinator.sh/docs/user-manuals/capacity-scheduling) · [ACK 配额树与任务队列](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/improve-resource-utilization-with-elasticquotatree-and-task-queues) · [QueueUnit](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/queueunit) · [ACK 队列策略与版本边界](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-the-queue-policy-for-ack-kube-queue)

[回到集群学习路线](../../../../projects/ai-cluster-internals/00-统一学习路线.md) · [回到案例：副本选址与调度打分](../../../../projects/ai-cluster-internals/05-副本选址与调度打分.md)
