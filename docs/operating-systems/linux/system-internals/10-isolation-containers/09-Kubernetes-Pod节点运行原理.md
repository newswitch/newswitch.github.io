---
title: "Kubernetes Pod 在节点上的真实形态：从 API 对象到 Linux 进程"
sidebar_label: "09. Kubernetes Pod 节点运行原理"
sidebar_position: 9
description: "追踪 kubelet、CRI、Pod sandbox、CNI、CSI、Namespace、cgroup 和容器进程的节点侧链路。"
tags: [Linux, Kubernetes, Pod, CRI, CNI]
---

# Kubernetes Pod 在节点上的真实形态：从 API 对象到 Linux 进程

Pod 是控制面的期望状态；节点上没有一个叫“Pod”的内核进程类型。它会落实为 sandbox、多个容器进程、共享 Namespace、cgroup、挂载、虚拟网络和运行时元数据。

## 1. 创建主线

```text
Scheduler 选择 Node
→ kubelet 观察已绑定的 Pod，执行节点准入
→ kubelet SyncPod 等待所需卷准备就绪
→ 进入容器运行时 SyncPod，比较现有状态和目标状态
→ 需要新沙箱时：CRI RunPodSandbox，普通 Pod 由运行时调用 CNI
→ CRI CreateContainer/StartContainer
→ probes 与状态回报
```

以上是普通 Linux Pod 首次启动的简化路径。读 [v1.38 kubelet.go](https://github.com/kubernetes/kubernetes/blob/v1.38.0/pkg/kubelet/kubelet.go#L2237-L2288) 时，先区分两个同名步骤：外层 `SyncPod` 调用 `volumeManager.WaitForAttachAndMount`，等待失败就提前返回；通过这一关才调用 `containerRuntime.SyncPod`。卷管理器有独立的协调工作，等待并不表示所有存储操作都由这个函数同步执行。并非所有卷都需要 CSI。

### 1.1 为什么同一个 Pod 会反复经过这条路径

Pod 的期望状态与节点实际状态来自不同地方。kubelet 汇集对象更新、运行时状态等信号，按 Pod UID 将工作交给对应的 worker。一次同步完成不等于永久结束：业务容器退出、配置变化或前次挂载失败都可能带来后续同步。运行时基于已有沙箱和容器状态决定保留、停止还是新建。重复调和不能每次都再启动一个副本。

| 同一 UID 的现象 | 说明 | 还不能认定 |
|---|---|---|
| 绑定后一直 FailedMount，还没有沙箱 | 先核对卷等待和节点插件 | CNI 拿不到 IP |
| 有沙箱创建失败事件，内层报地址分配失败 | 本轮已进入运行时，进一步查 CNI/IPAM | 所有历史挂载一直正常 |
| sandbox ID 不变，容器 ID 变更 | 本次可能只替换了业务容器 | 一定重做了整个 Pod 网络 |

如果名字相同但 UID 变化，重新从新对象的事件开始。节点资源不足时还可能更早停在[本地拓扑准入](../../../../projects/ai-cluster-internals/14-多卡模型与NUMA单域准入.md)，根本没有进入挂载和沙箱创建阶段。

## 2. Pod 中共享什么

普通 Linux Pod 容器通常共享 Network 与 Pod 级 IPC Namespace，因此 IP/端口及相应 IPC 对象共享；PID Namespace 默认不在业务容器间共享，可通过 `shareProcessNamespace` 等配置改变。`hostNetwork/hostIPC/hostPID` 又改变与宿主的边界。Mount Namespace 和 rootfs 通常各自独立，但 volume 可挂载相同后端。

pause/sandbox 进程的作用之一是持有 Pod 级 Namespace。业务容器重启时 Namespace 可保持，前提是 sandbox 仍存活。

## 3. cgroup 层级

QoS、Pod UID 和 container ID 常映射为 systemd slice/scope 或 cgroupfs 目录。CPU/内存限制最终写入内核 cgroup 文件；Kubernetes metrics 与 cgroup 原始值需注意口径和版本。

## 4. Service 不在 Pod 内实现

Pod NetNS 提供接口、地址和路由；Service VIP 转发由节点 iptables/IPVS/eBPF 等数据面实现。Pod IP 直连正常但 ClusterIP 慢，应比较额外的 conntrack、NAT、负载均衡和返回路径。

## 5. 节点侧排查

```bash
crictl pods
crictl inspectp <sandbox-id>
crictl ps -a
crictl inspect <container-id>
```

再从 inspect 取得宿主 PID，使用 `/proc/PID/ns`、`mountinfo`、`cgroup` 和 `nsenter` 验证。不要根据猜测拼运行时私有目录。

例如 Pod 内 Nginx 已监听 `0.0.0.0:8080`，同 Pod 第二容器不能再绑定同一地址/端口，却可以用 localhost 调用它；两者根文件系统仍可不同。容器内 PID=1 只是其 PID 视图，不是宿主 PID=1。取得运行时返回的宿主 PID 后再进入 Namespace，才能把日志中的容器进程与节点 cgroup/Socket 关联起来。

## 6. 删除链路

优雅终止包括 Endpoint 更新、preStop、SIGTERM、宽限期、SIGKILL、容器删除、网络和卷清理。控制面对象消失不代表节点资源已全部回收；CNI/CSI/运行时失败可能留下孤儿对象。

## 7. 练习与答案

**问题：同一 Pod 两个容器能否通过 `localhost` 通信？**

答案：通常可以，因为共享 Network Namespace；但目标进程必须监听相应地址/端口，安全策略和应用协议也要允许。

**问题：Pod 重启后 PID 变了，原 cgroup 指标是否还能直接延续？**

答案：要按 Pod/container 生命周期和 cgroup 路径确认。容器实例可能创建新 scope，累计计数边界随实现而变。

下一篇：[容器逃逸面、边界误区与现场排查](./10-容器边界误区与现场排查.md)
