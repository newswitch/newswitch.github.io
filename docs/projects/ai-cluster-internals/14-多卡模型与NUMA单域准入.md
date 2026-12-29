---
title: "整机有八张空卡，为什么四卡模型仍可能被拒绝"
sidebar_label: "14. 多卡模型与 NUMA 单域准入"
sidebar_position: 14
description: "手算每个 NUMA 域的容量上限，结合拓扑提示、作用域和 Pod 事件，区分调度失败与 kubelet 拒绝接纳。"
tags: [Kubernetes, NUMA, Topology Manager, 多卡推理, 调度]
---

# 整机有八张空卡，为什么四卡模型仍可能被拒绝

给 `atlas-chat` 准备一个四卡版本。服务器有八张空卡，单个业务容器申请 16 个逻辑 CPU、80 GiB 主存和四张整卡。只要整机够大，模型就一定能启动吗？

先分清两个“节点”：Kubernetes Node 是一台机器，NUMA Node 是这台机器内部的一个局部资源域。这里使用 Linux、传统 Device Plugin 和容器级资源请求讨论。以下为空机教学推演，不是某次故障记录。

## 1. 用一台空机器判断是否值得继续等

假设扣除系统预留后有如下资源。每张卡只对应一个已知域，所有 CPU、主存和卡都必须在同一个域内分配给这个容器。

| NUMA 域 | 可独占逻辑 CPU | 可分配主存 | 空闲卡 |
|---|---:|---:|---|
| 0 | 24 | 96 GiB | A、B |
| 1 | 24 | 96 GiB | C、D |
| 2 | 24 | 96 GiB | E、F |
| 3 | 24 | 96 GiB | G、H |

整机汇总是 96 CPU、384 GiB、8 卡，按[整机容量算法](./05-副本选址与调度打分.md)最多两份。严格单域时，先在每个域分别做除法，再求和：

```text
域 0 可放份数 ≤ min(⌊24/16⌋, ⌊96/80⌋, ⌊2/4⌋) = 0
其他三域相同，合计 0。最先卡住的是单域卡数。
```

这台机器已经是空的。驱逐其他副本、等待低峰、提高优先级，都不能改变每域只有两张卡这个事实。若同一机型每域改为四张卡但只有 64 GiB 可分配主存，结论仍为零，这次卡住的是主存。

反过来，若两卡小规格只要 8 CPU、48 GiB 和两张卡，空机上界变成四份。当前某域只剩一张时，该域暂时贡献零份。这是**占用造成的碎片**，和空机也装不下的**硬件上限**应分开记录。上界大于零也不能保证实际选中：端口、物理核整组分配、卡型和其他任务的并发预留都可能进一步缩小可行集合。

## 2. 谁把“尽量靠近”变成硬约束

表中的“必须”来自假设。实际集群要核对下面几位参与者。调度器可通过额外插件提前考虑拓扑；这里举例的是它只知道整机余量的路径。

```mermaid
flowchart TD
  S["Scheduler 选择机器并绑定"] --> K["kubelet 做节点准入"]
  K --> T["Topology Manager 收集并合并提示"]
  C["CPU Manager：独占 CPU 集合"] --> T
  M["Memory Manager：主存与大页容量"] --> T
  D["Device Manager：可用设备的域"] --> T
  T --> J{"符合策略与作用域？"}
  J -->|"否"| F["拒绝接纳，记录原因"]
  J -->|"是"| A["继续资源分配和后续启动检查"]
```

一个提示可以理解为一组候选 NUMA 域和一个 `Preferred` 标记。比如内存可在域 0 或域 1 单独满足，可以分别提出两个单域候选；两张卡必须横跨两域时，设备一方可能只有一个双域首选。管理器需要比较各方候选的组合，不能把它简化成“所有域编号求并集”。

| `topologyManagerPolicy` | 合并结果不理想时 | 容易误解的地方 |
|---|---|---|
| `none` | 不进行这种拓扑协调 | 应用或运行库仍可主动绑核 |
| `best-effort` | 尽力选较好组合，非首选也能通过此项检查 | 与 Pod 的 BestEffort QoS 不是一回事 |
| `restricted` | 合并后不是首选就拒绝 | 若最合适的可行组合本就需要两域，首选也可能是双域 |
| `single-numa-node` | 参与约束的资源必须满足单域首选要求 | 无拓扑信息的资源不因此自动获得物理位置保证 |

把四张卡改为两个容器各请求两张。如果 `topologyManagerScope=container`，两个容器可以分别落在域 0 和域 1；设为 `pod` 则统一决策，整个 Pod 要求单域时仍然放不下。如果是**一个容器里启动四个 Worker**，即使作用域选 `container`，也不会按四个 PID 分别算。拆分容器还涉及启动协同、通信组和失败恢复，不是修改一个字段就能完成的等价改造。

