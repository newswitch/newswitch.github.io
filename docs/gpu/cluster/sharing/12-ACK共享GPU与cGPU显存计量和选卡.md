---
title: "ACK 共享 GPU：从 gpu-mem、cGPU 到单卡碎片"
sidebar_label: "12. 共享显存与选卡"
sidebar_position: 12
description: "辨别显存单位、卡数、算力隔离和选卡策略，用两个分配布局计算真实可容纳的副本。"
tags: [ACK, GPUShare, cGPU, 显存, Kubernetes]
---

# ACK 共享 GPU：从 gpu-mem、cGPU 到单卡碎片

在一台能列出多张 GPU 的节点上，`nvidia.com/gpu` 却为零。一个 Pod 明明只运行了一个模型进程，资源请求却是 `96`。究竟哪一个数字代表卡数？

先读**资源名**。在采用 ACK 共享 GPU 调度的环境中，`aliyun.com/gpu-mem` 是一项按单位计数的扩展资源。把它当作字节、GiB 或 GPU 张数，三种读法都可能错。

## 1. 共享调度和隔离是两件事

| 角色 | 解决的问题 | 要看的证据 |
|---|---|---|
| 节点上的共享设备组件 | 哪些资源能登记给 kubelet | 组件版本、节点模式、上报的资源键与数量 |
| 调度器的共享 GPU 扩展 | 哪台节点、哪组设备能放下请求 | 硬约束、单卡余量、放置策略、分配结果 |
| cGPU 等隔离机制 | 同卡进程实际能使用哪些资源 | 支持的节点环境、已生效的隔离策略及容器视图 |
| 驱动与进程 | 这一刻谁实际占用哪张物理卡 | GPU UUID、主机 PID、进程显存和采样时间 |

共享调度允许很多份请求复用一张卡。它本身不提供硬件分区。ACK 文档中的 `share`、`cgpu` 等模式有不同前提；部分版本还区分显存与算力策略。看到 `ack.node.gpu.schedule=cgpu` 是配置线索，不能单凭一个标签断言显存强制隔离已经生效，更不能由显存比例推出计算时间比例。ECS、其他节点形态和不同组件版本的支持范围要分别核对。

与 [MIG](./09-MIG%20原理与%20Kubernetes%20配置.md) 对比：这里先从可计量资源和同卡进程理解共享，不要把调度器切出的数字当作独立的硬件实例。

## 2. 先确认单位，再做换算

以下命令只读，使用已授权的测试上下文，`gpu-a`、`demo` 和 `infer-a` 均为示例名。没有查询权限时不能把失败当成零。

```bash
kubectl get node gpu-a -o json | jq '{
  mode: .metadata.labels["ack.node.gpu.schedule"],
  placement: .metadata.labels["ack.node.gpu.placement"],
  resources: (.status.allocatable | with_entries(select(.key | contains("gpu"))))
}'
kubectl -n demo get pod infer-a -o json |
  jq '.spec.containers[] | {name,requests:.resources.requests,limits:.resources.limits}'
```

把两个结果中要比较的字段摘出来，假定得到下面这组**教学数据**：

```text
Node mode=share   placement=binpack
Node allocatable: aliyun.com/gpu-count=4  aliyun.com/gpu-mem=1280
Pod main request: aliyun.com/gpu-mem=96
```

ACK 的共享显存文档有按 1 GiB 和按 128 MiB 计量的配置。先看当前组件版本对应的最小单位设置，再用单卡可分配量、卡数和节点总量交叉验证。不要用某一张卡的标称显存除以整个节点的单位数。不同卡型、驱动保留空间和逐卡取整都会影响反推。

此例**约定**每单位 128 MiB，四张同型卡各上报 320 单位，任务要求单卡容纳：

- 每卡可记账 `320 × 128 MiB = 40 GiB`；节点共 160 GiB。
- 每个副本请求 `96 × 128 MiB = 12 GiB`。这不意味着启动后立即分配 12 GiB 物理显存。
- 若另一环境的一个单位是 1 GiB，同一整数就表示 96 GiB。迁移配置时须重新换算。

遇到多卡申请，还要查该版本对 `aliyun.com/gpu-count`、总显存与每卡分配的约定。只看到总数，无法反解每卡份额。标准 `nvidia.com/gpu` 缺失与明确为零也要分别记录。

## 3. 两组空闲量完全相同，为什么一组放不下？

下表每个数字都是某张物理卡**未被记账的单位**。假设其他资源足够，没有额外共享份数上限，不能跨卡拼出一个副本。

| 布局 | 卡 0 | 卡 1 | 卡 2 | 卡 3 | 余量合计 | 能再放几个 96 单位的副本 |
|---|---:|---:|---:|---:|---:|---:|
| A | 160 | 160 | 0 | 0 | 320 | 2 |
| B | 80 | 80 | 80 | 80 | 320 | 0 |
| C | 320 | 0 | 0 | 0 | 320 | 3 |

正确的上界是先对**每张卡**做向下取整再相加。若先合计再除，三行都得到 3，前两行就错了。进一步还要取 CPU、内存、端口、配额等上界的最小值。

这也解释了为什么 `nvidia-smi` 显示一张卡实际只用了 2 GiB，新的 12 GiB 请求仍可能调度失败：已有进程尚未用满它的预留，调度器也不能把这份预留自动许诺给别人。

### 3.1 显存够、算力也够，为什么还不能排

前面的算法只看一项资源。若节点还支持[显存和算力联合申请](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-cgpu-to-allocate-computing-power)，就要在同一张卡上同时找到两个维度的余量。下例**另用每单位 1 GiB** 的配置，假设该节点已启用按算力百分比申请，支持单卡共享；这是一个容器的资源片段。

