---
title: "Pod 删除后还会收到请求吗：从摘流到进程退出"
sidebar_label: "10. Pod 终止与 EndpointSlice 摘流"
sidebar_position: 10
description: "通过 EndpointSlice 条件、preStop 和终止宽限期还原滚动发布期间的新连接与存量请求。"
tags: [Pod, EndpointSlice, 优雅终止, Kubernetes]
---

# Pod 删除后还会收到请求吗：从摘流到进程退出

一次模型升级中，新副本已经 Ready，正在生成中的旧请求却中途断开。另一些请求甚至在旧 Pod 出现 Terminating 后才到达。要解释这两个现象，需要同时画出进程和流量的时间线。

## 1. 删除会启动两条并行路径

```mermaid
flowchart TD
  A["API 标记删除时间和宽限期"] --> B["节点侧处理终止"]
  A --> C["EndpointSlice 控制器更新条件"]
  B --> D["执行配置的 preStop"]
  D --> E["请求容器进程停止"]
  E --> F["进程退出或到期强制终止"]
  C --> G["代理和网关观察变化"]
  G --> H["更新新流量的后端选择"]
```

图中以正常可达的 Linux 节点和单个业务容器为例。两条线没有“所有网关确认摘流后才通知进程”的全局屏障。常见停止信号是 SIGTERM，但镜像和运行时设置也会影响它。若 PID 1 是不转发信号的包装脚本，业务进程可能根本没机会执行自己的退出逻辑。

### 1.1 新版本何时能接替旧连接

设 Deployment 只有一个副本，`maxSurge: 1`、`maxUnavailable: 0`、`minReadySeconds: 10`。假设普通 Service 通过标签选中这两代 Pod，没有额外就绪门，探针按下面的时刻返回：

| 时刻 | 节点与 Pod | 对流量与发布的意义 |
|---|---|---|
| 0 秒 | 新容器 Running，startupProbe 尚未成功 | 存活与就绪探针尚未接管，不能把 Running 当成可接流量 |
| 15 秒 | 启动探针通过，liveness 成功，readiness 失败 | 进程活着但还不能提供服务，不因就绪失败而重启 |
| 25 秒 | 新 Pod Ready | Service 可以开始使用它，入口实际切换还有传播时间 |
| 35 秒 | 连续 Ready 满 10 秒 | Deployment 才能将其计为 Available，并在预算允许时缩减旧副本 |

若第 30 秒 readiness 又失败，持续就绪计时要重新计算。`minReadySeconds` 约束发布控制器怎样统计可用副本，不会让 Service 等十秒才转发。旧实例被标记删除之后，入口更新与节点执行 preStop 仍是两条独立路径。

## 2. 为什么地址还在

```bash
kubectl -n demo get endpointslices -l kubernetes.io/service-name=atlas-chat -o json |
  jq '.items[].endpoints[] | {addresses,uid:.targetRef.uid,conditions}'
kubectl -n demo get pod infer-old -o json | jq '{
  uid:.metadata.uid,deleting:.metadata.deletionTimestamp,
  grace:.metadata.deletionGracePeriodSeconds}'
```

```text
UID   ready    serving   terminating
old   false    true      true
new   true     true      false
```

示例未开启 `publishNotReadyAddresses`。旧地址仍在，终止中且 `ready=false`，`serving=true` 表明它仍报告能服务。理解这些条件的消费者可以识别排空状态；不能据此断定旧端点已没有连接。还要核对代理版本、流量策略，以及无其他可用端点时的回退行为。

### 2.1 conditions 少了字段，可以直接当成 false 吗

