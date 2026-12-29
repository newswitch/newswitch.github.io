---
title: "HugePages 资源申请与节点内存分配"
sidebar_label: "17. HugePages 资源申请与节点内存分配"
sidebar_position: 17
description: "从页表、TLB 和显式大页池讲到 Kubernetes 资源单位、按 NUMA 预留普通内存、挂载与使用验证，辨别可调度、可分配和实际已使用。"
tags: [Kubernetes, HugePages, NUMA, Memory Manager, DPDK]
---

# HugePages 资源申请与节点内存分配

`hugepages-2Mi: 1Gi` 到底是在申请一个 1 GiB 大页，还是 512 个 2 MiB 大页？为什么节点还有几十 GiB 空闲内存，调度器却报告 `Insufficient hugepages-2Mi`？

先记住一个读法：**资源名写页型，资源值写这个页型的总容量。** 所以第一行要的是 512 个 2 MiB 页，不能拿一个 1 GiB 页抵账。

## 1. 为什么要把普通内存变成大页

进程访问虚拟地址时，处理器要把虚拟页映射到物理页。TLB 是缓存近期地址翻译结果的硬件。假设一段 1 GiB 的连续虚拟地址全部有映射，忽略边界和其他页表层次：

| 映射粒度 | 覆盖这段内存需要的页数 |
| --- | ---: |
| 4 KiB | 262144 |
| 2 MiB | 512 |
| 1 GiB | 1 |

映射数量减少，有机会降低地址翻译开销。这不代表访问吞吐按页数比例增长。页越大，对物理连续空间要求越高，内存碎片也越容易影响准备工作。使用少量小对象或主要瓶颈在网络时，大页未必有收益。

