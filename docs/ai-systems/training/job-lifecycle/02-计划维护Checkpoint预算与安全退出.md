---
title: "计划维护的 Checkpoint 预算与安全退出"
sidebar_label: "02. 计划维护、Checkpoint 预算与安全退出"
sidebar_position: 2
description: "分析保存窗口、分片提交、共享存储风暴、Cordon/Drain/PDB与终止宽限期，设计长训练任务的受控退出顺序。"
tags: [分布式训练, Checkpoint, Kubernetes, 维护, PDB]
---

# 计划维护的 Checkpoint 预算与安全退出

## 1. 先让应用形成恢复点，再讨论排空

计划重启节点时，先确认承载哪些训练、能否保存、保存协议与恢复成本，再阻止新任务进入受影响资源。训练协调者请求安全停止，各 Rank 在一致训练边界完成必要状态保存，发布可验证恢复点，然后结束旧尝试。

若先强制删除 Pod，再期待退出处理器完成数分钟保存，维护控制面就把应用恢复压进了一个可能不足的终止窗口。

## 2. Checkpoint 提交需要明确证据

保存请求被接受、Rank 写出文件、存储确认持久化、manifest 发布和恢复点对外可选，是不同完成点。只有达到协议定义的提交边界，才可以通知维护控制器“有恢复点”。

教学提交摘要：

```json
{
  "run_id": "run-a",
  "attempt_id": "attempt-7",
  "step": 1000,
  "world_size": 8,
  "expected_shards": 8,
  "verified_shards": 8,
  "manifest_state": "committed",
  "data_cursor": "dataset-v3:cursor-1000"
}
```

这是跨系统协同的教学记录，不是 PyTorch DCP 的原生 manifest。真实系统还需校验工件身份、完整性、格式、持久性和发布原子性；计数为 8 不证明恰好是正确的 8 个分片。

示例恰好采用每 Rank 一个分片，不是通用规则。框架可能按 Tensor、存储块或其他布局拆分，应以真实 manifest 的预期集合校验，不能把 world size 当作固定文件数。

## 3. 保存窗口怎么算

一个简化预算：

```text
保存窗口 ≥ 训练到达安全边界
         + 状态准备/协调
         + 数据写入
         + 提交与验证
         + 安全余量
```

并行 Rank 同时写不同分片时，不应把每个 Rank 的时间简单相加；但它们共享网络和存储，总吞吐也不能按单机独享带宽估计。

教学假设：512 GiB 状态、可获得有效吞吐 8 GiB/s，纯写入下限为 64 秒。若终止阶段还包含 15 秒 preStop、10 秒协调、8 秒提交和 30 秒余量，总预算为 **127 秒**，已超过 120 秒宽限期。

这些不是推荐参数。写放大、元数据、分片尾部、异步上传和重试都会继续延长时间；若安全点到达时间无上界，就不能承诺一个固定窗口必然够用。

## 4. Checkpoint Storm

16 个任务各写 512 GiB，共 8192 GiB；共享存储有效总吞吐 16 GiB/s，理想写入下限也是 512 秒，而不是每个任务都按单独测到的 64 秒完成。

维护应限制同时保存的任务数，按故障域分批、错峰并预留正常业务 I/O。异步保存能减少计算停顿，但“后台上传开始”不等于恢复点已持久提交。

## 5. Cordon、Drain 和 PDB 各自负责什么

Cordon 阻止常规调度器向该节点放置新的 Pod，不停止已有训练，也不能代替所有准入控制。Drain 使用驱逐等机制移走适用 Pod，会受 PDB、DaemonSet、终止和本地数据条件影响。[安全排空说明](https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/)。

