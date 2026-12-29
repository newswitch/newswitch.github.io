---
title: "Pod 消失了：辨认节点压力驱逐、抢占与 OOM"
sidebar_label: "11. 节点压力驱逐与 OOM 辨别"
sidebar_position: 11
description: "沿 Pod UID、事件、容器退出与内核日志区分 kubelet 回收、调度抢占、维护驱逐和容器重启。"
tags: [Eviction, OOM, QoS, PDB]
---

# Pod 消失了：辨认节点压力驱逐、抢占与 OOM

应用在 14:00 中断，14:02 又有一个同名实例。先问两件事：Pod UID 变了吗？是整个 Pod 结束，还是其中的容器重新启动？`kubectl get pods` 只看当前行，容易把控制器创建的替代品当成故障现场。

## 1. 谁决定结束运行

| 发起方 | 典型信号 | 与 PDB 的关系 |
|---|---|---|
| 节点维护工具经 Eviction API | 驱逐申请、预算拒绝、节点已标记不可调度 | 正常路径检查预算 |
| 调度器抢占 | 高优先级 Pod 等待，被选中的低优先级 Pod 终止 | 尽力避免违反预算，并非硬保证 |
| kubelet 节点压力驱逐 | 旧 Pod 为 Failed，原因可能是 Evicted，消息包含短缺的资源 | 不受 PDB 保护 |
| Linux OOM 处理 | 内核记录杀进程，容器可能显示 OOMKilled | 不通过 Eviction API |

另有滚动发布、直接删除、节点失联后的污点驱逐等路径。不能仅从副本替换推断是哪一种。

## 2. 为什么内存占用最高的不一定先被驱逐

kubelet 根据可用内存、文件系统空间或 inode、PID 等信号评估压力。软阈值需考虑持续时间，硬阈值可快速触发。节点会按短缺资源尝试回收，例如清理未使用镜像；若不足以解除压力，才需要选 Pod。内存压力下，先看使用是否超过请求，再比较 Pod 优先级、相对请求的超用情况。

| Pod | 内存请求 | 使用量 | 优先级 |
|---|---:|---:|---:|
| A | 8 GiB | 7 GiB | 100 |
| B | 1 GiB | 3 GiB | 100 |
| C | 2 GiB | 4 GiB | 500 |

简化到这三份普通工作负载时，B 和 C 超用，B 的优先级低于 C，因而 B 排在前面。A 使用最多但未超请求。不能把这套内存排序直接套给 inode 或 PID 压力；也不能把 QoS 名称当成唯一排序键。

### 2.1 磁盘还剩 120 GiB，怎么会 DiskPressure

文件系统既要有数据块，也需要 inode 记录文件元数据。两百万个很小的日志分片可能先耗尽 inode。另一个常见误判是只查根目录，而运行时使用了独立文件系统。

```bash
kubectl describe node worker-a
# 以下在对应 Linux 节点，路径按实际 kubelet 和运行时配置替换
df -hT /var/lib/kubelet /var/log /var/lib/containerd
df -i /var/lib/kubelet /var/log /var/lib/containerd
findmnt -T /var/lib/containerd
```

```text
挂载点              可用字节折算   inode 使用率
/                   120 GiB       99.8%
/var/lib/containerd   80 GiB       42.0%
```

按[节点压力驱逐信号](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/)区分 nodefs、可选的 imagefs 与 containerfs。它们是 kubelet 看到的逻辑角色，不一定是三个不同分区。节点日志和磁盘型 emptyDir 通常在 nodefs；镜像只读层与容器可写层是否分开，取决于运行时布局和支持情况。内存型 emptyDir 则主要走内存计量。

本例先查根分区上的 inode 压力与 kubelet 同时段阈值事件。删除另一分区的镜像无法释放根分区 inode。还要区分单个 Pod 超过 `ephemeral-storage` 限额和整机越过驱逐阈值：前者不要求整机已经 DiskPressure，后者可能影响未超自身限额的 Pod。

### 2.2 昨天预拉的镜像，今天为什么又要下载

