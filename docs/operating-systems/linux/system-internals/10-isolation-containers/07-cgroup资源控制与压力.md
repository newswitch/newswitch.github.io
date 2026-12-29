---
title: "cgroup 的 CPU、内存、IO 与 PID 控制：限制值如何变成运行时行为"
sidebar_label: "07. cgroup 资源控制与压力"
sidebar_position: 7
description: "串联 cpu.max/weight、memory.high/max、io.max/weight、pids.max 和 PSI 的行为与排障。"
tags: [Linux, cgroup v2, CPU Throttling, Memory High, PSI]
---

# cgroup 的 CPU、内存、IO 与 PID 控制：限制值如何变成运行时行为

cgroup 参数并不都表示硬上限。weight 用于竞争时的相对份额，max 通常是上限，high 常用于节流/回收压力；必须理解每个控制器的反馈方式。

## 1. CPU

| 文件 | 作用 |
|---|---|
| `cpu.weight` | 有竞争时的相对份额 |
| `cpu.max` | quota/period 带宽上限，`max` 表示不设 quota |
| `cpu.stat` | usage、nr_periods、nr_throttled、throttled_usec 等 |
| `cpuset.cpus.effective` | 在祖先/在线状态约束后真正可用 CPU |

服务可在周期前半段耗尽 quota，后半段被 throttle，造成周期性 P99 尖峰；整机仍可能有空闲 CPU。

## 2. 内存

- `memory.current`：当前记账量。
- `memory.low/min`：回收保护程度。
- `memory.high`：超出后让分配路径承受回收/节流压力。
- `memory.max`：硬边界，无法回收时可触发 memcg OOM。
- `memory.events`：low/high/max/oom/oom_kill 事件。

`memory.current`、RSS、working set、应用 heap 是不同口径。

## 3. IO

`io.weight` 在同一底层设备有竞争时分配权重；`io.max` 可按 major:minor 限制 rbps/wbps/riops/wiops。Buffered IO 可能先进入 page cache，写回阶段才被底层设备控制，观测要覆盖回写和直接 IO。

## 4. PID

`pids.max` 限制任务数量，达到后 fork/clone 返回 `EAGAIN`。线程也消耗 PID controller 计数，因此线程泄漏会表现为“无法创建进程”。

## 5. PSI

```bash
cat /sys/fs/cgroup/<path>/cpu.pressure
cat /sys/fs/cgroup/<path>/memory.pressure
cat /sys/fs/cgroup/<path>/io.pressure
```

