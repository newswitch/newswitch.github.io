---
title: "从节点绑定到 NUMA 拓扑准入"
sidebar_label: "16. 从节点绑定到 NUMA 拓扑准入"
sidebar_position: 16
description: "从 Scheduled 后的 TopologyAffinityError 出发，读懂 CPU Manager、Memory Manager、Device Manager 和 Topology Manager 如何协同，验证实际核、内存域与设备位置。"
tags: [Kubernetes, NUMA, kubelet, CPU Manager, GPU]
---

# 从节点绑定到 NUMA 拓扑准入

一个申请 4 CPU、12 GiB 内存和 1 张 GPU 的 Pod，先收到 `Scheduled`，随后出现 `TopologyAffinityError`。节点资源够，GPU 插件也健康，为什么应用连第一行日志都没有？

上一章算了[整台节点还能承诺多少资源](./15-从节点预留到Pod可调度容量.md)。这次要把其中一台机器拆开看：**还有多少资源，和这些资源能否放在同一个位置，是两个问题。**

## 1. 先看报错是谁写的

下例以 Linux、常规 kube-scheduler、传统 Device Plugin 和容器级资源配置为前提。没有额外的拓扑感知调度插件、Pod 级资源预算或共享卡。命令只用于读取已有信息，输出均为教学示意。

```bash
kubectl get pod infer-0 -n demo -o json |
  jq '{uid:.metadata.uid,node:.spec.nodeName,scheduler:.spec.schedulerName,
       phase:.status.phase,reason:.status.reason,message:.status.message,
       qos:.status.qosClass,resources:[.spec.containers[] | {name,resources}]}'
kubectl describe pod infer-0 -n demo
```

```text
UID=u17  node=worker-a  phase=Failed  reason=TopologyAffinityError
Normal   Scheduled              default-scheduler  Assigned demo/infer-0 to worker-a
Warning  TopologyAffinityError  kubelet            Resources cannot be allocated with Topology locality
```

第一行事件来自调度器，说明已选中节点；第二行来自节点上的 kubelet，说明本地资源组合没通过检查。这里的准入不是 API Server 接收创建请求时的准入。Pod 对象已经存在，应用容器却可能从未启动。

