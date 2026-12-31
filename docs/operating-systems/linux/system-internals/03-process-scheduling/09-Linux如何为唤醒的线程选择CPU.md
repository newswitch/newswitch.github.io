---
title: "线程被唤醒后，Linux 怎样选中一颗 CPU"
sidebar_label: "09. Linux 如何为唤醒的线程选择 CPU"
sidebar_position: 9
description: "跟踪一次公平类任务唤醒，区分选核运行、队列等待、跨域迁移与 NUMA 页迁移，用线程级时间差验证猜测。"
tags: [Linux, 调度器, SMP, EEVDF, NUMA]
---

# 线程被唤醒后，Linux 怎样选中一颗 CPU

一次推理请求到达，网络线程唤醒等待输入的 Worker 线程。它昨天最后一次跑在 CPU 6，刚才却出现在 CPU 50。谁把它移过去了？为什么不坚持留在 GPU 旁边？

先把问题缩小到一次唤醒。本文讨论 Linux 6.12、SMP（多处理器）和普通公平类线程。实时调度类、特定厂商内核以及节能调度的分支可能不同。

## 1. 先选队列，再决定何时轮到它

每个逻辑 CPU 都有自己的运行队列 `rq`。线程睡在条件变量上时，空闲 CPU 再多也不会替它等到数据。数据就绪后，它成为可运行任务，才要解决两个问题：

- **放到哪里？** 找到允许它运行且合适的目标 CPU。
- **什么时候运行？** 它在那颗 CPU 上还要与其他任务竞争，所在组也要有预算。

假设网络线程在 CPU 50 唤醒刚才睡在 CPU 6 的线程，后者允许使用 `4-7,48-51`。即使 CPU 0 整整一秒都空闲，它也不在候选集合里。

```mermaid
flowchart TD
  W["事件到达：唤醒目标线程"] --> T["try_to_wake_up"]
  T --> A{"需要为睡眠任务重新选队列？"}
  A -->|"仍在队列等其他分支"| E["走对应快速路径"]
  A -->|"是"| B["select_task_rq：检查允许范围"]
  B --> C["公平类：比较原 CPU、唤醒者与空闲候选"]
  C --> D["ttwu_queue：提交到目标 CPU"]
  D --> F["本地排队、抢占检查与组预算约束"]
  F --> G["切换到目标线程"]
```

