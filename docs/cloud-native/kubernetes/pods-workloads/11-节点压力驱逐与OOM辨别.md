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

[节点压力驱逐](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/) · [优先级与抢占](https://kubernetes.io/docs/concepts/scheduling-eviction/pod-priority-preemption/) · [中断语义](https://kubernetes.io/docs/concepts/workloads/pods/disruptions/) · [Linux cgroup 内存与 OOM](../../../linux/system-internals/04-memory-management/08-cgroup内存与OOM.md)
