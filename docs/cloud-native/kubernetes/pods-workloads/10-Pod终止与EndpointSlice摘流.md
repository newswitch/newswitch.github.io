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

[官方端点终止示例](https://kubernetes.io/docs/tutorials/services/pods-and-endpoint-termination-flow/) · [Pod 生命周期](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/) · [中断预算](./08-Pod中断预算.md)
