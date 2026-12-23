---
title: "kubelet Device Manager：从设备分配检查点追到进程"
sidebar_label: "10. 设备分配检查点"
sidebar_position: 10
description: "通过 PodResources、设备分配检查点和运行时记录判断设备编号变化、分配残留与实际计算进程。"
tags: [kubelet, Device Plugin, PodResources, GPU, NPU]
---

# kubelet Device Manager：从设备分配检查点追到进程

一个模型已经删除，设备分配记录里还有它；另一个同名 Pod 已经启动，设备侧还没出现进程。此时既不能宣布资源泄漏，也不能把旧设备直接交给下一份任务。

## 1. 为什么要把分配写到盘上

kubelet 进程重启时，容器不一定跟着退出。若设备管理器只记内存，重启后可能把仍交给旧容器的设备视为空闲。传统 Device Plugin 路径的 Device Manager 会保存检查点，供恢复和后续对账使用。这与训练保存权重的 checkpoint 无关。

读上游实现可从 `pkg/kubelet/cm/devicemanager` 开始：在 `manager.go` 找启动和检查点读写，在 `checkpoint` 看每条 `PodDevicesEntry` 的含义。字段是内部实现，不是跨版本稳定的运维 API。

| 字段 | 用途 | 不要据此推断 |
|---|---|---|
| PodUID、ContainerName | 区分同名重建的 Pod 与不同容器 | 当前容器实例一定还活着 |
| ResourceName、DeviceIDs | 把资源键与设备 ID 关联，可按 NUMA 组织 | ID 一定等于设备序号或物理卡数 |
| AllocResp | 保存插件分配响应相关数据 | 可以当作实时进程清单 |

例如 `"DeviceIDs":{"-1":["B","D","F","H"]}` 中，外层的 `-1` 是没有已知拓扑分组的键，值数组才列出分给这个容器的设备。不能用这一行统计全机有几张卡。对比[故障与恢复两个窗口](../../../projects/ai-cluster-internals/06-从设备注册到用卡.md)，即使值数组不变，节点上报数量也可能已经恢复。

## 2. 从哪一层查

优先使用授权的节点采集器查询 kubelet 的 PodResources gRPC 接口。Linux 常见套接字为 `/var/lib/kubelet/pod-resources/kubelet.sock`。`List` 可按命名空间、Pod 名和容器名查看分配；`GetAllocatableResources` 描述可分配集合，不是扣除已用后的余量。不要假定接口必有 Pod UID，应与同一时间的 API、CRI 对齐。

```bash
kubectl -n demo get pod infer-a -o json | jq '{
  uid:.metadata.uid,node:.spec.nodeName,
  containers:[.status.containerStatuses[]? | {name,containerID,restartCount}]
}'
# 在已授权的目标节点上，先看容器实例，再看进程
crictl ps --name infer
ps -p 4201 -o pid,lstart,comm
cat /proc/4201/cgroup
```

上游 Linux 的设备检查点常见于 `/var/lib/kubelet/device-plugins/kubelet_internal_checkpoint`。只在已有权限、版本匹配时做本地核对。不要公开完整响应，也不要靠删除文件或重启节点来“验证”设备是否空闲。

## 3. 同名重建的反例

```text
时间    API             检查点摘要        CRI             设备进程
14:00   infer-a/u1      u1 → dev-3       c1 Running      PID 4201
14:03   infer-a/u2      u1 → dev-3       c1 Exited       未观测到
14:04   infer-a/u2      u2 → dev-1       c2 Running      PID 5270
```

这是三个合成快照。14:03 的旧行不能接到新 Pod。14:04 还要确认 PID 5270 的 cgroup 属于 c2，并让插件 ID、UUID 或设备映射表指向同一设备。容器内的 `cuda:0` 是可见集合内的序号，不必等于主机 0 号卡。

**问题：** Pod UID 没变但容器重启了，能沿用旧 PID 吗？
**答案：** 不能。补上容器 ID、启动时间和 PID 所在命名空间。主机 PID 可回收，短暂采样也会漏掉计算进程；连续多轮矛盾再查插件重注册和回收日志。

[文件位置](https://kubernetes.io/docs/reference/node/kubelet-files/) · [设备 API](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/) · [检查点结构](https://pkg.go.dev/k8s.io/kubernetes/pkg/kubelet/cm/devicemanager/checkpoint) · [上游源码入口](https://github.com/kubernetes/kubernetes/blob/master/pkg/kubelet/cm/devicemanager/manager.go)

[回到集群学习路线](../../../projects/ai-cluster-internals/00-统一学习路线.md) · [回到案例：从设备注册到用卡](../../../projects/ai-cluster-internals/06-从设备注册到用卡.md)