[EndpointSlice API](https://kubernetes.io/docs/reference/kubernetes-api/discovery/endpoint-slice-v1/) 中的三个条件是可选值。读取时保留原始对象，再按字段各自的语义解释。下面是三份端点数据的简化投影，并不是同一个 Pod 必然经历的状态机。

| conditions 原始值 | 按 API 约定读取 | 还缺什么证据 |
|---|---|---|
| `{}` | `ready`、`serving` 按 true 解读，`terminating` 按 false 解读 | 没有显式报告，不能代替一次业务健康检查 |
| `{"ready":false,"serving":true,"terminating":true}` | 端点正在终止，仍报告能服务 | 当前有哪些存量流、代理是否还会选它 |
| `{"ready":false,"serving":false,"terminating":true}` | 正在终止且不再报告可服务，不应据此认为进程已退出 | 容器退出状态、上游连接是否关闭 |

读第二行时，特别注意 [jq 的 `//` 运算符](https://jqlang.org/manual/#alternative-operator)也会把布尔值 false 当作需要回退的值。用 `.ready // true` 会把明确未就绪的旧端点显示成就绪。可以这样保留原始值并显式处理 null：

```bash
kubectl -n demo get endpointslice -l kubernetes.io/service-name=atlas-chat -o json |
  jq '.items[].endpoints[] | .conditions as $c |
      {uid:.targetRef.uid, raw:$c,
       ready:(if $c.ready == null then true else $c.ready end),
       serving:(if $c.serving == null then true else $c.serving end),
       terminating:($c.terminating == true)}'
```

这些是字段的解读值，不是网关的选路判决。还需检查服务是否发布未就绪地址、消费者是否识别终止端点，以及[该请求是否复用了旧连接](../../../networking/kubernetes/service-routing/14-长连接与流式请求的超时摘流和重试.md)。

## 3. 宽限期从什么时候开始算

假设正常终止的宽限期是 30 秒。下表从节点开始正常终止时算起，忽略传播误差和特殊延长期限。

| 秒 | 事件 |
|---:|---|
| 0 | 开始计时，执行 preStop |
| 3 | 一个尚未更新后端的入口向旧实例发出请求 |
| 6 | 这个入口完成摘流 |
| 10 | preStop 结束，应用收到停止信号 |
| 30 | 仍未退出的进程面临强制终止 |

应用收到信号后只剩约 20 秒。若第 3 秒开始的流式请求需 40 秒，它即使再也没有新竞争者，也要到第 43 秒才能完成。盲目延长休眠还会压缩应用退出时间。生产设计需协调停止接收新任务、已有连接排空、网关超时与客户端重试；重试还需避免重复执行。

**问题：** 如何区分路由更新慢和连接复用？

**答案：** 对齐同一请求的上游连接建立时间、请求开始时间、Pod UID 和网关后端更新时间。更新之后才在旧 HTTP/2 连接上新建一个流，与更新之后还主动向已摘除的地址建立 TCP 连接，是两种现象。仅看 Pod 最后一条日志区分不了。

### 3.1 为什么下线回调执行了两次，另一次却没执行

同一 Pod 的两个退出日志，先按容器 ID 分开。第一次可能是存活探针触发的容器重启，第二次才是删除 Pod。即使是同一次终止，[生命周期回调](https://kubernetes.io/docs/concepts/containers/container-lifecycle-hooks/)也以至少一次投递为设计目标，交付过程中 kubelet 重启可能导致重复调用。反过来，进程自己已经退出、节点突然断电时，不能指望事后还有一个可执行 `preStop` 的容器。

例如注销消费者：用“实例 UID + 注册代次”校验归属，第一次将本实例标成排空中，重复调用返回当前状态；旧实例的迟到请求不能按服务名删除新实例。再用租约过期处理来不及注销的情况。`exec` 在容器中运行并消耗容器资源，HTTP 回调由 kubelet 发起；排查时分别查可执行文件和节点到目标端口的路径。失败事件是证据，没看到事件不等于回调一定执行成功。

### 3.2 明明处理了 TERM，为什么没有打印退出日志

先查实际生效的停止信号。在支持容器级停止信号的环境，优先级是容器 `lifecycle.stopSignal`、镜像 `STOPSIGNAL`、运行时默认值。containerd 与 CRI-O 的默认值通常为 SIGTERM。按 [Kubernetes v1.38 的终止文档](https://kubernetes.io/docs/concepts/workloads/pods/pod-termination/)，`ContainerStopSignals` 为默认开启的 Beta；使用时必须给 Pod 指定 `spec.os.name`，旧集群先核对特性和运行时支持。

以下是 Linux Pod 的 `spec` 片段，假定服务真的实现了 SIGUSR1 的收尾逻辑。不能给任意程序照抄信号名。

```yaml
os:
  name: linux
terminationGracePeriodSeconds: 40
containers:
  - name: engine
    image: registry.example/engine:v3
    lifecycle:
      stopSignal: SIGUSR1
```

```bash
kubectl explain pod.spec.containers.lifecycle.stopSignal
kubectl get pod inference-0 -n demo -o json | jq '
  {os:.spec.os.name, grace:.spec.terminationGracePeriodSeconds,
   containers:[.spec.containers[] | {name,image,stop:.lifecycle.stopSignal}]}'
```

若字段未设置，再从实际镜像版本核对配置。若入口是 shell 包装器，还要确认它是否把信号转发给工作进程。进程主动崩溃、内存超限、[整组原地重启](./06-Pod生命周期.md)也不等于一次常规删除。只看到退出码 137，不能断言收到了 TERM 且处理超时。

### 3.3 对象消失，旧实例一定停止写盘了吗

节点失联时，API Server 仍有可能响应查询，而 kubelet 无法确认进程已经停止。强制删除可以让对象先消失，不会等待节点回报进程确已退出。相同名字的替代实例若同时写共享数据，可能出现双写。

先保存旧 UID、节点、卷和最后写入代次。查节点通信、存储侧挂载与写入所有权，确认旧实例已停止或旧代次已失去写权限，再判断是否安全接替。EndpointSlice 只能说明流量候选，不能证明旧进程已释放锁。对照[节点失联与接替](../operations/cluster/11-节点心跳关机与有状态接替.md)。

[官方端点终止示例](https://kubernetes.io/docs/tutorials/services/pods-and-endpoint-termination-flow/) · [Pod 生命周期](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/) · [中断预算](./08-Pod中断预算.md)

## 4. 同一秒，新请求成功而老连接断开

推演普通 ClusterIP 服务，不使用无头服务、服务网格或特殊本地流量策略。A 节点客户端 `10.1.0.8:41000` 调用 `cart.shop.svc:80`。[DNS](../../../networking/kubernetes/service-routing/09-Pod域名解析与CoreDNS排障.md) 返回 `10.96.0.20`；这一步没测后端。客户端在 [CNI](../../../networking/kubernetes/interfaces/03-容器网络接口-CNI.md) 建好的网络中发包，源节点转发实现选中 B 节点的 `10.2.0.7:8080`。经典 NAT 路径修改目标，底层路由或隧道送到 B；回程依靠路由和连接状态让客户端仍看到服务地址。eBPF 实现可能在套接字阶段已完成选择，抓包位置会改变看到的地址。

```bash
kubectl get svc cart -n shop -o yaml
kubectl get endpointslice -n shop -l kubernetes.io/service-name=cart -o yaml
kubectl get pods -n shop -o wide
```

在有权限的客户端网络命名空间看 `ss -nt`，在节点对照对应数据面的连接记录。若服务端没有收到 SYN，按转换前后的五元组查 [策略执行点](../../../networking/kubernetes/security/05-网络策略执行点与跨层丢包定位.md)、隧道和回程；不能只按 VIP 过滤 B 的报文。若端点端口已经不对，先回到 [Service 与 targetPort](../../../networking/kubernetes/service-routing/02-Service.md)。

| 时刻 | 新连接 | 原连接 |
|---|---|---|
| 0 秒，旧端点就绪 | 可能选中旧实例 | 已连到 B |
| 2 秒，旧端点 terminating，转发表已同步且另有健康端点 | 通常选新实例 | 已建立的映射仍可能指向 B；HTTP/2 新流也能复用旧 TCP |
| 8 秒，旧进程退出 | 新建连接仍成功 | 未排空的请求可能收到 FIN、RST 或超时 |

所以要分别观察停止接新请求、连接排空和进程退出。调整 DNS TTL 不会迁移已有连接；延长宽限期若不配合进程停止接活，也可能只是延后中断。