按[拓扑故障诊断说明](https://kubernetes.io/docs/tasks/debug/debug-cluster/topology/)核对事件来源、原因和 UID。失败实例不一定会一直显示为 Pending，也不会由调度器把同一个已绑定的 Pod 自动改绑到下一台。若控制器补建了同名 Pod，要把新旧 UID 分开。

## 2. 同一个请求，四个组件分别看什么

NUMA 是非一致性内存访问架构。同一台 Kubernetes Node 内可以有多个 NUMA 节点，下文称为“域”。域描述 CPU、内存和 I/O 的亲近程度，不等于一块主板、一颗 CPU 或一张卡。跨域通常仍能访问，延迟和可用带宽可能变化。

```mermaid
flowchart TD
  A["调度器：整机请求、标签等满足"] --> B["Pod 绑定到 worker-a"]
  B --> T["kubelet：Topology Manager 协调"]
  C["CPU Manager：哪些域能给出独占 CPU"] -->|"候选提示"| T
  M["Memory Manager：各域普通内存和大页"] -->|"候选提示"| T
  D["Device Manager：插件上报的设备位置"] -->|"候选提示"| T
  T --> P{"合并提示符合策略吗"}
  P -->|"否"| R["节点拒绝：核对同一 UID 的事件"]
  P -->|"是"| Y["按选定亲和性落实资源分配"]
  Y --> V["启动后核对线程、内存页和设备"]
```

这是职责关系图，不是每个函数的调用顺序。各管理器提供的拓扑提示可以理解成**允许考虑哪些域，以及这是不是优选组合**。Topology Manager 比较多种组合，按策略选择结果；它不替设备插件发现 GPU，也不知道哪两张卡之间 NVLink 最快。

以下是本例需要确认的 kubelet 配置片段，省略节点预留、cgroup 等其他配置，不能直接当作完整配置部署：

```yaml
cpuManagerPolicy: static
cpuManagerPolicyOptions:
  full-pcpus-only: "true"
memoryManagerPolicy: Static
topologyManagerPolicy: single-numa-node
topologyManagerScope: container
```

注意两个策略名的大小写。CPU Manager 负责独占 CPU 的选择；Linux Memory Manager 的 `Static` 策略需要正确的 [reservedMemory 与每域内存预算](./17-HugePages资源申请与节点内存分配.md)。设备插件还必须提供可信的 NUMA 信息。单独看到 `single-numa-node` 不能推出所有资源都参与了对齐。

## 3. 还剩 12 CPU、36 GiB、1 张卡，为何不能接单

假设只有一个业务容器，最终 CPU、内存请求和上限相同，满足 Guaranteed。业务需要 4 个独占逻辑 CPU、12 GiB 普通内存和 1 张整卡。下表是**扣除已有分配后**，按各管理器状态还原的候选，不是 `kubectl top` 的采样值。

| 位置 | 可成整核分配的逻辑 CPU | 可分配普通内存 | 可选 GPU |
| --- | ---: | ---: | --- |
| 域 0 | 8 | 8 GiB | GPU-A |
| 域 1 | 4 | 28 GiB | 无 |
| 整机 | 12 | 36 GiB | 1 张 |

分别试放一次：

- 放域 0：能给 4 CPU 和 GPU-A，但内存还差 4 GiB。
- 放域 1：CPU 和内存够，GPU-A 的亲近域却是 0。
- 同时用两个域：数量够，违反本例的单域要求。

本例可简化成三个单域候选集合：CPU 为 `{0,1}`，内存为 `{1}`，GPU 为 `{0}`。交集为空。真实实现还要比较多域掩码和优选标志；这个交集只用来解释本例的单域约束。

如果另一个 Pod 在域 0 归还 4 GiB，且管理器已经确认释放，域 0 就恰好具备这三项条件。若只在域 1 再加 64 GiB，对这个请求仍然没帮助。这也解释了为什么“再等一会儿”有时有效，有时等多久也无解。

### 3.1 换一个策略，究竟放宽了什么

| 拓扑策略 | 怎么对待合并后的提示 | 对这个案例的含义 |
| --- | --- | --- |
| `none` | 不做跨管理器拓扑协调 | 不能据此证明 GPU 和内存靠近 |
| `best-effort` | 尽量选择好组合，不因非优选而拒绝 | 可能启动，但要测跨域访问代价 |
| `restricted` | 需要优选的合并提示 | 优选不一定只含一个域，不能断言改成它就能启动 |
| `single-numa-node` | 对有拓扑要求的资源，要求可接受的单域对齐 | 本例没有这样的组合 |

[作用范围](https://kubernetes.io/docs/tasks/administer-cluster/topology-manager/)是另一条轴。`container` 逐容器协调，两个容器可能各自落在不同域；`pod` 以整个 Pod 的需求协调。把主进程和辅助进程拆开后，如果两者频繁交换缓冲区，各自本地不一定意味着共享数据也本地。策略更严格可能减少跨域访问，却会增加资源碎片和失败重建。

## 4. 还有 4 个逻辑 CPU，不代表还有两个完整物理核

在开启 SMT（同步多线程）的机器上，一个物理核可以提供多个逻辑 CPU。Linux CPU 编号不必相邻。下面只看域 0 的一小段拓扑：

```bash
lscpu -e=CPU,NODE,SOCKET,CORE,ONLINE
cat /sys/devices/system/cpu/cpu0/topology/thread_siblings_list
```

```text
CPU NODE SOCKET CORE ONLINE
  0    0      0    0    yes
  1    0      0    1    yes
  2    0      0    2    yes
  3    0      0    3    yes
 16    0      0    0    yes
 17    0      0    1    yes
 18    0      0    2    yes
 19    0      0    3    yes

0,16
```

在这个独立小例子里，假设域内只有下列 CPU 可用于本次独占分配。硬件拓扑来自上面的命令，**可分配集合还要结合已保留 CPU 和当前独占分配**，不是从 ONLINE 列读出来的。

| 候选集合 | 逻辑 CPU 数 | 完整物理核 | 要 4 CPU，且要求完整物理核 |
| --- | ---: | ---: | --- |
| `0,1,16,17` | 4 | 2 | 满足 |
| `0,1,2,3` | 4 | 0 | 每个核都缺另一个兄弟线程 |

在 [CPU Manager 的 `static` 策略](https://kubernetes.io/docs/tasks/administer-cluster/cpu-management-policies/)下，先核对[QoS 与整数 CPU 请求](./09-服务质量等级.md)。若再启用 `full-pcpus-only`，对每核两个线程的节点，一个要求独占 3 CPU 的容器也无法按整核拆分。检查 [SMTAlignmentError](https://kubernetes.io/docs/concepts/resource-management/resource-managers/) 等错误，别把完整核约束直接归为 GPU 故障。存在多重约束时，不同检查可能先行失败。

“独占”主要是相对 kubelet 管理的其他容器分配而言。中断、宿主机线程和其他干扰源仍需分别检查。修改策略也不会自动重排存量容器；遇到 kubelet 启动时报告历史分配状态与策略不一致，先核对变更批次、版本和工作负载保护，不要在运行节点随意删除状态文件。

已经占有 `0,16` 的容器申请从 2 CPU 增到 4 CPU，和新容器直接申请 4 CPU 是不同的问题。前者还要先确认节点支持改变已有的独占分配，再看能否在允许的拓扑范围里**保留原核并补齐一整核**。详见[独占 CPU 的原地扩缩与基线](../pods-workloads/12-原地调整资源与生效验证.md)。

## 5. 从没有启动，到验证真的对齐

### 5.1 容器未启动，先收集哪三份证据

1. **Pod 最终声明。** 看每个容器、Init 顺序、注入助手、QoS、CPU 和内存请求、设备单位。模板只是起点。
2. **节点生效配置和同期记录。** 确认策略、范围、预留和运行时，核对 kubelet 报错是否对应这个 UID。别用后继 Pod 的现场覆盖原现场。
3. **资源候选。** 对照 CPU 兄弟关系、各域的内存与大页预算、设备拓扑上报和已分配设备。只有整机剩余量时，应写明还缺哪一份数据。

```bash
# 在有相应读取权限的 systemd 节点，时间与 UID 替换为故障现场
journalctl -u kubelet --since '2026-07-18 02:14:00 UTC' \
  --until '2026-07-18 02:18:00 UTC' --utc --no-pager |
  grep -Ei 'u17|TopologyAffinityError|SMTAlignmentError|topology hint'
```

默认日志级别不一定输出每个候选提示。没有命中不能证明没有拓扑限制。

### 5.2 后继副本启动了，怎样验收

| 问题 | 可用证据 | 单独不能证明什么 |
| --- | --- | --- |
| 哪几个线程能在哪些 CPU 运行 | 目标线程的 `Cpus_allowed_list` 与 CPU 拓扑 | 所有线程一直在同一域执行 |
| 内存允许从哪里分配 | `Mems_allowed_list`、cgroup 的有效内存域 | 现有物理页的分布 |
| 页实际在哪里 | [numa_maps 与进程统计](../../../operating-systems/linux/system-internals/04-memory-management/07-NUMA内存局部性.md) | 每次读写的远端比例 |
| 拿到了哪张卡 | [设备分配记录](../ai-native/12-设备插件.md)、UUID、PCI 地址与 NUMA 对照 | 哪两张卡之间带宽最高 |

同一个应用在两台机器上都能启动，却只有一台有独占 CPU？先用[时间预算](./18-容器CPU请求与时间配额.md)排除把配额看成编号，再按[独占分配记录与线程掩码](./19-CPU独占分配与NUMA对齐验证.md)核实。准入成功只说明满足该节点已启用的约束，未参与协调的设备位置仍需单独检查。

## 6. 自检与答案

**问题：** 设备插件没上报 GPU 拓扑，Pod 通过了单域策略，能证明 CPU 和 GPU 在同一域吗？

**答案：** 不能。策略只能协调已知的提示。要按实际分到的卡回查硬件位置。见[GPU 拓扑感知调度](../../../gpu/cluster/scheduling/12-GPU%20集群拓扑感知调度.md)。

**问题：** 容器已经稳定运行，偶尔延迟变高，能直接归因于当初的准入策略吗？

**答案：** 不能。先核对活跃线程、实际内存页和设备路径，再看吞吐或分阶段耗时是否随跨域访问变化。可继续读[跨 NUMA 与推理性能](../../../projects/ai-cluster-internals/16-跨NUMA与推理性能.md)。
