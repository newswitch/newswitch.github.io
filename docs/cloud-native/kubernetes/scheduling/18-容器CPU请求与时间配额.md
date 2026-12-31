---
title: "容器申请 20 CPU，为什么能在 192 个逻辑 CPU 上运行"
sidebar_label: "18. 容器 CPU 请求与时间配额"
sidebar_position: 18
description: "从一份 Pod YAML 追到 CRI 与 cgroup，计算 CPU 预算，区分权重、节流、允许范围和线程实际落点。"
tags: [Kubernetes, CPU, cgroup, CFS, cpuset]
---

# 容器申请 20 CPU，为什么能在 192 个逻辑 CPU 上运行

同一个推理容器里，平台显示“20 CPU”，Linux 列出 192 个逻辑 CPU，两个 Worker 一共创建了 80 个线程。哪个数字错了？

三个都可能对。**20 是一段时间内能消耗多少 CPU 时间，192 是这个例子中可供选择的位置数，80 是需要调度的线程总数。** 等待网络或设备完成的线程还可能在睡眠。下面从这三个数追到内核，最后判断推理变慢时应先查配额还是查绑核。

## 1. 调度器先给哪台机器记账

下面是一个单容器 Pod 的资源片段。暂不计 Init、边车、Pod 开销和 Pod 级预算，假设 Linux 普通公平调度、kubelet 启用了 CPU 带宽限制、没有静态独占分配。

```yaml
resources:
  requests:
    cpu: "20"
    memory: 32Gi
  limits:
    cpu: "20"
    memory: 32Gi
```

在启用 SMT 的机器上，一个 Kubernetes CPU 单位通常对应一个逻辑 CPU 的计算时间，不是完整物理核，也不承诺每秒执行多少条指令。`20000m` 等于 `20`；`20m` 只有 0.02 CPU。

假设 A、B 两台机器各有 192 个逻辑 CPU，扣除系统等预留后可分配 188 CPU。只看 CPU 这一项：

| 节点 | 其他 Pod 已占请求 | 剩余可承诺 | 此刻实测忙碌 | 能否接下 20 CPU 的请求 |
|---|---:|---:|---:|---|
| A | 172 | 16 | 30 | 不能，空闲不等于还能承诺 |
| B | 160 | 28 | 100 | 通过 CPU 数量过滤，还要看内存、设备等条件 |

普通调度器选中 B，并不会同时给出“线程 94 使用 CPU 24”的决定。若配置改为请求 4、上限 20，A 也能通过这一项检查；它在有余量时能用到 20，争用时得到的相对权重却变小了。只写 limit 也不能想当然地按零请求计算，要看准入后的 Pod。

## 2. 从 YAML 追到内核的三个开关

```mermaid
flowchart TD
  P["Pod 生效的 resources"] --> S["调度器按 requests 过滤节点"]
  S --> K["节点上的 kubelet"]
  K --> W["请求量 → 相对权重"]
  K --> Q["上限 → 周期与时间预算"]
  K --> C["CPU Manager → 共享或独占范围"]
  W --> R["CRI / 容器运行时"]
  Q --> R
  C --> R
  R --> G["Linux cgroup：权重、带宽、允许集合"]
  G --> T["调度器在允许范围内安排可运行线程"]
```