在 [core.c](https://github.com/torvalds/linux/blob/v6.12/kernel/sched/core.c) 搜索 `try_to_wake_up`。内核要先处理目标线程是否还在队列、是否正在另一颗 CPU 上退出执行等并发问题。只有需要选址的路径才进入 `select_task_rq`。若只允许一颗 CPU，候选已经基本确定；有多个选择时再看调度类。目标是远端 CPU 时，还可能先交给目标端处理唤醒，避免反复争用它的队列锁。

## 2. 候选中为什么有时选 6，有时选 50

沿 [fair.c 中的 select_task_rq_fair](https://github.com/torvalds/linux/blob/v6.12/kernel/sched/fair.c) 阅读。这里不存在一个每次遍历全机、把利用率最低的 CPU 排在第一位的总榜。

| 源码线索 | 它想节省什么 | 为什么不总选它 |
|---|---|---|
| `prev_cpu`，这里假设为 6 | 上次执行留下的缓存可能还热 | CPU 6 已经在跑长任务，等待可能比缓存收益大 |
| `wake_affine`，比较唤醒方和原位置 | 生产者与消费者刚刚交换数据，靠近可能更便宜 | 唤醒者可能同时唤醒大量不同任务；还要检查掩码和调度域 |
| `select_idle_sibling` | 在相关缓存范围内寻找可用的空闲位置 | 扫描有成本；空闲 SMT 线程的同胞可能正在占用核心资源 |
| `find_idlest_cpu` 等更宽的搜索路径 | 在允许均衡的域内寻找更轻的组和 CPU | 受事件、调度域标志与实现分支限制，不是每次唤醒都走 |

这些是**有条件的分支**，不是一定按表格顺序逐项打分。假如 6、50 处于不同的末级缓存域，不能把 50 当成 6 附近的空闲同胞。先确认两者的真实关系：

```bash
lscpu -e=CPU,NODE,SOCKET,CORE
cat /sys/devices/system/cpu/cpu6/topology/thread_siblings_list
grep -H . /sys/devices/system/cpu/cpu6/cache/index*/{level,type,shared_cpu_list}
```

最后一行使用 Bash 花括号展开。若同胞列表是 `6,102`，102 空闲不等于多了一个完整物理核。缓存要结合层级、类型和共享列表读，不能认为所有机器的 `index3` 必然就是末级缓存。

## 3. EEVDF 决定的是另一件事

线程进入目标队列后，先要看其他调度类和可运行性。对公平类实体，传统 CFS 用加权虚拟运行时间跟踪服务量；EEVDF 还考虑哪些实体没有超前获得服务，再在符合条件者中比较虚拟截止时间。这个截止时间是调度器内部的量，不是 HTTP 请求的超时时间。

假设两个同级实体 A、B 都符合条件，虚拟截止时间分别为 14、11，简化选择会倾向 B。若 B 此刻已经超前使用了公平份额，它可能暂不具备资格。开启组调度时还要逐层选择，容器组若被限流，线程自己的截止时间再早也不能绕过限制。详见 [EEVDF 文档](https://docs.kernel.org/scheduler/sched-eevdf.html)和[公平调度与实时调度](./07-CFS-EEVDF与实时调度.md)。

## 4. 为什么运行一段时间后又换了位置

**负载均衡。** [调度域](https://docs.kernel.org/scheduler/sched-domains.html)把 CPU 按拓扑分成有层次的组。周期均衡、某颗 CPU 即将空闲时的拉取等路径，都可能把合适的可运行任务移走。亲和性、负载差、缓存热度和迁移代价都可能阻止一次搬迁。线程睡下后在另一颗 CPU 上醒来，也是位置变化的来源。

**自动 NUMA 平衡。** 普通模式下，内核可对部分地址范围做采样，使后续访问触发提示性缺页，观察是哪个节点的 CPU 在访问哪些页，再评估迁移页或任务。这类缺页不等同于从磁盘读取。扫描、缺页和复制页也有成本，持续共享的数据不一定适合来回搬动。查看 `cat /proc/sys/kernel/numa_balancing` 只能了解系统模式，不能证明某页已迁移。详见 [内核 NUMA 平衡说明](https://docs.kernel.org/admin-guide/sysctl/kernel.html#numa-balancing)及[内存局部性](../04-memory-management/07-NUMA内存局部性.md)。

两套机制的观测对象不同。一个线程频繁读取域 1 的主存，而它服务的 NPU 靠近域 0。靠近数据可能减少 CPU 访存代价，却未必有利于下一次设备搬运。Linux 并不会仅凭这个线程属于某模型，就知道它应服务哪一张卡。

## 5. 读懂一个线程消失的 100 毫秒

先用 `ps -L` 找 TID；下例假设进程 4201、准备输入的线程 4207。PID、TID 必须在当前 PID 命名空间内对应同一个实例。

```bash
ps -L -p 4201 -o tid,psr,stat,comm
t=/proc/4201/task/4207
grep -E '^(Cpus_allowed_list|Mems_allowed_list):' "$t/status"
cat "$t/schedstat"
grep -E 'nr_migrations|nr_switches' "$t/sched"
```

```text
TID   PSR STAT COMMAND
4207   50 S    prepare
Cpus_allowed_list: 4-7,48-51
Mems_allowed_list: 0-1
```

`S` 表示采样时在可中断睡眠；50 是最近一次执行位置。它**此刻没有占用 CPU 50**。如果读的是 `/proc/self/status`，得到的是读取程序自己的信息。

假设调度统计可用，同一 TID 相隔约 100 ms 的 `schedstat` 读数如下，前两列为纳秒：

```text
             执行时间       就绪排队时间    执行时间片计数
起点        1000000000      200000000       80
终点        1012000000      263000000       84
差值          12000000       63000000        4
```

它实际执行约 12 ms，累计排队约 63 ms。重点查允许集合内是否有竞争，并同步查组的 `cpu.stat`。剩余约 25 ms 不能直接记到 NPU 头上：还可能是锁、定时器、I/O 或计数更新跨过了采样边界。若执行和排队都很短，才把注意力转向唤醒来源、阻塞调用和设备时间线。统计未开启、目标退出或 TID 被复用时，不解读差值。

## 6. 判断题

**两次 PSR 都是 6，能证明没有迁移吗？** 不能，中途可能离开又回来。结合相同线程的迁移计数增量；要知道每次从哪里到哪里，需要调度事件时间线。

**把容器限制在 4–7，会让已有主存都搬过去吗？** 不会。限制 CPU 位置、规定未来分配策略、迁移已驻留页是三件事。检查其他线程是否仍可运行、页落在哪里，再看[双卡推理中的实际影响](../../../../projects/ai-cluster-internals/20-双卡推理的CPU与NUMA亲和性.md)。

下一模块：[Linux 内存管理导读](../04-memory-management/00-Linux内存管理导读.md)
