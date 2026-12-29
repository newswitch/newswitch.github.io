---
title: "NUMA 内存局部性：CPU、内存、PCIe 设备之间的距离"
sidebar_label: "07. NUMA 内存局部性"
sidebar_position: 7
description: "解释 NUMA Node、First Touch、远端内存、自动平衡、CPU/内存绑定以及 GPU/NIC/NVMe 局部性。"
tags: [Linux, NUMA, First Touch, CPU Affinity, PCIe]
---

# NUMA 内存局部性：CPU、内存、PCIe 设备之间的距离

NUMA 系统中所有 CPU 通常都能访问全部系统内存，但访问本地内存和经 Socket 互连访问远端内存的延迟、带宽和互连成本不同。NUMA 是性能距离，不是默认的访问禁止边界。

## 1. 一个双路模型

```text
NUMA Node 0                         NUMA Node 1
CPU Socket 0 ─ 本地内存 0          CPU Socket 1 ─ 本地内存 1
      │                                   │
      ├─ PCIe：GPU0/NIC0/NVMe0            ├─ PCIe：GPU1/NIC1/NVMe1
      └──────── Socket Interconnect ───────┘
```

CPU0 访问内存1不需要“由 CPU1 执行复制”，请求可通过处理器互连到远端内存控制器；但会占用互连并具有不同延迟。设备到远端内存的 DMA 路径同样受主板拓扑和 IOMMU 影响。

## 2. First Touch

Linux 默认策略下，匿名页常在第一次真正触页的 CPU 所在 Node 分配，而不是 malloc 调用时决定。这使并行初始化方式直接影响页面分布：

- 主线程在 Node0 清零全部数组，随后 Node1 线程访问，会形成远端访问。
- 各工作线程在将来运行的 CPU 上初始化自己的分片，更可能获得本地页。

这也是“先分配再绑核”和“先绑核再触页”结果可能不同的原因。

## 3. NUMA Policy

常见策略包括默认、本地优先、绑定指定 Node、跨 Node interleave、preferred 等。策略既可作用于进程，也可作用于一段内存映射；cpuset 还会限制允许的 memory nodes。

```bash
numactl --hardware
numactl --show
taskset -pc <PID>
grep -E 'Cpus_allowed_list|Mems_allowed_list' /proc/<PID>/status
head -20 /proc/<PID>/numa_maps
```

绑 CPU 不自动等于绑定内存，必须同时检查 `Mems_allowed_list` 和页面实际分布。

## 4. 自动 NUMA 平衡

内核可以通过采样访问和 NUMA hinting fault 识别远端访问，再迁移页面或任务以改善局部性。它有扫描和迁移成本，也可能与应用自身绑核、JVM/数据库策略冲突。

不能看到 `numa_miss` 就直接关闭自动平衡；先确认工作集、任务迁移、设备拓扑和业务效果。

## 5. 观察统计

```bash
numastat
numastat -p 4210  # 示例 PID，按实际替换
cat /sys/devices/system/node/node*/meminfo
lscpu -e=CPU,NODE,SOCKET,CORE,ONLINE
```

示例概念：

```text
                           Node 0       Node 1
Numa_Hit                 9123456      8876543
Numa_Miss                    120          980
Other_Node                    980          120
```

这些是累计计数，需采样增量。不同内核字段含义和统计实现可能变化，应用级远端访问最好结合硬件 PMU 和基准验证。

### 5.1 线程能去哪、内存住在哪、访问发生在哪

假设在目标进程可见的 Linux 环境中，已经确认 PID 为 4210：

```bash
grep -E '^(Cpus_allowed_list|Mems_allowed_list):' /proc/4210/status
grep -H '^Cpus_allowed_list:' /proc/4210/task/*/status | head -n 8
head -n 5 /proc/4210/numa_maps
```

```text
# 只摘取目标映射和相关字段
Cpus_allowed_list:  0-3
Mems_allowed_list:  0-1
7f0000000000 default anon=1024 dirty=1024 N0=256 N1=768 kernelpagesize_kB=4
```

主线程允许用逻辑 CPU 0–3，不能先假定它们都属于 NUMA 0，要用 `lscpu` 对照。不同线程可以有不同亲和性，第二条命令也只抽查了前几条。允许从两个域分配内存，不代表实际各占一半。

[这段虚拟地址映射](https://man7.org/linux/man-pages/man5/proc_pid_numa_maps.5.html)目前有 256 页在域 0、768 页在域 1，按示例的 4 KiB 页换算为 1 MiB 和 3 MiB。即使线程都在域 0，仍不能说“75% 的读写是远端访问”：如果它反复读的热点只有域 0 的那 1 MiB，访问比例就完全不同。

容器场景还要从 `/proc/4210/cgroup` 定位对应的 cgroup。在 [cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html) 中区分配置值和 `cpuset.cpus.effective`、`cpuset.mems.effective`。配置值为空可能表示继承，进程自己的亲和性还可以进一步收窄。详见[从节点绑定到 NUMA 拓扑准入](../../../../cloud-native/kubernetes/scheduling/16-从节点绑定到NUMA拓扑准入.md)。

## 6. GPU/NIC/NVMe 的局部性

一个设备通常挂在某个 CPU Socket 的 PCIe Root Complex 下。CPU 线程、主机内存、GPU 和 NIC 位于同一 NUMA Node，往往能减少跨 Socket 路径；但 GPU 间可能另有 NVLink/NVSwitch，NIC 也可能通过 GPUDirect RDMA 访问设备内存，真实路径必须结合拓扑。

优化顺序：

1. 读 `lspci -tv`、`nvidia-smi topo -m`、`lstopo` 等确认拓扑。
2. 识别数据真正生产和消费的位置。
3. 同时规划 CPU、内存、IRQ、NIC/GPU 亲和性。
4. 对比吞吐、尾延迟、远端访问和互连带宽。

## 7. 练习与答案

**问题：任务在 Node0 CPU 上运行，内存一定来自 Node0 吗？**

答案：不一定。页面可能由其他 CPU 首次触页、被共享、被迁移，或受 mempolicy/cpuset 限制。

**问题：不同 NUMA Node 之间传数据是否必须由另一颗 CPU 执行复制？**

答案：不是。CPU 或设备可通过 Socket 互连访问远端内存控制器；远端 CPU 不必运行一段“转发代码”，但互连、缓存一致性和内存控制器会参与。

下一篇：[cgroup 内存与 OOM](./08-cgroup内存与OOM.md)
