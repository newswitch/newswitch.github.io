---
title: "Virtual Kubelet 与虚拟节点：Pod 调度之后，算力从哪里来"
sidebar_label: "07. Virtual Kubelet 与虚拟节点"
sidebar_position: 7
description: "沿虚拟节点注册、Pod 绑定、外部实例创建与状态回报，拆解弹性容量、冷启动和可移植性。"
tags: [Kubernetes, Serverless, ACK]
---

# Virtual Kubelet 与虚拟节点：Pod 调度之后，算力从哪里来

一个离线任务突然需要 100 个副本。集群里只有 8 台主机，却多出一个容量很大的 Ready 节点。它是否对应一台物理服务器？为什么副本都显示已调度，真正开始计算的却只有 40 个？

## 1. 一个 Node 对象背后可以是另一套 API

普通 kubelet 在节点上接收分配给自己的 Pod，通过 CRI 驱动本机运行时。[Virtual Kubelet](https://virtual-kubelet.io/docs/) 提供另一种实现：向 Kubernetes 表现为节点，通过 Provider 把 Pod 的生命周期请求翻译成外部平台的调用。以 [ACK 虚拟节点](https://help.aliyun.com/zh/ack/product-overview/ack-virtual-node/)与弹性容器实例的组合为例，实例承载 Pod，虚拟节点是对接入口。别把一种 Provider 的限制推广给所有实现。

```text
Deployment → ReplicaSet → Pod → 调度绑定到虚拟 Node
                                  ↓
                    Virtual Kubelet / Provider
                                  ↓
                     外部实例 API → 网络、卷、运行环境
                                  ↓
                  实例状态 → Pod 状态 → 就绪端点
```

Node Ready 说明节点接口正在报告可用，并不是为每个 Pod 预留了一份外部容量。调度器判断的是它能看见的资源、约束和已分配请求量。外部平台仍可能因规格、地域、地址池、并发创建限制或权限而拒绝请求。

## 2. 哪个控制器在扩容

| 观察到的动作 | 实际改变的对象 | 不负责的事情 |
|---|---|---|
| HPA 或事件驱动伸缩 | 目标工作负载的期望副本数 | 不提供机器或网络地址 |
| 节点池扩容 | 增加真实主机、启动 kubelet、等待节点可调度 | 不会自动改变已有 Pod 的节点选择 |
| 虚拟节点承接突发副本 | 在外部平台申请这些 Pod 对应的运行环境 | 不会把所有依赖主机的应用改造成可迁移应用 |

例如常驻服务需要本地缓存，临时转码任务只要输入对象和输出地址，就可以分成两个工作负载：前者要求真实节点，后者才允许进入虚拟池。按目标环境实际标签和污点核对策略。**容忍污点只是允许调度，不能表达优先填满常驻池以后再溢出**。严格分配顺序还需要相应的调度策略或独立控制器。

## 3. 同样是 Pending，先找最后一次成功的交接

```bash
kubectl get nodes -o wide
kubectl get pods -n batch -o custom-columns='NAME:.metadata.name,NODE:.spec.nodeName,PHASE:.status.phase,HOST:.status.hostIP,IP:.status.podIP'
kubectl describe pod -n batch convert-b
kubectl get events -n batch --field-selector involvedObject.name=convert-b --sort-by=.metadata.creationTimestamp
```

```text
NAME        NODE         PHASE     HOST          IP
convert-a   <none>       Pending   <none>        <none>
convert-b   virtual-a    Pending   <none>        <none>
convert-c   virtual-a    Running   10.10.0.23    10.10.0.23
```

以上为示意，地址字段由实现填充，不宜把 hostIP 当作可登录的机器地址。

1. a 没有绑定，核对调度门、请求量、选择器、污点、卷拓扑和调度事件。
2. b 已有 nodeName，先找提供方返回的请求标识与实例状态。区分调用未发出、平台拒绝、实例准备中与状态回写延迟。没有 IP 不足以断定地址耗尽。
3. c 已运行但可能仍不 Ready。比对就绪条件、Service 端点以及调用方能否到达分配的地址。能创建实例不等于业务网络已经连通。

Provider 自身失联时，API 中的最后一次状态可能已经过时。尤其是有外部写入的任务，先按 Pod UID 和实例标识核对旧实例是否仍执行，再决定是否允许替代任务写入。业务结果按任务 ID 去重，不能只依赖 Pod 名称。

## 4. 用时间和容量判断是否适合突发流量

假设任务需要 100 个副本，每个独占一个空闲地址，当前子网只剩 40 个地址，其他限制均宽松。即使虚拟节点显示还能容纳 200 个 Pod，当前也只能同时新增 40 个。若另有每秒 5 次的创建上限，仅发完 40 次创建请求就约需 8 秒的吞吐预算，还要叠加排队、拉镜像、挂载和初始化时间。

估计首个可用副本和第 40 个可用副本要分别取时间戳。假设流量尖峰 20 秒就过去，而第一份实例需要 45 秒才 Ready，临时扩容更适合吸收可排队任务。在线请求应评估预热、常驻余量和入口背压。

### 4.1 有三个可用区，为什么只能调度两个副本

看[虚拟节点调度策略](https://help.aliyun.com/zh/ack/serverless-kubernetes/user-guide/enable-ack-serverless-cluster-virtual-node-scheduling-policy)时，先区分虚拟 Node 标签代表的拓扑和外部实例真实落点。调度器按可见的拓扑键和值判断冲突；能否把选择转换为提供方约束，取决于具体组件与版本。

```bash
kubectl get nodes -L kubernetes.io/hostname,topology.kubernetes.io/zone
kubectl get pods -n batch -l app=convert -o wide
kubectl describe pod -n batch convert-c
```

设提供方有 A、B、C 三个区，但满足节点选择条件的虚拟节点只有 va 和 vb，它们报告不同的 hostname，且分别映射到 A、B。模板要求相同命名空间内 `app=convert` 的 Pod 按 hostname 强制反亲和，已有两个副本分别占了 va、vb。即使每个节点都显示大量余量，第三个副本也没有合格的 hostname 域。C 区存在不等于它已被当前节点模板暴露。

若真正要防可用区故障，就检查区域拓扑键和实际实例落点。增加同一区域中的虚拟节点名称可能满足 hostname 规则，却不会提供第三个独立可用区。将强制条件改为偏好可以减少排队，但也改变了容灾目标；先在剩余域上重新估算容量。

### 4.2 交换机还有地址，为什么虚拟实例创建失败

先分清三个集合：调度器看得到的节点、提供方允许选择的子网、该规格和数据卷可落地的可用区。以 [ACK Serverless 的 ECI Pod](https://help.aliyun.com/zh/ack/serverless-kubernetes/user-guide/overview-of-elastic-container-instances) 为例，实例需要弹性网卡和私网地址。该路径按 Pod 的 `k8s.aliyun.com/eci-vswitch` 注解、PodNetworking、eci-profile 的优先顺序确定交换机配置。不能把整个 VPC 的剩余地址直接当作该 Pod 的容量。

```bash
kubectl -n batch get pod convert-c -o json |
  jq '{uid:.metadata.uid,node:.spec.nodeName,ip:.status.podIP,
       vswitch:.metadata.annotations["k8s.aliyun.com/eci-vswitch"],
       claims:[.spec.volumes[]?.persistentVolumeClaim.claimName // empty]}'
kubectl -n batch events --for pod/convert-c
kubectl -n batch get pvc -o wide
```

假设 Pod 已绑定到虚拟节点，提供方事件提示分配网络资源失败。现有两台虚拟交换机：

| 可用区 | 地址余量 | 模板允许 | 已绑定的单区盘可用 |
|---|---:|---|---|
| A | 0 | 是 | 是 |
| B | 80 | 否 | 否 |

**问题：** 删掉指定 A 的注解，就能让实例在 B 运行吗？

**答案：** 不能据此保证。先看其余网络配置是否允许 B，即使允许，原盘也只能在 A 使用。若拓扑约束对调度器可见，冲突还可能提前表现为未绑定。可评估补足 A 区地址，或先在 B 准备可用数据副本，再重新计算候选集合。不要用反复重建 Pod 试运气。

已有 Pod IP 却请求超时时，转查实际源地址、安全组、路由回程、DNS 和端点，不能沿用“地址耗尽”的结论。实例所在网络与客户端所在网络都要核对。

### 4.3 把宿主机目录换成临时卷，模型去哪了

[ACK 虚拟节点的 ECI 路径](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/virtual-node-overview/)对 hostPath、hostNetwork 和 DaemonSet 有限制。这些都是宿主机相关能力，不能只改模板字段名。

| 原依赖 | 可替换设计 | 如何判断替换成立 |
|---|---|---|
| hostPath 的只读模型 | 按版本读对象或挂载受支持的共享卷 | 新实例读到正确的分片与摘要，身份有权读取 |
| 本机可丢弃缓存 | emptyDir 加受控的预热过程 | 新 Pod 从空目录启动也能就绪，空间与启动时间满足要求 |
| 每节点日志 DaemonSet | 提供方采集通道或每 Pod 的辅助容器 | 按 Pod UID 检索到退出前后的记录，确认短任务日志没有丢 |
| hostNetwork 访问本机代理 | 独立可路由的服务入口 | 从实例网络验证名称、端口和访问权限；localhost 不会指向旧主机 |

设 20 个冷实例各自下载完整 6 GiB 权重，共享同一条有效吞吐上限为 2 GiB/s 的链路，没有命中缓存或去重。仅搬运 120 GiB 就至少需要 60 秒。即使虚拟节点调度只用一秒，也不满足 30 秒内全部就绪的目标。可比较常驻热副本、分批预热和远端按需读取的代价；依赖本机驱动或独占设备时仍应评估保留真实节点。

## 5. 从托管平台迁回自建集群

**问题：** 原服务靠每台主机的 DaemonSet 采集日志、hostPath 读模型、设备插件分卡。换成虚拟节点，只需要换节点标签吗？

**答案：** 先逐项核对 Provider 能力。外部实例未必暴露一台可运行自有 DaemonSet 的宿主机；本地路径可能不存在，设备规格和分配接口也可能不同。分别验证标准输出的采集通道、可跨实例使用的只读模型源、实际可见设备和隔离能力。若离不开内核模块或主机设备，就保留真实节点池。反向迁移到自建环境，还要补回节点供给、地址管理和缩容回收，不是只部署一个 Virtual Kubelet 进程。

进一步对照 [Provider 的接口职责](https://virtual-kubelet.io/docs/providers/)与 [ACK Serverless 的调度方式](https://help.aliyun.com/zh/ack/serverless-kubernetes/user-guide/scheduling-overview-ack-serverless)。