## 3. 只改策略名，为什么结果仍不确定

假设读到以下 kubelet 生效配置摘要。这是判断题，不是推荐配置。

```yaml
topologyManagerPolicy: none
topologyManagerScope: container
cpuManagerPolicy: none
memoryManagerPolicy: None
```

若把第一行单独换成 `single-numa-node`，不能据此把第一节的数字当作实际拒绝数。还缺三项核对：

- **CPU**：常用的独占分配路径要求 CPU Manager 为 `static`、Pod 为 Guaranteed、目标容器请求整数 CPU，并有足够独占 CPU。独占逻辑 CPU 不必然独占整个物理核。
- **内存**：Linux 的 `Static` Memory Manager 给符合条件的 Guaranteed 工作负载提供拓扑提示。要核实 `reservedMemory`、系统预留和各域已有分配。调度请求、允许内存域和实际驻留页是三种数据。
- **设备**：传统插件通过 `TopologyInfo` 表达设备邻近域，Device Manager 据此生成提示。如果缺失，CPU 和内存即使成功对齐，也不能证明卡在同域。共享显存单位还需先映射回物理卡。

### 3.1 各自够用，为什么仍被拒绝

按常见的 Linux 容器级配置推演，假设三位资源提供者都提供有效提示，以下是扣除系统预留和已分配资源后的联合快照。一份符合独占条件的容器需要 8 个逻辑 CPU、48 GiB 内存、两张卡：

| 域 | 可独占 CPU | 可分配主存 | 同域设备 | 单独不满足哪一项 |
|---|---:|---:|---:|---|
| 0 | 12 | 32 GiB | 2 | 内存 |
| 1 | 4 | 96 GiB | 2 | CPU |

CPU 单域候选只有 0，内存单域候选只有 1，两张设备可以任选一域，三者没有共同单域。即使再加两张卡也不解决。如果域 1 释放四个合适的逻辑 CPU，或域 0 释放 16 GiB 合适的内存，才有机会通过；若还要求完整物理核、大页或特定设备，再做下一层过滤。这里的余量是资源管理器可分配的量，不是 `free` 的空闲值。

对应配置分别见 [CPU Manager](https://kubernetes.io/docs/tasks/administer-cluster/cpu-management-policies/)、[Memory Manager](https://kubernetes.io/docs/tasks/administer-cluster/memory-manager/) 和 [Topology Manager](https://kubernetes.io/docs/tasks/administer-cluster/topology-manager/)。

## 4. 查的是哪一次失败

```bash
pod=infer-new
kubectl -n demo get pod "$pod" -o json | jq '{
  uid:.metadata.uid,node:.spec.nodeName,qos:.status.qosClass,
  phase:.status.phase,reason:.status.reason,message:.status.message,
  containers:[.spec.containers[] | {name,resources}]}'
pod_uid=$(kubectl -n demo get pod "$pod" -o jsonpath='{.metadata.uid}')
kubectl -n demo get events --field-selector "involvedObject.uid=$pod_uid" \
  --sort-by=.metadata.creationTimestamp
```

| 同一 UID 的记录节选 | 优先验证 |
|---|---|
| 没有目标节点，`FailedScheduling: Insufficient cpu` | 回到有效请求、候选集和预留 |
| 已有节点，随后出现 `TopologyAffinityError` | 查该节点当时生效的管理策略、提示和分域余量 |
| 已有节点，`FailedMount` | 优先查挂载；不能凭“卡还有空”断定是拓扑问题 |

事件有保留期限，具体文字因版本而异。若有节点只读权限，再沿 kubelet 启动参数定位生效配置，用 `journalctl -u kubelet --since '15 min ago' --no-pager | grep -F "$pod_uid"` 对齐日志。同名重建时确认两次读取的 UID 一致；已被拒绝的 Pod 不会自动换个节点再绑定同一 UID，控制器可能创建新 Pod。

**问题：** 如果四卡跨域不可避免，先比较什么？

**答案：** 先看能否在另一种机型上同域满足。若业务允许跨域，再比较每个 rank 就近取数与卡间通信的代价，用实际首字延迟和吞吐验证。放宽策略会扩大候选范围，能启动不代表性能达标。若工作负载必须严格单域，就应把每域容量计入[故障接替预算](./12-单卡故障与整机接替.md)。

[拓扑管理策略](https://kubernetes.io/docs/tasks/administer-cluster/topology-manager/) · [CPU Manager](https://kubernetes.io/docs/tasks/administer-cluster/cpu-management-policies/) · [Memory Manager](https://kubernetes.io/docs/tasks/administer-cluster/memory-manager/) · [设备插件](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/)

[回到集群学习路线](./00-统一学习路线.md) · [下一篇：容器日志到 SLS 与 ELK](./15-从容器日志到SLS与ELK.md)
