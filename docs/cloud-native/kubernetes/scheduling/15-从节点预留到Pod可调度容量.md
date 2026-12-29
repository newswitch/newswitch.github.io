---
title: "从节点预留到 Pod 可调度容量"
sidebar_label: "15. 从节点预留到 Pod 可调度容量"
sidebar_position: 15
description: "用 128 GiB 服务器拆解 MemTotal、Capacity、kubeReserved、systemReserved、驱逐阈值、Allocatable 和有效请求，定位有空闲内存仍无法调度的原因。"
tags: [Kubernetes, kubelet, 资源调度, 节点预留]
---

# 从节点预留到 Pod 可调度容量

一台标称 128 GiB 的 GPU 服务器，操作系统估计还有 46 GiB 内存可供使用，显卡也有空位。现在一个主容器申请 16 GiB 的推理 Pod，却报 `Insufficient memory`。是调度器看错了，还是有人把内存提前占走了？

先把问题拆成两半：**节点能向 Pod 承诺多少？这个 Pod 实际要申请多少？** 本文用一组便于复算的 Linux 教学数据，假设使用常规 kube-scheduler 资源过滤，不启用资源超卖插件。命令仅用于读取，输出经过简化。

## 1. 同一台机器有五个内存数字

| 观察位置 | 本例 | 它回答的问题 |
| --- | ---: | --- |
| 硬件清单 | 128 GiB | 机器装了多少内存 |
| Linux `MemTotal`、节点 `capacity.memory` | 126 GiB | 内核纳入管理、节点上报的普通内存总量 |
| 节点 `allocatable.memory` | 120 GiB | 调度器可以给 Pod 分配多少请求预算 |
| 已分配的有效内存请求合计 | 102 GiB | 现有 Pod 已经申请了多少 |
| Linux `MemAvailable` | 46 GiB | 当前估计还能给新应用使用多少内存而无需换出 |

**可再承诺的请求是 18 GiB，不是 46 GiB。** 但主容器只申请 16 GiB，看来仍然放得下。先保留这个疑问，到第 4 节看完整 Pod。

```mermaid
flowchart TD
  A["Linux MemTotal：126 GiB"] --> B["kubelet 计算节点资源"]
  C["守护进程预留与硬驱逐阈值：6 GiB"] --> B
  B --> D["Node.status.allocatable：120 GiB"]
  D --> E["调度器比较单节点预算"]
  F["已分配请求：102 GiB"] --> E
  G["新 Pod 的有效请求"] --> E
  E --> H{"请求是否放得下"}
  H -->|"否"| I["此节点资源过滤失败"]
  H -->|"是"| J["仍要满足设备、拓扑等其他条件"]
```

### 1.1 为什么硬件清单比 Capacity 大

在目标节点上读 `/proc/meminfo`，再在管理端对照同一台 Node。不要把容器监控面板的限制值当作整机内存。

```bash
grep -E '^(MemTotal|MemAvailable|HugePages_Total|Hugepagesize|Hugetlb):' /proc/meminfo
kubectl get node worker-a -o json |
  jq '.status | {capacity,allocatable}'
```

```text
MemTotal:       132120576 kB
MemAvailable:    48234496 kB
Hugetlb:                0 kB

capacity.memory      132120576Ki
allocatable.memory   125829120Ki
```

