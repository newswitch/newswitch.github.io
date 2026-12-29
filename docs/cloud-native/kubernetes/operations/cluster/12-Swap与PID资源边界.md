---
title: "容器还有空闲内存，为什么启动线程失败或突然变慢"
sidebar_label: "12. Swap 与 PID 资源边界"
sidebar_position: 12
description: "从 Linux cgroup v2 的换页、内存压力和任务数判断，区分节点策略、线程上限与应用负载。"
tags: [Kubernetes, cgroup v2, Swap, PID]
---

# 容器还有空闲内存，为什么启动线程失败或突然变慢

同一个批处理程序，迁移节点后出现两种现象：一批速度稳定但偶尔无法创建线程，另一批线程数正常却周期性停顿。仅看容器 CPU 和内存使用百分比，会漏掉两类独立的约束。

## 1. 宿主机有 Swap 不代表 Pod 可以用

Swap 是内核把一部分暂时不活跃的内存页换出到交换空间的机制。以磁盘上的交换区为例，进程仍按原虚拟地址访问；一旦再次访问的页不在内存里，就可能触发缺页并等待读回。批处理任务可能用这些等待换来更大的运行余地，延迟敏感服务却可能因一次集中读回而出现长尾。它既不会增大物理内存，也不是额外的 GPU 显存。

### 1.1 从节点开机到容器拿到额度

这条链上有四个独立的问题：

1. **主机能不能换页？** Linux 要有活动的交换设备或文件。在磁盘实现中，需考虑交换介质、加密和与业务 I/O 的竞争。`swapon --show` 描述的是主机，不会列出每个容器的权限。
2. **kubelet 愿不愿意在这台机器上启动？** 默认的 `failSwapOn: true` 会在检测到启用 Swap 时拒绝启动。设为 `false` 只是允许继续启动，不会帮主机创建交换区，也不自动允许 Pod 使用。
3. **给谁、给多少？** kubelet 按 `memorySwap.swapBehavior`、工作负载声明与资格计算。普通 Linux cgroup v2 环境中读下面两段就能理解默认路径；显式上限单独见 §1.3。
4. **内核实际上执行了什么？** kubelet 经 CRI 交给运行时落实容器配置。在[统一控制组层级](../../../containers/interfaces/02-容器运行时接口-CRI.md)中，`memory.swap.max` 表示这一层的上限，`memory.swap.current` 表示已使用量。上级控制组也能限制下级。

以下只展示两项目标配置，不能用它覆盖完整 kubelet 配置。在托管集群还要查节点池策略与实际运行的 kubelet，不能把修改模板当作所有节点已生效。

```yaml
failSwapOn: false
memorySwap:
  swapBehavior: LimitedSwap
```

若把第二项换成默认值 `NoSwap`，kubelet 可以运行，主机上的系统服务也可以换页，而 Kubernetes 管理的工作负载不使用 Swap。不要据此推断主机的 Swap 用量一定是零。

### 1.2 同一台机器、同样的请求，为什么一个是 1 GiB，另一个是零

先限定条件：Linux cgroup v2、`LimitedSwap`、普通优先级、每个 Pod 只有一个容器，不设 Pod 级资源和显式 Swap 上限。主机物理内存 128 GiB，可供 Pod 使用的交换空间 16 GiB。三个容器的 CPU 请求和上限均为 500m 和 1 核，因两者不相等，三个 Pod 都是 Burstable。

| Pod | 内存请求 / 上限 | 容器 `memory.swap.max` 示意值 | 原因 |
|---|---|---:|---|
| batch-a | 8 GiB / 12 GiB | `1073741824` | 按请求占比得到 1 GiB |
| batch-b | 8 GiB / 8 GiB | `0` | 此容器的内存请求等于上限，退出自动分配 |
| batch-c | 4 GiB / 12 GiB | `536870912` | 上限和 A 相同，却只能得到 512 MiB |

自动分配先看资格，再用 `容器内存请求 ÷ 节点物理内存 × 可供 Pod 使用的交换空间`。A 是 `8 ÷ 128 × 16 = 1 GiB`；B 连计算的前提都不满足。分母不是 Allocatable，也不是当前空闲内存。默认自动分配不覆盖 Guaranteed、BestEffort 和关键高优先级 Pod。取值应以准入后保存的 Pod 为准，不能只看提交前的模板。

如果改为声明 Pod 级 CPU 或内存资源，还要先检查 Pod 的有效内存请求、上限和资格。符合条件时，父级按有效内存请求（不含 Pod overhead）计算总额度。此时某个子组显示 `max`，可能只是允许共享父级余额。例如父级上限 1 GiB，其他容器已用 768 MiB，假设没有释放、没有其他约束，剩余可用至多 256 MiB。

调度器不会把这 16 GiB 直接加到节点内存上参与放置。申请不下的 Pod 仍可能 Pending；已有 Swap 额度的容器也仍然可能 OOM。

### 1.3 显式设置上限的版本边界

