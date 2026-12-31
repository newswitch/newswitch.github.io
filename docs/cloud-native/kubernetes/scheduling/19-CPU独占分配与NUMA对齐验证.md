---
title: "Kubernetes 怎样分配独占 CPU：从 NUMA 提示到线程掩码"
sidebar_label: "19. CPU 独占分配与 NUMA 对齐验证"
sidebar_position: 19
description: "沿 kubelet 的分配路径推演整核、预留和单域约束，逐层比对 configz、CPU Manager 检查点、有效 cpuset 和 Worker 线程。"
tags: [Kubernetes, kubelet, CPU Manager, NUMA, Topology Manager]
---

# Kubernetes 怎样分配独占 CPU：从 NUMA 提示到线程掩码

一个容器同时申请 20 CPU 和两张加速卡。调度事件已经是 `Scheduled`，两张卡也确实靠近 NUMA 0。但节点上只有 12 个空闲逻辑 CPU 在域 0，另 8 个在域 1。能不能启动？

先把“空闲”换成精确的词：**CPU Manager 尚可分配给独占容器的逻辑 CPU**，不是 `top` 里利用率为零的核。再问：设备有没有报告位置、是否允许跨域、是否要求完整物理核？答案可能完全相反。

## 1. 从一份申请开始，谁有独占资格

下面讨论 Linux、传统容器级资源声明，使用一份单容器 Pod，不含特殊 Init、边车、动态资源分配或额外拓扑调度器。读源码以 Kubernetes v1.35.0 为例。先读[时间配额](./18-容器CPU请求与时间配额.md)，再讨论 CPU 的编号。

| 节点策略 | 已准入的 Pod 及容器请求 | 常规结果 |
|---|---|---|
| `none` | Guaranteed，20 CPU | 在共享范围中运行 |
| `static` | Burstable，目标容器请求 20 CPU | 仍在共享池 |
| `static` | Guaranteed，目标容器请求 `19500m` | 非整数，仍在共享池 |
| `static` | Guaranteed，目标容器请求 `20000m` | 有独占资格，继续检查资源是否能分配 |

Guaranteed 要检查整个 Pod：传统配置下，每个容器都要有非零 CPU 和内存请求，且各自对应的 request 与 limit 相等。若主容器配齐而旁边的日志容器缺少内存上限，就不能凭主容器独自判断。直接看[最终 QoS](./09-服务质量等级.md)更可靠。

**独占的边界**是 kubelet 从普通 Pod 的共享池划走这个逻辑 CPU 集合。它不表示每个 Worker 自动各分一半，不表示中断和主机守护进程必然不会来，也不表示超线程同胞不会被别人使用。

## 2. 六项配置分别约束哪一步

以下是字段示意，假设预留编号已按本机真实拓扑核对。缺少逐域内存预留等配置，不能整段当成 kubelet 配置直接部署。

```yaml
cpuManagerPolicy: static
reservedSystemCPUs: "0-3"
cpuManagerPolicyOptions:
  full-pcpus-only: "true"
topologyManagerPolicy: single-numa-node
topologyManagerScope: pod
memoryManagerPolicy: Static
```

| 字段 | 影响 | 最容易漏掉的前提 |
|---|---|---|
| `cpuManagerPolicy` | `static` 维护共享池和独占条目 | 需要非零 CPU 预留，且目标容器有资格 |
| `reservedSystemCPUs` | 指定不拿去做普通独占分配的 CPU 编号 | 不会自动搬走全部系统任务和 IRQ；不要把它与请求量简单重复相加 |
| `full-pcpus-only` | 以完整物理核分配 | SMT2 下 20 逻辑 CPU 通常对应 10 个完整物理核，编号可能不连续 |
| `topologyManagerPolicy` | 确定不理想的拓扑组合能否通过 | `restricted` 要求首选组合，不等于强制单域 |
| `topologyManagerScope` | `container` 逐容器，`pod` 合并整 Pod 的要求 | 单容器内两个 Rank 不会因此变成两个准入单元 |
| `memoryManagerPolicy` | Linux 的 `Static` 为符合条件的资源做内存预算和拓扑协调 | 必须配置 `reservedMemory`；普通内存预留合计要与节点预留及硬驱逐阈值匹配 |

