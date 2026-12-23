---
title: "LoadBalancer 拿到 IP 后，流量怎么进集群"
sidebar_label: "08. LoadBalancer 与地址通告"
sidebar_position: 8
description: "区分控制器分配、二层或 BGP 通告、服务转发和后端就绪，对照云负载均衡与裸金属的不同证据。"
tags: [Service, MetalLB, BGP, CCM]
---

# LoadBalancer 拿到 IP 后，流量怎么进集群

同一份 `type: LoadBalancer` 清单，在云上获得一个入口，在机房里却一直 `<pending>`。Service 表达的是期望。哪个组件负责兑现，地址从哪里来，客户端如何找到它，都要看集群实现。

## 1. 四段路径

| 环节 | 云负载均衡示例 | 自建 MetalLB 示例 |
|---|---|---|
| 协调 | 对应 Service 的云控制器协调云 API、监听、后端等 | 控制器从匹配的地址池选 VIP |
| 可达 | 云网络使客户端能到入口 | Speaker 通过二层邻居发现或 BGP 宣告 |
| 转发 | 可能经节点端口，也可能直达 Pod，依实现核实 | 到达节点后由 Service 数据面选择后端 |
| 业务 | 校验健康检查与真实请求的端口、协议、路径 | 校验 EndpointSlice、端口及网络策略 |

二层模式下，一个 VIP 通常由一个节点响应 IPv4 ARP 或 IPv6 NDP，入口带宽会受该节点限制。切换还涉及客户端或网关的邻居缓存。BGP 模式则向路由器发布可达性，多个下一跳能否同时转发取决于上游选路及 ECMP。MetalLB 不负责解析 HTTP 路径，七层规则仍要找网关。

## 2. 外部流量策略为何改变可用节点

假设 A、B、C 三个节点，只有 B 上有两个就绪后端。典型的节点入口方案下，`externalTrafficPolicy: Cluster` 允许从 A 转到 B，可能多走一跳并改变客户端源地址。设为 `Local` 后，节点只使用本地合格端点，通常有利于保留源地址；若前面另有代理，应用看到的仍可能是代理地址。

MetalLB 遵守 Local 策略时还要考虑通告节点是否有本地端点。若通告规则仅允许 A、C，而业务全在 B，两个集合交集为空。只看“有两个 Ready 后端”和“有地址池”都会遗漏这个条件。

## 3. 用状态区分三类失败

```bash
kubectl -n demo describe service atlas-chat
kubectl -n demo get endpointslice -l kubernetes.io/service-name=atlas-chat -o json |
  jq '.items[] | .endpoints[] | {nodeName,addresses,conditions}'
# 仅在安装 MetalLB 且有权限时查询
kubectl get ipaddresspools,l2advertisements,bgpadvertisements -A
```

1. `EXTERNAL-IP=<pending>`：核对是否有控制器认领该类 Service、地址池选择条件及分配事件。云上还要查权限和供应失败。
2. 已有 VIP，但请求没到节点：二层查同网段的邻居解析，BGP 查上游实际选中的路由和下一跳，云端查监听、健康检查与后端组。
3. 已到节点但请求失败：核对 Service 的 `targetPort`、本地端点和数据面规则。测试真实协议与 Host，不能用 VIP 是否回答 ICMP 代替业务验证。

**问题：** 两个副本都在 B，入口切到另一节点就能抵御 B 掉电吗？

**答案：** 不能。通告恢复只解决入口可达，副本仍共享一台主机。应分别验证入口故障转移、后端分布和首次成功响应。

[ACK CCM](https://help.aliyun.com/zh/ack/product-overview/cloud-controller-manager) · [MetalLB 二层模式](https://metallb.io/concepts/layer2/) · [通告排障](https://metallb.io/troubleshooting/) · [Service 原理](./02-Service.md)