以 [kubelet 的 Linux 资源转换](https://github.com/kubernetes/kubernetes/blob/v1.34.0/pkg/kubelet/kuberuntime/kuberuntime_container_linux.go)为例，`calculateLinuxResources` 把请求转换为 `CpuShares`；在启用配额时按上限和周期计算 `CpuQuota`、`CpuPeriod`。运行时再把 CRI 中的资源设置落实到对应版本的控制组。独占 CPU 的策略路径还会维护 CPU 集合，某些配置可以不对独占容器实施带宽限制。不要从 YAML 倒推出所有文件的值。

| 问题 | cgroup v1 | cgroup v2 |
|---|---|---|
| 发生竞争时，和同级组怎么分 | `cpu.shares` | `cpu.weight`，数值刻度不同 |
| 每周期最多消耗多少执行时间 | `cpu.cfs_quota_us`、`cpu.cfs_period_us` | `cpu.max` 的第一、第二列 |
| 可以在哪些 CPU 上运行 | `cpuset.cpus`，另核实有效集合 | `cpuset.cpus.effective` |
| 允许从哪些节点分配主存 | `cpuset.mems`，另核实有效集合 | `cpuset.mems.effective` |
| 是否因为配额而暂停 | `cpu.stat`，`throttled_time` 单位 ns | `cpu.stat`，`throttled_usec` 单位 µs |

权重只在竞争中才显出差异。两个同级组都持续有工作、只能争用同一个逻辑 CPU、没有其他限制，权重为 1:3 时，长窗口大致按 1:3 分享。第二组睡眠，第一组不必空等自己那四分之一。反过来，**即便旁边有空闲核，已经耗尽的组配额也不会因此自动变大。**

## 3. 把 2000000 微秒放回时间轴

```text
cpu.cfs_quota_us  = 2000000
cpu.cfs_period_us = 100000
cpuset.cpus       = 0-191
Mems_allowed_list = 0-3
```

前三项是本例 v1 控制组配置，最后一项来自所查线程的 `/proc` 状态，不能当成同一份配置文件。时间预算换成 v2 是 `cpu.max = 2000000 100000`。

```text
100000 µs = 100 ms 墙钟时间
2000000 µs = 2000 ms 各 CPU 上消耗的执行时间之和
2000 / 100 = 20 CPU 等效上限
```

假设周期刚补满、没有额外突发预算、父组不限、线程一直有计算可做、能占到足够多的逻辑 CPU：

| 同时执行的线程数 | 100 ms 内会发生什么 | 对后来请求的影响 |
|---:|---|---|
| 8 | 持续执行 100 ms，只花掉 800 ms | 本周期还有预算，不代表能把串行代码并行化 |
| 20 | 连续执行约 100 ms，花掉 2000 ms | 接近用完一个周期 |
| 40 | 约 50 ms 就花掉 2000 ms | 之后有工作也可能需要等下一周期 |
| 80 | 理想化约 25 ms 耗尽 | 峰值并行更高，剩余等待窗口也更长 |

如果第 60 ms 到达一个只需 1 ms CPU 时间的请求，第三种情形下，即使它唤醒在一个空闲 CPU 上，也可能先等约 40 ms。请求变慢的原因是**同组其他线程提前花掉了时间**，并不要求单个线程很忙。

实际内核按需向各 CPU 的本地运行队列发放时间片，存在分片、残留和可选突发机制。上述数字是预算推演，不是逐毫秒执行保证。参见 [Linux 带宽控制](https://docs.kernel.org/scheduler/sched-bwc.html)。

## 4. 不要在错误的控制组里算配额

先在有读取权限的环境确认目标容器的实际规格。下例的命名空间、Pod、进程编号和输出均为教学示例。

```bash
kubectl get pod infer-0 -n demo -o json |
  jq '{uid:.metadata.uid,node:.spec.nodeName,qos:.status.qosClass,
       containers:[.spec.containers[] | {name,resources}]}'
```

接下来在宿主机上用**该容器里 Worker 的宿主机 PID**。若用容器里的 PID 到宿主机查，有可能命中毫无关系的进程。

```bash
pid=4201
cat "/proc/$pid/cgroup"
findmnt -rn -t cgroup,cgroup2 -o TARGET,FSROOT,OPTIONS
grep -E '^(Cpus_allowed_list|Mems_allowed_list):' "/proc/$pid/status"
```

例如看到 `0::/workloads/infer/worker`，v2 挂载点为 `/sys/fs/cgroup`、挂载根为 `/`，才按下面的路径读。示例把租户、Pod 和容器路径简化了；实际可能是带 UID 的 systemd scope。

```bash
cg=/sys/fs/cgroup/workloads/infer/worker
cat "$cg/cpu.max" "$cg/cpu.weight"
cat "$cg/cpuset.cpus.effective" "$cg/cpuset.mems.effective"
for sample in 1 2; do
  date +%T
  grep -E '^(usage_usec|nr_periods|nr_throttled|throttled_usec) ' "$cg/cpu.stat"
  if [ "$sample" = 1 ]; then sleep 10; fi
done
```

v1 按 `/proc/$pid/cgroup` 中的 `cpu,cpuacct` 和 `cpuset` 两行分别定位，例如挂载根均为 `/`、组内路径都为 `/workloads/infer/worker` 时：

```bash
cpu=/sys/fs/cgroup/cpu,cpuacct/workloads/infer/worker
setdir=/sys/fs/cgroup/cpuset/workloads/infer/worker
cat "$cpu/cpu.cfs_quota_us" "$cpu/cpu.cfs_period_us" "$cpu/cpu.stat"
cat "$setdir/cpuset.cpus" "$setdir/cpuset.mems"
```

若挂载根只暴露子树，不能把挂载点与完整路径直接相加。沿着宿主机层级向上查到 Pod、上级组：本级 v1 配额为 `-1` 或 v2 为 `max` 只表示**此级**不限。父组若只有 12 CPU 预算，还要与兄弟组共享，就不能把子组的 20 CPU 全算作可用。

## 5. 两次采样，分开算平均使用和限流

| v2 字段 | 起点 | 10 秒后 | 能得到的结论 |
|---|---:|---:|---|
| `usage_usec` | 500000000 | 650000000 | 150 秒 CPU 时间 / 10 秒墙钟 = 平均 15 CPU |
| `nr_periods` | 2000 | 2100 | 计入了 100 个周期 |
| `nr_throttled` | 100 | 130 | 30 个周期出现限流 |
| `throttled_usec` | 800000 | 2100000 | 累计节流时间增加 1.3 秒 |

平均只用了 15 CPU，为什么还有 30 个周期被限流？举一个可成立的分布：30 个周期各用 2000 ms，另 70 个周期合计用 90000 ms，总和恰好 150000 ms。前面 30 个周期里工作集中在周期前半段，后面的余量也不能倒回去补救。

`30 / 100` 不是 30% 的请求失败，也不是少了 30% 的计算能力。节流时间可能跨 CPU 累计，不能除以请求数当作请求等待。前后实例、层级或计数器发生变化，或者周期增量为零，都不应直接套用比例。

**自检：** 两个 Worker 同属这个容器。一个只能用 CPU 0–9，另一个只能用 10–19，是不是内核保证各 10 CPU？

**答案：** 这里只看到了两个运行范围。没有额外子组预算时，它们和同组辅助线程仍然共用父级预算。任一 Worker 睡眠，另一方也不能越过自己的掩码去占用对方的 CPU。要限制每组用量和限制位置，需要分别设计。

继续读：[Linux 如何选 CPU](../../../operating-systems/linux/system-internals/03-process-scheduling/09-Linux如何为唤醒的线程选择CPU.md) · [独占分配与 NUMA 对齐验证](./19-CPU独占分配与NUMA对齐验证.md) · [用 P99 曲线验证配额假设](../../../sre/incidents/06-Kubernetes-CPU-CFS限流导致P99延迟飙升排查记录.md)。