PSI `some` 表示至少有任务因该资源停顿，`full` 描述所有非空闲任务同时停顿的情形。注意[内核统计口径](https://docs.kernel.org/accounting/psi.html)：系统级 CPU 的 `full` 没有定义，兼容输出可为零，不能由此否定某个 cgroup 的 CPU 压力。`avg10` 等是时间占比，`total` 是累计微秒，都不是容量利用率。

## 6. 统一现场

```bash
cat /proc/<PID>/cgroup
cg=/sys/fs/cgroup/<resolved-path>
cat "$cg"/{cpu.stat,memory.current,memory.events,pids.current,pids.events} 2>/dev/null
```

真实路径要从 `/proc/PID/cgroup` 与 mountinfo 解析，容器内可能经过 cgroup Namespace 相对化。

### 6.1 Docker 的参数怎样变成内核行为

容器里运行的仍是宿主机内核调度的任务。PID Namespace 改变它看见的进程编号；cgroup 决定一组任务一起花掉多少预算。两个容器都可以有一个看起来叫 PID 1 的进程，但属于不同控制组。

```text
Docker CLI 的资源参数 → Docker Engine 保存容器配置
  → 运行时接收 OCI 资源要求
  → 通过 systemd 或 cgroupfs 建立层级、设置约束、归入任务
  → 内核调度、分配内存、创建线程、提交 I/O 时分别执行相应控制
```

这是职责分工，不是固定的系统调用顺序。容器启动后派生的子任务通常继承所属组，不会每次 fork 就再领到一份 CPU 额度。容器退出后，运行时回收组；重建同名容器后，新计数不接着旧实例累加。

下面是一份**参数片段**，不必启动容器。假定宿主允许使用 CPU 2 和 3，并支持相应的控制器及交换记账。

```text
--cpus=1.5 --cpuset-cpus=2,3 --memory=512m --memory-swap=768m --pids-limit=128
```

| 意图 | v1 常见接口 | v2 常见接口 | 怎么解释 |
|---|---|---|---|
| 1.5 个 CPU 的时间 | `cpu.cfs_quota_us` 和 `cpu.cfs_period_us` | `cpu.max` | 假设周期 100000 μs，预算 150000 μs，由组内任务合用 |
| 在哪些 CPU 跑 | `cpuset.cpus` | `cpuset.cpus`、`cpuset.cpus.effective` | CPU 2、3 可以参与，不等于被独占 |
| 竞争时分多少 | `cpu.shares` | `cpu.weight` | 相对权重，两个接口量纲不同，不能原值照搬 |
| 内存上限 | `memory.limit_in_bytes` | `memory.max` | 512 MiB，即 536870912 字节 |
| 内存与交换合计 | `memory.memsw.limit_in_bytes` | 内存、交换分开，另看 `memory.swap.max` | Docker 的 768 MiB 含内存；v2 这里的交换上限是 256 MiB |
| 创建任务 | `pids.max` | `pids.max` | 128 是任务上限；线程也计数 |
| 块设备读限速 | `blkio.throttle.read_bps_device` | `io.max` 中的 `rbps` | 要核对实际块设备和缓存路径，不能据此保证对象存储网络吞吐 |

v1 的控制器可以分属不同树，也能合挂；v2 的统一层级仍要看祖先是否向下开放控制器。v1 的 `tasks` 面向线程，而 `cgroup.procs` 在 v1 也存在；v2 普通 domain 按进程组织，另有 threaded 子树及 `cgroup.threads`。不要把版本差异简化成重命名。

### 6.2 同一个容器，怎样核实配置、生效值和实际压力

在运行该容器的 Linux 主机上，使用有权限的本地 Docker 上下文。远程 Docker 客户端看到的 PID 不属于客户端机器。只查询必要字段，不导出应用环境变量。

```bash
docker info --format '{{.CgroupDriver}} {{.CgroupVersion}}'
docker inspect --format '{{.Id}} {{.State.Pid}} {{.HostConfig.NanoCpus}} {{.HostConfig.Memory}} {{.HostConfig.MemorySwap}}' demo
```

```text
systemd 2
容器ID略  12345  1500000000  536870912  805306368
```

`NanoCpus` 是十亿分之一个 CPU 为单位的配置表达，不是已经消耗的纳秒。若使用的是另外指定的 quota/period 字段，也要检查对应配置。先确认 PID 非零且容器未重启，再在主机上查：

```bash
pid=12345
cat "/proc/$pid/cgroup"
findmnt -t cgroup,cgroup2 -o TARGET,FSTYPE,FSROOT,OPTIONS
```

- 看到 `0::/system.slice/docker-….scope`：若 cgroup2 挂载点是 `/sys/fs/cgroup`、挂载根为 `/`，拼接完整相对路径即得到要查的目录。用实际路径替换上节的 `cg`。
- 看到 `5:memory:/jobs/demo`：若 memory 控制器挂载点为 `/sys/fs/cgroup/memory`、根为 `/`，则读取 `/sys/fs/cgroup/memory/jobs/demo/memory.usage_in_bytes`。CPU 要按 CPU 那一行重新解析。v1 这个内存读数为优化记账允许近似，并非进程 RSS 之和。
- 容器里只见 `0::/`：可能是 cgroup 命名空间的相对视图。回到主机从目标 PID 查，不能由这个斜杠推断无限制。

### 6.3 机器还有空闲，容器为什么被限速

```text
cpu.max                 150000 100000
cpuset.cpus.effective   2-3
cpu.stat，前后间隔 10 秒：
                         usage_usec     nr_periods   nr_throttled
开始                       30000000            200             10
结束                       44600000            300             92
```

两个满负荷线程理想情况下同时跑 75 ms 就用完 150 ms 的组预算，之后可能要等下一个周期。样本平均使用 `14.6 / 10 = 1.46` 个 CPU；100 个记账周期中有 82 个出现节流。**不是 82% 的墙钟时间被暂停**。还要查祖先的 `cpu.max`、线程并行度和 P99 是否同步变化。

同理，叶子组 `memory.max=max` 而父组有限，兄弟容器也可能消耗同一笔预算。`--memory-swap` 与 `--memory` 相等表示在支持控制时不给额外交换额度，而设置得更大也不会凭空创建主机交换空间。

延伸：[层级与委派](./06-cgroup-v2层级控制器与委派.md) · [从 Kubernetes 容器定位到主机 PID](../../../../projects/ai-cluster-internals/03-从主机到容器进程.md) · [Docker 资源约束](https://docs.docker.com/engine/containers/resource_constraints/) · [Docker 运行指标与路径](https://docs.docker.com/engine/containers/runmetrics/) · [Linux cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html)。

## 7. 练习与答案

**问题：`memory.high` 事件增长但没有 OOM，是否没有影响？**

答案：有影响。分配者可能在直接回收中停顿并产生延迟；应结合 memory PSI、reclaim 和业务 P99。

**问题：提高 `cpu.weight` 能突破 `cpu.max` 吗？**

答案：不能。weight 分配竞争份额，max 是独立带宽上限。

下一篇：[OCI 镜像、Bundle 与容器创建链路](./08-OCI镜像-Bundle与容器创建链路.md)