PDB 限制适用的自愿中断，不保存模型，也不能阻止突然断电等非自愿中断。直接删除、工作负载滚动更新与驱逐 API 的约束也不能等同。[Disruptions](https://kubernetes.io/docs/concepts/workloads/pods/disruptions/)。

```bash
# [W] 已确认目标UID和维护授权后，限制新的常规放置
kubectl cordon gpu-node-01

# [W] 仅在应用已完成协同退出且条件满足后考虑排空
kubectl drain gpu-node-01 --ignore-daemonsets --timeout=10m
```

这里没有绕过 PDB、强制删除或删除 emptyDir 的参数。遇到阻塞应判断对象和数据语义，而不是不断增加强制选项。普通 CLI 按名字操作仍需防止检查后的身份漂移。

### 5.1 还有 100 秒，能否赶在回收前写完

假设维护系统给出的实际截止时间是 10:05:00，训练协调者到 10:03:20 才收到通知。若上一步的 127 秒预算全部还没有执行，剩余时间只有 100 秒，已差 27 秒。即使 Pod 配置了 180 秒终止宽限，也不能把基础设施的截止时间顺延。

可延期的计划维护应先延后动作，拿到提交确认再安排排空。不可延期的回收则需要保留上一份可用版本，让未完成的新版本保持不可选，并把预计重算区间报告给恢复逻辑。若收到通知时部分成员已经消失，不应要求剩余进程一定再成功完成一次全组保存。[ACK 弹性训练通知示例](../../../cloud-native/public-cloud/alibaba-cloud/ack/02-从ACK手册到自建集群.md)要和框架的成员变化语义一起读。

### 5.2 新节点有 GPU，为什么还读不到旧文件

替代 Pod 已绑定，不代表它挂载的是故障前的那份存储。先从旧尝试的记录中确认命名空间、PVC UID、PV、后端卷标识和恢复点路径，再对照新 Pod。示例只读，名称换成实际对象：

```bash
kubectl -n train describe pod worker-b-new
kubectl -n train get pvc training-state -o jsonpath='{.metadata.uid}{" "}{.spec.volumeName}{" "}{.spec.accessModes}{"\n"}'
kubectl get pv pv-training-state -o yaml
kubectl get volumeattachments.storage.k8s.io \
  -o custom-columns='PV:.spec.source.persistentVolumeName,NODE:.spec.nodeName,ATTACHED:.status.attached'
```

下面是不同存储设计的分支，不是要求所有集群同时存在这些对象：

| 证据 | 含义与下一步 |
| --- | --- |
| 新 Pod 挂载 `emptyDir`，旧路径也叫 `/state` | 同一个路径名不代表同一份数据。原 Pod 的本地临时状态不能作为跨节点恢复来源 |
| 绑定同一 PV，事件报 `Multi-Attach`，旧节点的附加记录仍在 | 在需要附加的 CSI 块卷场景，先核实旧节点隔离、控制器和后端解除附加的实际状态。不要通过强删记录推断旧主机已停止写入 |
| 两节点同时读写共享目录 | `ReadWriteOnce` 限制的是单节点读写，并非全组可跨节点写；共享文件系统即使支持 `ReadWriteMany`，也不负责防止旧尝试覆盖新结果 |
| Pod 能看到文件但清单不完整 | 还原了卷上的字节，不代表应用跨分片提交成功。比对 run、step、预期分片集合与校验结果 |

[VolumeAttachment](https://kubernetes.io/docs/reference/kubernetes-api/config-and-storage-resources/volume-attachment-v1/) 反映 CSI 附加意图和状态，不等于容器内挂载成功。某些网络文件系统驱动无需独立附加步骤，对象存储 SDK 更不需要这个对象。若 PVC 和 PV 尚未绑定，还需先看存储类、可用区、节点亲和与供给事件，见[持久卷访问模式](https://kubernetes.io/docs/concepts/storage/persistent-volumes/)。

## 6. 终止钩子不是事务提交器

终止宽限期涵盖相关终止处理，preStop 也占用时间。训练的保存应由应用主循环在安全边界协调，不在任意异步信号处理器里直接发复杂分布式通信。

Slurm 的信号对象、批脚本和 Step 也要分别处理；收到信号不证明所有 Rank 完成保存。详情复用 [Slurm 退出与 Requeue](../slurm/08-Job状态退出码信号与Requeue恢复.md)。

## 7. 自检与解答

**问：宽限期 120 秒，写入只需 64 秒，是否足够？**

答：不能只看写入。示例加入 preStop、协调、提交和余量后为 127 秒，已超出窗口，还未覆盖额外存储抖动。

**问：PDB 设置得严格，能否保证训练不会丢进度？**

答：不能。PDB 不保存训练状态，也不阻止所有中断路径。进度保护依赖完整恢复点、应用协同和已验证的恢复协议。

## 8. 参考资料

- [Kubernetes Pod 生命周期](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/)
- [Kubernetes Disruptions](https://kubernetes.io/docs/concepts/workloads/pods/disruptions/)
- [安全排空节点](https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/)