[节点上的镜像回收](https://kubernetes.io/docs/concepts/architecture/garbage-collection/#containers-images)与 API 对象的级联删除不同。kubelet 会周期性检查未使用镜像，常规镜像回收检查周期为五分钟。节点压力下还可能触发资源回收。对照[节点实际配置](https://kubernetes.io/docs/reference/config-api/kubelet-config.v1beta1/)，假设专用镜像文件系统共 200 GiB，当前使用 178 GiB：

```yaml
imageGCHighThresholdPercent: 85
imageGCLowThresholdPercent: 80
imageMinimumGCAge: 2m
imageMaximumGCAge: 24h
```

- 当前占用 89%，超过高水位。低水位对应 160 GiB，空间回收的目标约为 18 GiB，而不是只释放到 85%。高低水位之间留有间隔，可以减少刚回收就再次触发的情况。
- 按空间回收时，先排除仍在使用、过于新等不合格对象，再优先考虑较久未使用的镜像。预拉取任务已经退出，不等于一直持有运行引用。`imageMinimumGCAge` 不是给每次预热发一张长期保留凭证。
- 示例显式配置了最长闲置时间。在支持该特性的节点上，即使没达到高水位，长时间未用也可能触发清理。值为 `0s` 时禁用这条按最长闲置时间回收的规则。kubelet 重启会重置这项使用时间跟踪，不能按仓库的构建时间推算。

假设镜像 A 和 B 共享 9 GiB 底层，各自另有 1 GiB 独占层，B 正在使用。A 在清单里看起来有 10 GiB，即使去掉 A 的引用，共享部分仍被 B 需要。只算这些层，最多释放约 1 GiB。运行时的内容、快照和 [containerd Lease](https://github.com/containerd/containerd/blob/main/docs/garbage-collection.md) 还可能有其他引用。删除一条记录与文件系统释放空间不是同一时刻。

### 2.3 镜像回收失败会立刻驱逐 Pod 吗

不一定。镜像高低水位和[节点压力阈值](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/)是两套判断。继续上例：假设就这个分区而言，硬驱逐阈值是 `imagefs.available<10%`，当前可用约 11%。空间回收已经有理由发生，但这条驱逐条件还未满足。反过来，inode 信号可能更早越线。

```bash
kubectl describe node worker-c
# 以下在受影响节点，按事故窗口调整时间
crictl imagefsinfo
journalctl -u kubelet --since '30 minutes ago' --no-pager |
  grep -Ei 'ImageGCFailed|FreeDiskSpaceFailed|DiskPressure|eviction|garbage collect'
```

先对齐镜像文件系统的空间、inode 和回收日志，再查目标 Pod 的事件。若日志显示无法释放足够字节，检查是否主要为在用层、正在解包的快照或另一个文件系统上的日志；不要直接清空运行时数据目录。若错误只出现在新建副本，再看[本地镜像是否仍可复用](../../containers/images/05-从镜像拉取到容器启动与节点缓存.md)及冷拉取能否成功。

### 2.4 同两组 Pod，为什么换了磁盘布局就换了驱逐顺序

假设只有两个候选，优先级相同，各申请 1 GiB 临时存储、限制足够高，观察的是**字节**压力。没有单独拆分只读镜像和可写层，所有统计均完整：

| Pod | 本地临时卷和日志 | 容器可写层 | 合计 |
| --- | ---: | ---: | ---: |
| 甲：解压到容器根目录 | 2 GiB | 14 GiB | 16 GiB |
| 乙：在共享卷写分片 | 9 GiB | 2 GiB | 11 GiB |

- 单盘时，`nodefs` 承担三类数据。二者都超请求，甲的超出量更大。
- 运行时有独立 `imagefs`，节点盘 `nodefs` 紧张时，比较留在节点盘上的本地临时卷和日志，乙更大。
- 在上一布局下若换成 `imagefs` 紧张，先尝试回收未使用镜像。仍不足、需要驱逐时，可写层较大的甲又排在前面。

这是按[文件系统与驱逐排序规则](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/)推算的候选顺序，不能拿 Pod 的 CPU/内存 QoS 代替。先核对资源回收能否解除压力、是否超出对应请求、优先级和超出量。inode 没有对应的 Pod 请求量，不能用字节请求去排 inode 压力下的顺序。

另一个常见疑问是“明明刚回到阈值，为什么还在回收”。假设 `nodefs.available` 阈值为 10 GiB，`evictionMinimumReclaim` 对此信号设为 3 GiB，触发时只剩 8 GiB，则目标是回到约 13 GiB，需净增加约 5 GiB。它不是只回收 3 GiB，也不是镜像 GC 的低水位。节点条件还可能受状态转换等待时间影响。详见[把驱逐信号对应到实际挂载点](../../../storage/kubernetes/volumes/13-节点临时存储计量与磁盘空间追查.md)。

## 3. 追踪一次消失

```bash
kubectl -n demo get pod infer-a -o json | jq '{
  uid:.metadata.uid,node:.spec.nodeName,reason:.status.reason,
  message:.status.message,containers:[.status.containerStatuses[]? |
  {name,restartCount,lastState,state}]}'
kubectl describe node worker-a
kubectl -n demo get events --field-selector involvedObject.uid=OLD_UID
# 在相关 Linux 节点按故障窗口核对
journalctl -k --since '30 min ago' --no-pager | grep -Ei 'oom|killed process'
```

把 `OLD_UID` 替换为故障对象 UID。旧对象已清理、事件过期时，回到保留的事件流、审计和节点日志。当前节点压力已解除，不能排除故障窗口曾触发阈值。

**问题：** 退出码 137 就能确定容器超过内存上限吗？

**答案：** 不能。常见情况下它对应 SIGKILL，超期强制停止也能出现。即使有 OOMKilled，还要对照同一时间、同一容器的控制组限制与事件，以及内核日志中是局部控制组还是整机内存耗尽。重启后新控制组的计数不能直接还原旧实例。

## 4. 为什么刚刚 OOM，当前内存只有 310 MiB

假设告警发生在 02:04:11，旧实例的限制为 1 GiB；02:04:41 查询时，容器已重新启动。先取得 Metrics API 自己报告的采样时间和窗口：

```bash
kubectl top pod infer-a -n demo --containers
kubectl get --raw /apis/metrics.k8s.io/v1beta1/namespaces/demo/pods/infer-a |
  jq '{timestamp,window,containers:[.containers[] | {name,usage}]}'
```

```text
timestamp=2026-07-11T02:04:40Z  window=30s
engine   cpu=200m   memory=310Mi
```

CPU 约为窗口内平均使用 0.2 核；内存报告的是采样时的工作集估计，不是这 30 秒内的最大值。即使没有重启，采样间隔也可能漏掉短峰。先比较 `startedAt`、上次 `finishedAt` 和采样时间。同名实例若已替换，仅凭 Metrics API 的名字不能证明它测到的是旧进程。

### 4.1 内存使用、内存压力和被杀是三个问题

对照 [ACK 内存诊断](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/memory-diagnostics) 中的主机、控制组和碎片化线索。在有权限的 Linux 节点上，先核对运行时容器 ID，再定位对应 cgroup v2 目录。下面的 `CG` 指向已确认的那一代目录；不存在就记录证据缺失。

```bash
cat "$CG/memory.current" "$CG/memory.max"
cat "$CG/memory.events.local"
cat "$CG/memory.pressure"
cat /proc/pressure/memory
```

| 观察 | 能支持的判断 | 仍需排除 |
|---|---|---|
| `max` 增加 | 使用曾触及该控制组的限制 | 回收可能成功，并非每次都发生 OOM |
| `oom_kill` 增加 | 控制组中有进程被 OOM 机制杀死 | 核对内核日志区分本组、祖先组限制和整机耗尽 |
| 内存 PSI 的 `some` 增大 | 一段时间里有任务因内存压力停顿 | 不等于已耗尽，也不能单独证明泄漏 |

举例：同一范围的 `some avg10=12.00` 表示近期 10 秒尺度的停顿比例约 12%，不是内存用了 12%。控制组与主机两处都高，继续找共享压力；仅局部高则检查该层和上级限制。内核、cgroup 版本与采集权限要匹配，缺失 PSI 不能当成零。计数器比较同一控制组前后差值，不比较两代容器。

若诊断提示碎片化，另查失败的分配阶数、NUMA 节点和同一时间的 `/proc/buddyinfo`；不能仅凭整机空闲内存多就否定某类连续页申请失败。也不要把清空缓存当作验证泄漏的第一步。分析泄漏应在相似负载与回收周期下看基线是否回落，区分匿名内存、文件缓存与内核内存并回到具体进程。

参考：[资源指标管道](https://kubernetes.io/docs/tasks/debug/debug-cluster/resource-metrics-pipeline/) · [Kubernetes PSI](https://kubernetes.io/docs/reference/instrumentation/understand-psi-metrics/) · [Linux 控制组计数](https://docs.kernel.org/admin-guide/cgroup-v2.html) · [PSI 语义](https://docs.kernel.org/accounting/psi.html)。

[节点压力驱逐](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/) · [优先级与抢占](https://kubernetes.io/docs/concepts/scheduling-eviction/pod-priority-preemption/) · [中断语义](https://kubernetes.io/docs/concepts/workloads/pods/disruptions/) · [Linux cgroup 内存与 OOM](../../../operating-systems/linux/system-internals/04-memory-management/08-cgroup内存与OOM.md)
