---
title: "Windows 与 Linux 混合集群：从镜像到节点、网络和卷"
sidebar_label: "13. Windows 与 Linux 混合集群"
sidebar_position: 13
description: "沿调度、运行时、HNS、CSI 和安全上下文定位混合操作系统集群中的启动与访问问题。"
tags: [Kubernetes, Windows, CNI, CSI]
---

# Windows 与 Linux 混合集群：从镜像到节点、网络和卷

一个 Linux 前端要调用一个依赖 Windows 的旧服务。最容易踩的坑是：两份 Deployment 都成功提交了，一个副本却在创建时失败，另一个一直等不到节点。先区分三个问题：**这个镜像能在哪里运行？调度器能选中那些节点吗？节点上的插件能把它接入集群吗？**

## 1. 同一个控制面，两种节点实现

Kubernetes 控制面运行在 Linux 上。Windows 工作节点也通过 kubelet 上报状态、接收分配给本机的 Pod，通过 CRI 请求运行时创建容器。控制器仍然按副本数和就绪条件工作，但底层不共用一套内核接口。

| 检查对象 | Linux 节点 | Windows 节点 |
|---|---|---|
| 镜像 | Linux 用户空间与体系结构 | Windows 基础镜像、宿主构建版本与体系结构的兼容性 |
| 资源约束 | 常从 cgroup 观察 | 从 Windows 容器、作业对象及运行时统计观察，不能照搬 cgroup 路径 |
| 网络 | 常见 veth、路由、网桥或 eBPF | CNI 与 HNS 协作创建端点，虚拟网卡连接虚拟交换机 |
| 文件与身份 | POSIX 路径、UID/GID、文件模式 | Windows 路径、用户与 ACL，核对 CSI 驱动的节点端支持 |

同一个 Pod 里的容器共享同一个节点。给 Windows 主容器注入仅有 Linux 镜像的日志 Sidecar，即使两种节点都足够，这个 Pod 也不能拆到两台机器上。可以改用适配的采集器，或把依赖变成独立服务。

## 2. 声明操作系统与选择主机是两件事

下面是 Deployment 的 **Pod 模板片段**，镜像名和构建号只作示例，不能直接用于部署：

```yaml
spec:
  template:
    spec:
      os:
        name: windows
      nodeSelector:
        kubernetes.io/os: windows
        kubernetes.io/arch: amd64
        node.kubernetes.io/windows-build: "10.0.20348"
      containers:
        - name: legacy
          image: registry.example.invalid/legacy:win2022
```

`os.name` 表达 Pod 要使用的系统，影响字段校验与节点执行，不能代替调度约束。`nodeSelector` 才把候选集收窄；构建号应来自实际兼容矩阵，写死会让滚动升级期间的可用主机变少。若为 Windows 池加了污点，匹配的容忍只允许进入，不能保证选择它。也要检查原有 Linux 工作负载以及每个 DaemonSet 的节点选择。

```bash
kubectl get nodes -L kubernetes.io/os,kubernetes.io/arch,node.kubernetes.io/windows-build
kubectl get pod -n demo -o wide
kubectl describe pod -n demo legacy-0
```

```text
NAME      STATUS   ROLES    AGE   VERSION   OS        ARCH    WINDOWS-BUILD
worker-a  Ready    <none>   8d    v1.x.y    linux     amd64
worker-b  Ready    <none>   8d    v1.x.y    windows   amd64   10.0.20348
```

这里用简化输出说明列含义。若选择器要求另一个构建号，则两个节点都无法满足；如果已有 Node，事件却显示镜像平台不匹配，先核对镜像索引中所有容器的 OS、架构和版本，再查节点运行时。两种情形都可能在界面上显示 Pending。

## 3. 容器能启动，为什么服务仍不可用

沿前端请求走一遍：客户端解析 Service → 数据面选择就绪端点 → 跨节点网络到达 Windows 节点 → 目标虚拟网卡 → 进程监听端口。排查时保持源 Pod、端口和请求内容不变。

```bash
kubectl get endpointslice -n demo -l kubernetes.io/service-name=legacy -o wide
kubectl get service -n demo legacy -o yaml
kubectl get csinode worker-b -o yaml
kubectl describe pvc -n demo legacy-data
```

- 没有就绪端点：先查标签、探针和应用启动依赖。若事件是 FailedMount，检查卷类型、驱动是否在该节点注册、挂载路径与后端 ACL。PVC 绑定不能证明文件可读。
- 端点正确、直连端点成功而服务地址失败：看源节点的 Service 数据面、端口映射和策略，不要先修改目标节点。
- 仅跨系统路径失败：从两端检查 CNI 的混合网络支持、路由、封装、MTU、防火墙和 HNS 端点。目标节点上没有 Linux 的 iptables，不能以查不到同名链断定转发组件没工作。

普通业务容器不应为了查看节点状态而启用 HostProcess。它用于需要主机访问能力的受信任务；按独立账号、准入策略和审计边界管理。

## 4. 判断一次节点升级是否可行

**问题：** 旧服务有两副本，唯一兼容的 Windows 节点上两者都 Ready。新加两台 Linux 节点后，能否无中断地排空旧节点？

**答案：** 仍然没有第二个兼容故障域。先验证新 Windows 节点能匹配构建与污点约束，镜像、CNI、CSI 和服务探针均可工作，再检查副本实际分布、剩余容量与中断预算。若新版宿主只能运行新版镜像，还要保留可回退的旧镜像和旧节点组合。PDB 可以限制一部分主动驱逐，但不能创造候选节点。

按目标版本核对[Windows 容器边界](https://kubernetes.io/docs/concepts/windows/intro/)、[混合集群调度](https://kubernetes.io/docs/concepts/windows/user-guide/)和[Windows 网络](https://kubernetes.io/docs/concepts/services-networking/windows-networking/)。