注意 `static` 和 `Static` 的大小写。CPU 预留要查同胞关系：若 CPU 0 和 96 同属一个物理核，只预留 0，96 也不能凭空组成一个完整空闲核。若还考虑把预留核从共享工作负载中排除，另查目标版本的 `strict-cpu-reservation`；这与“整核分配”解决的问题不同。详见 [CPU 策略选项](https://kubernetes.io/docs/tasks/administer-cluster/cpu-management-policies/)与[内存预留算例](./17-HugePages资源申请与节点内存分配.md)。

## 3. 把开头的例子算完

假设只有两个域，每域物理上各有 48 个逻辑 CPU。余下 CPU 均能组成完整核。请求 20 CPU、32 GiB 普通主存和两张卡，设备插件确实上报了两卡在域 0。这里不启用按 Socket 对齐等额外选项。

| NUMA 域 | 逻辑 CPU 总数 | 尚可独占 | 可分配主存 | 空闲设备 |
|---|---:|---:|---:|---|
| 0 | 48 | 12 | 64 GiB | 两张 |
| 1 | 48 | 8 | 64 GiB | 无 |

提示由候选域掩码和 `Preferred` 标记组成。在 [static 策略的 generateCPUTopologyHints](https://github.com/kubernetes/kubernetes/blob/v1.35.0/pkg/kubelet/cm/cpumanager/policy_static.go) 中，两个问题分别计算：

1. 从硬件总量看，最窄多少域能容纳 20？任意一域总数 48，所以最窄是 1。
2. 从当前可分配集合看，哪些组合真能给出 20？单域都不够，只剩 `{0,1}`，宽度为 2。这个 CPU 候选可行，但不是首选。

在这个例子里，不能因为设备提示为 `{0}`，就把交集中的 0 当成“域 0 已凑齐全部 CPU”。跨域 CPU 提示的非首选属性仍然重要。

| 策略 | 仅看本次拓扑检查的结果 |
|---|---|
| `none` | 不以拓扑一致性拦截；静态 CPU 分配仍会考虑 CPU 自身拓扑 |
| `best-effort` | 可以接受非首选；域 0 只有 12 个，另外 8 个必须来自域 1 |
| `restricted` | 组合不是首选，拒绝 |
| `single-numa-node` | 无可满足的单域首选组合，拒绝 |

反过来，若硬件每域只有 16 个 CPU，请求 20 天生需要两域。若 CPU、内存、设备三方都给出同一双域首选，`restricted` 可以通过，`single-numa-node` 仍不能通过。若插件未报告设备位置，两种策略都不能凭空知道卡在哪里。详见 [Topology Manager 的策略与作用域](https://kubernetes.io/docs/tasks/administer-cluster/topology-manager/)。

## 4. 准入后，编号怎样落到容器

在域 0 又释放了 8 个合适的 CPU 后，单域方案才出现。下面是一次新分配的阅读顺序：

1. [policy_static.go](https://github.com/kubernetes/kubernetes/blob/v1.35.0/pkg/kubelet/cm/cpumanager/policy_static.go) 的 `Allocate` 检查已有记录和资格。`allocateCPUs` 从可分配集合出发，考虑可复用 CPU，优先在拓扑提示范围内取；允许的路径下仍有缺口再从其余集合补齐。
2. [cpu_assignment.go](https://github.com/kubernetes/kubernetes/blob/v1.35.0/pkg/kubelet/cm/cpumanager/cpu_assignment.go) 的 `takeByTopologyNUMAPacked` 根据 Socket 和 NUMA 层级尝试拿完整拓扑单元，再考虑完整核、剩余线程等。启用跨域分布选项会走另一条选择路径。分配顺序不是简单取最小的 20 个编号。
3. 结果写入 CPU Manager 状态，独占集合从默认池中划出。[cpu_manager.go](https://github.com/kubernetes/kubernetes/blob/v1.35.0/pkg/kubelet/cm/cpumanager/cpu_manager.go) 的 `reconcileState` 周期性协调容器资源，必要时经运行时更新 CPU 集合。检查点、内核有效范围和应用自己的亲和性是三份不同证据。

例如 SMT2 主机中，20 个编号对应 10 对同胞可以满足整核约束；若只剩 9 对同胞加两个来自不同物理核的单线程，数量仍是 20，却凑不出第 10 个完整核。别把它与“设备不在同一域”混成一个故障。

## 5. 谁把范围缩小了：从策略查到 TID

### 5.1 固定实例身份

```bash
kubectl -n demo get pod infer-0 -o json |
  jq '{uid:.metadata.uid,node:.spec.nodeName,qos:.status.qosClass,
       spec:[.spec.containers[]|{name,resources}],
       live:[.status.containerStatuses[]?|{name,containerID,restartCount}]}'
kubectl -n demo describe pod infer-0
```

若只有 `Scheduled` 和 `TopologyAffinityError`，不要去找尚未启动的 Worker。记录同一 UID 的准入失败原因，按[节点绑定到拓扑准入](./16-从节点绑定到NUMA拓扑准入.md)区分资源碎片和设备位置。已运行才继续往下查。

### 5.2 读实际节点的配置

```bash
node=worker-a
kubectl get --raw "/api/v1/nodes/$node/proxy/configz" |
  jq '.kubeletconfig | {cpuManagerPolicy,cpuManagerPolicyOptions,
      reservedSystemCPUs,topologyManagerPolicy,topologyManagerScope,
      memoryManagerPolicy,reservedMemory,cpuCFSQuota}'
```

仅在已有相应授权的环境读取 [configz](https://kubernetes.io/docs/tasks/administer-cluster/kubelet-config-file/)，不为此额外授予节点代理权限。托管环境不开放时，请节点管理员确认实际启动参数、`--config` 指向的文件、配置覆盖目录和日志。只在默认路径 grep 不到字段，不能直接判定策略关闭。

### 5.3 在同一宿主机核对分配记录

```bash
pod_uid='example-uid'
name='model'
jq --arg u "$pod_uid" --arg n "$name" \
  '{policyName,defaultCpuSet,assigned:.entries[$u][$n]}' \
  /var/lib/kubelet/cpu_manager_state
lscpu -e=CPU,NODE,SOCKET,CORE
```

上面按常见的[容器级检查点结构](https://github.com/kubernetes/kubernetes/blob/v1.35.0/pkg/kubelet/cm/cpumanager/state/checkpoint.go)读取。路径依 kubelet 根目录而定，新版 Pod 级资源、其他状态版本要核对实际字段。条目为空先排除查错 UID、名字和状态格式。不要在线修改或删除检查点。

### 5.4 比较三种范围

假设另一台无 SMT 的示例机器上，域 0 为 CPU 0–47，0–3 已预留。读[目标容器所属 cgroup](./18-容器CPU请求与时间配额.md)，再用宿主机 PID 检查每条线程：

```bash
pid=4201
taskset -acp "$pid"
ps -L -p "$pid" -o pid,tid,psr,stat,comm
numastat -p "$pid"
```

| 证据 | 示例结果 | 能证明什么 |
|---|---|---|
| 检查点 | `static`，该 UID 下 model 为 `4-23` | kubelet 为容器记下了 20 个逻辑 CPU |
| 有效 cpuset | `4-23` | 该层允许的 CPU 与记录一致 |
| TID 4201 / 4207 | `4-13` / `14-23` | 线程可运行集合更窄，还需查应用、运行库或继承的亲和性 |
| PSR | 7 / 17 | 最近落点符合各自范围，不能证明一整天没迁移 |

若记录是 `4-23` 而有效集合持续为 `0-191`，先排除读了 Pod 父组、容器重建或 PID 命名空间不一致，再查 kubelet 协调和运行时错误。若有效集合正确而主存多在其他域，转查首次触页、历史分配及内存策略。

**自检：** 看到两个线程分别固定在 CPU 7、17，能倒推出 kubelet 开了 `static` 吗？

**答案：** 不能。共享池里的程序也可以自己缩小亲和性。反过来，拿到独占集合的 80 个线程仍可在 20 个 CPU 内动态调度。下一步用[双卡推理案例](../../../projects/ai-cluster-internals/20-双卡推理的CPU与NUMA亲和性.md)判断是否值得进一步划分。