```yaml
resources:
  limits:
    aliyun.com/gpu-mem: 2
    aliyun.com/gpu-core.percentage: 30
```

| 设备 | 账面剩余显存 | 算力剩余百分点 | 能否满足 |
| --- | ---: | ---: | --- |
| GPU A | 8 GiB | 20 | 算力差 10 个百分点 |
| GPU B | 1 GiB | 70 | 显存差 1 GiB |

虽然加起来还有 9 GiB 和 90 个百分点，但没有一张同时满足。若 B 再释放 3 GiB，其他条件不变，B 最多还可放 `min(floor(4/2), floor(70/30)) = 2` 份。它是调度上界，不是吞吐保证。算力百分比也不是监控里瞬时的 GPU Util。

### 3.2 从节点配置判断该用哪张表

```bash
kubectl get node gpu-a -o json | jq '{
  mode:.metadata.labels["ack.node.gpu.schedule"],
  capacity:(.status.capacity | with_entries(select(.key | startswith("aliyun.com/gpu")))),
  allocatable:(.status.allocatable | with_entries(select(.key | startswith("aliyun.com/gpu"))))
}'
```

- 只有显存键，没有 `aliyun.com/gpu-core.percentage`：先核对节点模式、驱动、组件与调度器版本。不能直接把 Pod 的百分比字段补上，更不能把没上报解释成还剩 100%。
- 四卡节点上报 `400`：若每张卡按 100 份登记，这是全节点容量，既不是单卡可以申请 400%，也不是当前空闲比例。
- 有资源键仍要核对单卡映射与运行时隔离。按[共享组件的适用条件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/install-and-use-ack-ai-installer-and-the-gpu-inspection-tool)和[显存单位配置](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/modify-the-smallest-allocatable-unit-for-gpu-sharing)查实际值，迁移到其他插件时重新换算，不能只做字段重命名。

## 4. 选卡策略改变下一次放置，也改变故障范围

假设四张卡起初都是空的，依次加入五个同规格副本。按上述单卡约束，每卡最多三份：

```text
一种紧凑布局： 3  2  0  0     还能容纳两份整卡请求
一种分散布局： 2  1  1  1     不再有完全空闲的卡
```

Binpack 倾向先用满一张卡，Spread 倾向分散到同一节点的多张卡。紧凑布局给大任务留下连续空间，分散布局可能减轻同卡竞争。这里的两个布局是可能结果，不能凭结果倒推唯一策略。**卡间 Spread 不能替代主机间反亲和**，两种布局在整机离线时都可能失去全部五份。

### 4.1 四份副本分开了，故障域也分开了吗

假设每个副本申请相同的显存份额，业务至少需要三份健康副本。下面只考虑故障后的瞬时容量，不假设调度器已经补齐副本。

| 实际布局 | 损失最繁忙的一张物理卡后 | 损失承载最多副本的整台主机后 |
|---|---:|---:|
| 同一主机，两张卡各两份 | 2 | 0 |
| 两台主机，每台两张卡各一份 | 3 | 2 |
| 四台主机，每台一份 | 3 | 3 |

四份逻辑设备分配记录不能回答这道题。需要把它们还原到 Pod UID、节点和物理 GPU UUID。按节点的拓扑分布约束可以改变主机布局，但不会自动要求同机副本落在不同物理卡上；还要看共享调度器的选卡策略及实际结果。

**问题：** 已开启显存隔离，为什么还要做这张表？

**答案：** [显存隔离](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/usage-notes-for-memory-isolation-capability-of-cgpu)约束的是支持范围内的用量，不会为每份配额创造独立的电源、驱动和互联。单个进程 OOM 不一定影响邻居；若整张卡不可用，同卡实例可能一起丢失。先按故障范围计算剩余健康副本，再按实测吞吐判断是否可以接流。

## 5. 从账本到进程

在有对应插件的环境可查 `kubectl inspect cgpu`。没有该工具时，先保留资源请求、设备分配标识，再在主机的授权诊断环境读：

```bash
nvidia-smi --query-gpu=index,uuid,pci.bus_id,memory.total,memory.used --format=csv
nvidia-smi --query-compute-apps=gpu_uuid,pid,used_memory --format=csv
```

先按 UUID 将进程接到物理卡，再按 PID 和 cgroup 接到容器。共享插件的资源 ID 可能是逻辑份额，不能把 ID 的数量当卡数。对于代理进程、MPS 或未暴露进程信息的环境，需要额外的厂商映射；仅有进程表并不充分。详见[设备分配检查点](../device-management/10-kubelet设备分配检查点与进程对账.md)。

**思考：** 如果布局 A 的一个副本停止生成，显存占用下降，能否立即再排入一份？
**答案：** 先确认旧 Pod 的资源请求是否已释放、插件账本是否更新，再重新计算逐卡余量。停止生成、释放缓存、结束容器和资源回收是不同事件。

## 6. 参考资料 {/* #参考资料 */}

[ACK 共享 GPU 组件与适用条件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/install-and-use-ack-ai-installer-and-the-gpu-inspection-tool) · [显存最小分配单位](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/modify-the-smallest-allocatable-unit-for-gpu-sharing) · [节点内选卡策略](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-shared-gpu-scheduling-node-card-selection-policy) · [cGPU 算力策略](https://help.aliyun.com/zh/ack/configure-a-computing-power-allocation-policy-for-gpu-sharing)

[回到集群学习路线](../../../projects/ai-cluster-internals/00-统一学习路线.md) · [回到案例：从设备注册到用卡](../../../projects/ai-cluster-internals/06-从设备注册到用卡.md)