这里 `132120576 ÷ 1024 ÷ 1024 = 126`。启动时保留的内存、固件或虚拟化环境等会影响操作系统可见的总量。仅凭差额不能断定少的 2 GiB 全给了哪一个组件。按[上游节点预留说明](https://kubernetes.io/docs/tasks/administer-cluster/reserve-compute-resources/)，先以 Linux 上报的总量对齐 Capacity，再解释从 126 到 120 的变化；用硬件清单直接减 Allocatable 会把两段差额混起来。

## 2. 从 126 到 120，哪部分给了谁

假设从**实际生效**的配置中摘出了以下字段。它们不是推荐值，也不是可直接替换整份 kubelet 配置的清单：

```yaml
kubeReserved:
  cpu: 1500m
  memory: 3Gi
systemReserved:
  cpu: 500m
  memory: 2Gi
evictionHard:
  memory.available: 1Gi
enforceNodeAllocatable:
  - pods
```

| 预算 | 用在哪里 | 不要混入什么 |
| --- | --- | --- |
| `kubeReserved` | 宿主机上的 kubelet、容器运行时等 Kubernetes 守护进程 | 以 Pod 运行的网络、日志、GPU 代理的请求 |
| `systemReserved` | 操作系统服务和需要留给内核的运行期资源 | 启动时已排除在 MemTotal 之外的内存 |
| 硬驱逐阈值中的内存余量 | 在内存耗尽前为节点留下处置空间 | 不是一个持续分配 1 GiB 的进程，也不能再扣一遍软阈值 |

本例未预分配大页，没有设置独立保留 CPU 集合：

```text
普通内存：126 GiB - 3 GiB - 2 GiB - 1 GiB = 120 GiB
CPU：     32 核  - 1500m - 500m          = 30 核
```

如果节点预分配了 HugePages，需核对普通内存减少量和各页尺寸的独立资源，不能把两者都当成同一份可自由使用的内存。`reservedSystemCPUs` 指定了明确的 CPU 集合时，也不要简单把集合大小与两份 CPU 预留叠加。现场以 Node 报告值为起点，用配置解释差异，不要从 120 再扣 6。

### 2.1 预留了 3 GiB，为什么运行时还能用到 4 GiB

**减少可调度预算**与**给进程所在的 cgroup 施加约束**是两件事。上例只列出 `pods`，不能据此推断 kubelet 与运行时所在的进程组存在一个 3 GiB 的硬上限。内存也没有提前分成几段连续物理地址。

若要判断约束是否真的作用在目标进程上，可从服务反查实际层级。以下只适用于相应的 systemd 节点，运行时服务名按实际替换：

```bash
systemctl show kubelet.service containerd.service -p Id -p MainPID -p ControlGroup
cat /proc/4210/cgroup    # 4210 换成刚查到的目标 PID
```

依次核实：进程确实属于预期的 cgroup 吗？配置是否把 `kube-reserved` 或 `system-reserved` 纳入强制范围？对应的 `kubeReservedCgroup` 或 `systemReservedCgroup` 是否存在、路径是否符合驱动要求？在 cgroup v2 上还要看父级的控制器和限制，不能只读子级。

kubelet 不会替管理员创建指定的守护进程预留组，路径错误可能导致启动失败。把关键系统进程限制得过紧，也可能使节点在最需要回收资源时失去响应。查看 [KubeletConfiguration](https://kubernetes.io/docs/reference/config-api/kubelet-config.v1beta1/) 时还要检查 `mergeDefaultEvictionSettings`：只摘出一个硬阈值用于讲解，不代表部署时覆盖整个映射后其他默认阈值一定保留。

## 3. 102 GiB 是谁申请的

```bash
kubectl describe node worker-a
kubectl get pods -A --field-selector spec.nodeName=worker-a -o json |
  jq -r '.items[] | select(.status.phase!="Failed" and .status.phase!="Succeeded") |
    [.metadata.namespace,.metadata.name,
     (.metadata.ownerReferences[0].kind // "-"),.status.phase] | @tsv'
```

阅读 `Non-terminated Pods` 和 `Allocated resources` 中的 **Requests**。第二条便于清点 Pod，不是求和算法。假设同一时刻可以把请求分成：

```text
网络、日志、GPU 等常驻 Pod    6 GiB
其他已分配 Pod              96 GiB
合计                       102 GiB
剩余可调度请求              18 GiB
```

常驻代理由 DaemonSet 部署时，它也是 Pod，通常已经在 102 里。估算一台**尚未创建**的节点时，要预计未来会落上去的代理；核算一台**已经运行**的节点时，不要再扣一次。参见[节点模板的装箱计算](../operations/cluster/09-节点池与自动扩缩容.md)。

这些是控制面某一时刻观察到的声明，不是应用实时驻留的内存页。调度缓存可能包含已假定但尚未完成绑定的 Pod，节点和客户端视图也有时间差。难以复现时留住事件时间与对象版本，不用五分钟后的快照反证当时调度一定算错。

## 4. 主容器申请 16 GiB，为什么 18 GiB 还放不下

先读最终 Pod，而不是只看 Deployment 里的第一个容器：

```bash
kubectl get pod infer-0 -n demo -o json |
  jq '.spec | {nodeName,schedulerName,schedulingGates,runtimeClassName,
    overhead,resources,init:[.initContainers[]? |
      {name,restartPolicy,requests:.resources.requests}],
    app:[.containers[] | {name,requests:.resources.requests}]}'
kubectl describe pod infer-0 -n demo
```

本例没有 Pod 级资源声明，也没有进行原地调整。`initContainers` 中先启动 `restartPolicy: Always` 的原生 Sidecar，再运行一次性权重解压容器。主容器启动后解压容器不再运行，但 Sidecar 留下。

| 阶段 | 同时存在的容器 | CPU 请求 | 内存请求 |
| --- | --- | ---: | ---: |
| 启动常驻助手 | 助手 | 500m | 1 GiB |
| 解压权重 | 助手 + 解压 | 500m + 2 核 | 1 + 18 GiB |
| 提供推理 | 助手 + 主容器 | 500m + 4 核 | 1 + 16 GiB |

按[有效请求算法](https://kubernetes.io/docs/concepts/resource-management/effective-pod-requests-limits/)，对每一种资源分别取阶段峰值，再加一次本例的[沙箱开销](https://kubernetes.io/docs/concepts/scheduling-eviction/pod-overhead/)：

```text
CPU  = max(500m, 2500m, 4500m) + 100m = 4600m
内存 = max(1, 19, 17) GiB + 512 MiB    = 19.5 GiB
```

CPU 峰值来自运行期，内存峰值来自初始化。不能挑一整行代表所有资源，也不能把不会同时存活的 18 和 16 相加。即使解压只持续 20 秒，调度时也必须保证这一阶段能放下；初始化完成不会自动把声明的有效请求降回 17.5 GiB。

### 4.1 最后回到调度事件

```text
Warning  FailedScheduling  default-scheduler
0/1 nodes are available: 1 Insufficient memory.
```

假设这是唯一候选节点，CPU、设备、Pod 个数和其他约束都满足。节点已承诺 102 GiB，新 Pod 要 19.5 GiB，合计 121.5 GiB，比 120 GiB 多 1.5 GiB。现在可以解释开头的问题：46 GiB 是此刻系统对内存可用性的估计，不是调度器可以再次承诺的余额。

如果业务能安全地在启动助手**之前**解压，且助手不是解压的依赖，初始化峰值会从 19 变成 18 GiB；加完沙箱仍需 18.5 GiB，**依旧放不下**。这能避免为一个并不能解决问题的改动付出发布代价。下一步应核对解压内存峰值能否通过分块降低，或换一台余量足够的节点，而不是盲目缩小请求。

## 5. 哪一层拒绝，就去哪一层取证

| 现场 | 优先确认 | 不能据此得出的结论 |
| --- | --- | --- |
| Deployment 已存在，ReplicaSet 报 `FailedCreate` | [准入默认值和命名空间配额](./10-LimitRange默认值与ResourceQuota准入.md) | 扩节点一定有用 |
| 已有 Pod，未绑定且有调度门 | [门由哪个控制器管理](./12-调度门控与Pending分层.md) | 调度器已经比较过内存 |
| `FailedScheduling: Insufficient memory` | 逐节点算 Allocatable、已申请量和新 Pod 的有效请求 | Linux 当前已耗尽内存 |
| 已绑定，容器 `OOMKilled` 或 Pod `Evicted` | [cgroup 限制、内存压力和驱逐信号](../pods-workloads/11-节点压力驱逐与OOM辨别.md) | 调度器当初没有检查请求 |

若使用托管集群，还要查[节点池实际预留规则](../../public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md)。不同池、版本和最大 Pod 数可能影响预留，不能把上例中的 3、2、1 GiB 当作固定模板。

若事件已经出现 `Scheduled`，上述整机算式就不是最后一步了。下一步查[节点绑定后的 NUMA 准入](./16-从节点绑定到NUMA拓扑准入.md)，再按[每域预留和显式大页](./17-HugePages资源申请与节点内存分配.md)分解预算，避免把整机剩余量当成任意一个域都能给出的量。

## 6. 自检与答案

**问题：** 两台合格节点各剩 12 GiB，合计 24 GiB，能接住上面的 Pod 吗？

**答案：** 不能。单份 Pod 的 19.5 GiB 需要在同一节点满足。分布式推理可以重新设计成多个 Pod，但会改变通信方式和放置约束。

**问题：** 如果把一个已绑定 Pod 的实际内存从 10 GiB 降到 2 GiB，请求保持不变，再调度就一定成功吗？

**答案：** 不一定。它缓解了实际压力，却没有减少已申请总量。在其他条件不变时，调度余量仍是 18 GiB；若它真正释放了 2 GiB 的**有效请求**且调度器已经观察到变化，余量才会升到 20 GiB，刚好可以通过内存这一项。