- [透明大页 THP](https://docs.kernel.org/admin-guide/mm/transhuge.html)：内核按策略为适合的普通内存映射使用大页。开启 THP 不会凭空给调度器添加 `hugepages-2Mi` 资源。
- [显式大页 HugeTLB](https://docs.kernel.org/admin-guide/mm/hugetlbpage.html)：从指定页型的池中取得，应用要使用相应的映射方式。Kubernetes 的大页资源面向这类预分配页。留给它们的物理内存不能同时拿来承诺普通内存。
- GPU 显存、固定主机页的 pinned memory、内存型 `emptyDir` 都不是这个资源名的同义词。申请大页不会自动增加显存，也不会让普通文件映射自动改用 HugeTLB。

## 2. Memory Manager 的 reservedMemory 会再扣一次吗

先不配置大页。沿用[节点预留算例](./15-从节点预留到Pod可调度容量.md)，假设 Linux 上报 126 GiB，两个 NUMA 域各有 63 GiB。Kubernetes 守护进程、操作系统及硬驱逐余量分别占 3、2、1 GiB。现在要在 Linux 上使用 [Memory Manager 的 Static 策略](https://kubernetes.io/docs/tasks/administer-cluster/memory-manager/)。

```yaml
# 只摘录内存相关的配置关系，其他实际生效字段未列出
memoryManagerPolicy: Static
kubeReserved:
  memory: 3Gi
systemReserved:
  memory: 2Gi
evictionHard:
  memory.available: 1Gi
reservedMemory:
  - numaNode: 0
    limits:
      memory: 4Gi
  - numaNode: 1
    limits:
      memory: 2Gi
```

这里 `4 + 2 = 3 + 2 + 1 = 6 GiB`。左边说明从哪些域保留，右边说明整机为什么保留。两者是同一笔预算，不是再减 6 GiB。若每域都填 6 GiB，两边不一致，应该检查 kubelet 配置校验和启动记录，而不是先查调度事件。

### 2.1 同样的 6 GiB，为什么留在哪个域很重要

在空节点上，按上例分配，普通内存预算分别是 59 和 61 GiB。若平均分成各预留 3 GiB，两边都会变成 60 GiB。两套方案整机都是 120 GiB；一个必须在域 0 运行、请求 60 GiB 普通内存的任务，在第一套方案中差 1 GiB，第二套刚好满足内存条件。这只验证了一个维度，不能据此建议所有节点平均拆分。还要考虑宿主机进程、设备位置和负载分布。

`Static` 针对符合条件的 Guaranteed 工作负载维护内存分配状态、提供拓扑提示，并限制可用内存节点。它不是进程启动时立即触碰全部页面。若策略和资源允许，多域组合也可能参与分配；有严格单域要求时不能只看整机余量。

### 2.2 再给两个域各准备一批大页

现在域 0 预分配 512 个 2 MiB 页，域 1 预分配 1536 个 2 MiB 页，假设没有额外为系统单独保留大页，没有其他 Pod 占用。按[节点可分配量的计算](https://kubernetes.io/docs/tasks/administer-cluster/reserve-compute-resources/)：

| 位置 | 原始内存 | 普通内存预留 | 从普通内存划出的大页池 | 普通内存预算 |
| --- | ---: | ---: | ---: | ---: |
| 域 0 | 63 GiB | 4 GiB | 1 GiB | 58 GiB |
| 域 1 | 63 GiB | 2 GiB | 3 GiB | 58 GiB |
| 总计 | 126 GiB | 6 GiB | 4 GiB | 116 GiB |

调度时分别检查 `memory` 和 `hugepages-2Mi`。这里普通内存可分配 116 GiB，大页可分配 4 GiB，不是 120 GiB 普通内存再加 4 GiB 大页。若 Node 已上报 `allocatable.memory=116Gi`，也不要再减一遍大页池。

一个任务要 4 GiB 普通内存和 2 GiB 的 2 MiB 大页。若它还必须贴近域 0 上的设备，单域分配会卡在域 0 的 512 页；它需要 1024 页。只要核对这三列，就能解释为什么“根本没用满这台机器”仍然无解。

## 3. 资源声明、挂载和应用分配是三步

下面是一个使用显式大页的 Pod 示例。镜像名为占位，假定其中的程序支持用 hugetlbfs 文件建立映射。CPU 与普通内存也已显式声明。

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: buffer-worker
spec:
  containers:
    - name: worker
      image: registry.example.com/buffer-worker:1.0
      resources:
        requests:
          cpu: "4"
          memory: 4Gi
          hugepages-2Mi: 2Gi
        limits:
          cpu: "4"
          memory: 4Gi
          hugepages-2Mi: 2Gi
      volumeMounts:
        - name: buffers
          mountPath: /dev/hugepages
  volumes:
    - name: buffers
      emptyDir:
        medium: HugePages-2Mi
```

1. **资源申请。** [Kubernetes 大页规则](https://kubernetes.io/docs/tasks/manage-hugepages/scheduling-hugepages/)要求大页请求与限制相同，不支持超卖；用量要按页大小的整数倍声明。申请大页时还需要请求 CPU 或普通内存。
2. **挂载。** `HugePages-2Mi` 为这种文件映射提供对应介质。一个 Pod 使用多种页型时，为各卷分别指明页型。普通 `Memory` 指向 tmpfs，不等价。
3. **实际使用。** 进程仍要打开相应路径并映射，或使用其支持的其他显式大页接口。只加挂载、程序仍使用普通堆内存，就可能一直占着调度请求却没用到大页。

## 4. 三层对账：为什么看起来大页都还空着

### 4.1 内核：按页型、按域查

```bash
grep -E '^(HugePages_|Hugepagesize|Hugetlb|AnonHugePages)' /proc/meminfo
for pool in /sys/devices/system/node/node*/hugepages/hugepages-2048kB; do
  test -d "$pool" || continue
  echo "$pool"
  grep -H . "$pool/nr_hugepages" "$pool/free_hugepages"
done
```

```text
# 按域整理，单位是页
域        nr_hugepages    free_hugepages
node0     512             512
node1     1536            1536
```

这里只展示持久池、无额外临时页的情形。`/proc/meminfo` 中的 `HugePages_Total` 等计数主要描述默认页型，混合页型时要查分尺寸目录。`HugePages_Rsvd` 表示已承诺、尚未实际分配的页，不能把 Free 全当成可给新映射的页数。`AnonHugePages` 不是这个池的容量。

### 4.2 Kubernetes：上报多少，已经申请多少

```bash
kubectl get node worker-a -o json |
  jq '.status | {capacity:.capacity["hugepages-2Mi"],
    allocatable:.allocatable["hugepages-2Mi"], memory:.allocatable.memory}'
kubectl describe node worker-a
```

假设上一节的 Pod 已绑定到域 1，但尚未建立任何大页映射。`Allocated resources` 中 `hugepages-2Mi` 的请求合计可能已经是 2 GiB，内核看到的 2048 页却仍全部空闲。此时新的调度预算只剩 2 GiB，而不是 4 GiB。**调度承诺与内核页表建立发生在不同时间。**

若内核已经预分配、Node 却未上报，先对齐节点和页型，再查配置时间、kubelet 启动时间与日志。上游手册说明，启动后动态调整的大页池需要重启 kubelet 才能反映到节点上报。此处只说明刷新条件，不建议在承载任务的节点上直接操作。

### 4.3 应用：实际用了多少

在相应进程可见的命名空间内，按实际 PID 查看已映射的显式大页，示例 PID 为 4210：

```bash
grep -E '^(HugetlbPages|Mems_allowed_list):' /proc/4210/status
grep -E 'huge|/dev/hugepages' /proc/4210/numa_maps
```

假设应用实际触碰了 256 个 2 MiB 大页，且没有共享、释放或其他分配，则已用 512 MiB，域 1 空闲页约从 1536 降到 1280。Pod 在调度器中的 2 GiB 请求并没有跟着变成 512 MiB。只看到挂载路径也不能确认页已分配；结合映射、进程统计以及同一时段的池变化判断。共享页不要按进程重复相加。

## 5. 自检与答案

**问题：** 申请 `hugepages-1Gi: 2Gi`，节点仅有 `hugepages-2Mi: 4Gi`，能否放下？

**答案：** 不能。前者需要两个 1 GiB 页；后者的容量再大也是另一个资源键。先核对应用支持哪些页型，再决定节点池或应用规格。

**问题：** Pod 已启动，分配大页仍失败，先查什么？

**答案：** 先记录应用请求的页型、字节数、错误码和挂载点。核对容器上限、允许的内存域、实际分域余量和映射权限。若是 DPDK，同时查看 EAL 对每个域的内存需求。见[DPDK 与 Kubernetes 的资源关系](../../../networking/high-performance/dpdk/06-DPDK-SR-IOV与Kubernetes.md)和[拓扑准入失败的取证顺序](./16-从节点绑定到NUMA拓扑准入.md)。