[Linux 节点 Swap 策略](https://kubernetes.io/docs/reference/node/swap-behavior/)中的 `WorkloadControlledSwap` 与一般的节点 Swap 支持不是同一件事。**在 Kubernetes v1.38，工作负载显式设置 Swap 上限仍为默认关闭的 Alpha 功能。** 下表只讨论相关组件（包括 API Server、目标 kubelet）已开启相应特性、主机具备执行条件、没有额外父级限制的情况。

| 节点策略 | Pod 和容器都没写 Swap 上限 | 容器明确设置 512 MiB 上限 |
|---|---|---|
| `NoSwap` | 不可用 | 仍不可用，查 `SwapLimitNotEnforced` 警告 |
| `LimitedSwap` | 按 §1.2 自动计算 | 采用显式上限，不再套用自动计算公式 |
| `WorkloadControlledSwap` | 不可用 | 最多 512 MiB |

容器字段是 `spec.containers[].resources.limits.swap`，Pod 总上限是 `spec.resources.limits.swap`。显式设置为零与省略并不等价。若容器自己申报，查 `status.containerStatuses[].resources.limits.swap`；若继承 Pod 额度，容器状态中可能没有独立读数，要查 `status.resources.limits.swap` 和父级控制组。

例如某实例正在使用 700 MiB Swap，现在申请把上限降到 512 MiB。在这版显式调整路径上，可能暂时看到 `PodResizeInProgress`、原因 `Error` 和 `ResizeError` 事件。先对齐现有用量与目标值；kubelet 会等待用量降到新上限以下再重试，不表示立刻强行把这些页读回。联读[原地调整与状态字段](../../pods-workloads/12-原地调整资源与生效验证.md)。

## 2. 先从宿主机找到正确的控制组

在宿主机的初始 cgroup 命名空间中只读检查。下面假设统一层级挂载在 `/sys/fs/cgroup`，已通过容器运行时核实业务容器主进程的宿主机 PID。示例 12345 不能直接照用。

```bash
swapon --show
vmstat 1 5
cat /proc/pressure/memory
pid=12345
rel=$(awk -F: '$1=="0" {print $3}' "/proc/$pid/cgroup")
if [ -n "$rel" ] && [ "$rel" != / ]; then
  cg="/sys/fs/cgroup$rel"
  for dir in "$cg" "$(dirname "$cg")"; do
    printf '%s\n' "$dir"
    for field in memory.current memory.swap.current memory.swap.max memory.events memory.pressure pids.current pids.max pids.events; do
      printf '%s: ' "$field"
      cat "$dir/$field"
    done
    grep '^pgmajfault ' "$dir/memory.stat"
  done
fi
```

对照之前确认的 UID 与容器 ID，看父目录是否就是目标 Pod。若应用内部又创建了子组，继续沿路径往上查。控制器未启用、读数不可用和读到 0 要分开记录。

### 2.1 容量、额度、占用和换页速率

在支持相应版本的管理终端和指标链路下，可以从集群侧交叉检查：

```bash
kubectl get node worker-a -o jsonpath='{.status.nodeInfo.swap.capacity}{"\n"}'
kubectl top nodes --show-swap
kubectl -n demo top pods --show-swap
```

| 想知道什么 | 读哪个值 | 容易误读的地方 |
|---|---|---|
| 节点一共配置了多少 | Node 的 `swap.capacity`，或 cAdvisor 的 `machine_swap_bytes` | 不是可供 Pod 使用的保证值。容量字段缺失要回主机确认 |
| 这个容器最多能用多少 | kubelet `/metrics/resource` 的 `container_swap_limit_bytes` 与控制组上限 | 别漏掉父级的共享上限 |
| 现在还占多少 | 同一接口的 `container_swap_usage_bytes`、`node_swap_usage_bytes` | 节点含系统进程，不能要求它等于业务容器之和 |
| 这段时间是否有换入换出 | 主机 `vmstat` 的 `si/so`，跳过首行启动以来均值 | 它是全机速率，不能给某个 Pod 定责 |

### 2.2 同为 512 MiB，哪个窗口更值得追查

假设对 batch-a 取两个各 30 秒的窗口，用窗口首尾读数算增量，并确认容器没有重建。`memory.pressure` 的 `some total` 是至少部分任务受内存压力而停顿的累计微秒数。

| 观察项 | 窗口一 | 窗口二 |
|---|---:|---:|
| 容器 Swap 首尾占用 | 512 → 512 MiB | 512 → 512 MiB |
| 主机 `si/so` | 接近零 | 多个采样间隔持续非零 |
| 容器 `pgmajfault` 增量 | 0 | 420 |
| 容器 `some total` 增量 | 3000 µs | 3000000 µs |
| 请求 P99 | 40 ms | 420 ms |

**问题：** 窗口二能否认定是 batch-a 频繁换页导致请求变慢？

**答案：** 它更值得追查，但还不能定因。第二个窗口内约有 `3 ÷ 30 = 10%` 的时间至少部分任务因内存压力停顿；不等于每个请求都慢了 10%。首尾占用相同也可能中间进出抵消。主缺页还可能来自映射文件读取；继续核对该容器的文件访问、交换设备延迟、同机其他负载和任务时间线。若停顿恰好出现在加载模型时，还要区分权重文件冷读与匿名页换入。

## 3. “只有十几个进程”也能触顶

Linux PID 控制器按内核任务记账，线程也占名额。示例中 Pod 的 `pids.max=512`，两个容器合计已用 510。若此刻没有线程退出，最多再创建两个，哪怕子容器显示 `max` 也要受祖先限制。节点 kubelet 的 `podPidsLimit` 和节点整体 PIDPressure 不是一个指标。

**问题：** 创建线程报 Resource temporarily unavailable，如何把猜测变成证据？

**答案：** 对齐报错时点，比较目标及祖先的 `pids.current`、`pids.max` 和 `pids.events` 中 max 计数的增量。若无相符变化，再核对进程资源限制、系统线程上限和内存。只看一次快照可能错过已经退出的线程峰值。

[Swap 策略](https://kubernetes.io/docs/concepts/cluster-administration/swap-memory-management/) · [PID 限制](https://kubernetes.io/docs/concepts/policy/pid-limiting/) · [内核控制组计数](https://docs.kernel.org/admin-guide/cgroup-v2.html)
