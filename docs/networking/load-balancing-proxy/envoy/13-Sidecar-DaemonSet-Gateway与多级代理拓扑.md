---
title: "Envoy Sidecar、DaemonSet、Gateway、Service Mesh 与多级代理拓扑"
sidebar_label: "13. Envoy Sidecar、DaemonSet、Gateway、Service Mesh 与多级代理拓扑"
sidebar_position: 13
description: "比较 Envoy 部署拓扑、故障域、资源成本、身份边界，并追踪多级代理中的请求与超时。"
tags: [Envoy, Sidecar, DaemonSet, Gateway, Service Mesh]
---

# Envoy Sidecar、DaemonSet、Gateway、Service Mesh 与多级代理拓扑

同一个 Envoy 二进制可以成为边缘网关、共享节点代理或 Sidecar，但配置所有权、故障域、身份和容量完全不同。拓扑选择先看隔离和运维边界，不只看代理数量。

## 1. 形态对比

| 形态 | 优点 | 主要代价 |
| --- | --- | --- |
| Sidecar | 每工作负载隔离、身份/策略细、Localhost 路径 | Pod 资源、连接/配置规模、升级数量大 |
| DaemonSet/Node Proxy | 每节点共享、实例少 | 租户隔离和路径重定向复杂，节点级故障域 |
| Central Gateway | 集中入口/出口、证书和策略统一 | 容量热点、额外网络跳数、共享故障域 |
| Service Mesh | 控制面统一流量/身份/可观测 | 控制面和代理生命周期复杂 |

Ambient/无 Sidecar 等具体产品形态可能使用节点隧道和 L7 waypoint，需按所用 Mesh 架构单独分析，不能简单等同于 DaemonSet Envoy。

## 2. 多级请求

```text
外部请求：client → cloud LB → edge Envoy → frontend 入站代理 → frontend 应用
内部调用：frontend 应用 → frontend 出站代理 → backend 入站代理/waypoint → backend 应用
```

两行是应用处理与后续调用的不同段，不是所有代理都在同一跳串联。未启用相应代理时路径更短；Ambient 的具体四层/七层执行点也应按目标绑定展开，不能把 Sidecar、节点代理、Waypoint 同时当每个请求必经节点。

每级都可能 TLS 终止/重建、重试、超时、限流、写访问日志。必须规定每项策略由哪一级负责，避免三层重试造成尝试数相乘、多个代理都缓冲大 Body，或每层都生成不关联的 Request ID。

### 2.1 同样写一个可信跳数，为什么结果差一位

以下只讨论 [Envoy HTTP Connection Manager 的 XFF 取值规则](https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_conn_man/headers#x-forwarded-for)，不混用原始 IP 检测扩展。直接对端为 `10.244.1.8`，收到的 XFF 从左到右为 `198.51.100.23, 192.0.2.10`。Envoy 在追加本跳信息**之前**取值。

| `use_remote_address` | `xff_num_trusted_hops` | 选中的地址 |
|---|---|---|
| true | 0 | 直接对端 `10.244.1.8` |
| true | 1 | 头中倒数第一个 `192.0.2.10` |
| false | 1 | 头中倒数第二个 `198.51.100.23` |

跳数法依赖固定路径。若部分流量不经过边缘代理，原本的倒数第二项可能根本不存在，字段不足时会回退到直接对端。对来源不固定的入口先分清允许接入的代理，再评估按可信 CIDR 识别的 XFF 扩展，不能与上表两个选项叠加。用[同一条请求的各跳日志](../../kubernetes/service-routing/13-客户端真实IP与多级代理信任边界.md)核对，不能把 Nginx 递归选址的配置直接换算成一个跳数。

## 3. 超时与重试预算

外层总超时大于内层，并为网络/返回留余量。只有最了解幂等和可恢复错误的一层执行重试，其他层尽量透传失败。Trace Context 和内部请求 ID 跨层传播，各层记录自己的 Route/Cluster/Host。

## 4. 容量与高可用

Sidecar 容量随应用副本扩展但会争用 Pod CPU/内存；共享 Gateway 必须按总入口流量和单实例故障扩容。DaemonSet 受节点流量偏斜影响。任何形态都要验证跨节点/可用区分散、控制面断线、证书更新和滚动排空。

多级代理增加连接与带宽：每跳存在 downstream/upstream 连接池、TLS、Buffer 和遥测开销。容量规划以真实拓扑压测，不把单 Envoy 基准直接乘副本。

## 5. 透明流量边界

iptables/eBPF/透明代理会改变 Original Source/Destination、DNS 和回环路径。排障先确认数据包实际经过哪些代理，避免流量重复捕获、健康检查被劫持或代理自身访问形成环路。应用绕过代理时，策略和 mTLS 也可能被绕过。

## 6. 选型问题

- 需要工作负载级强隔离还是可接受节点/网关共享？
- 配置、证书和升级由哪个团队/控制面负责？
- 是否有长连接、东西向高带宽或低延迟敏感流量？
- 代理故障影响单 Pod、单节点、单服务还是全入口？
- 应用能否感知/配合重试、身份和优雅关闭？
- 资源成本、连接规模和可观测基数是否可控？

## 7. 拓扑故障实验

为候选拓扑测完整客户端→每级代理→服务路径，记录分段 connect/TLS/queue/upstream 延迟、连接数、CPU/内存、证书身份和故障域。分别停止一个 Sidecar、节点代理和 Gateway 副本，确认影响半径、重路由时间与长连接表现。

执行伪造 `X-Forwarded-For`/身份 Header、错误 SNI、trace context 丢失和某一级重复重试实验。只有受信代理可以追加可信身份，入口必须清理外部伪造值。最终交付拓扑图、容量模型、证书/配置所有者、告警和回滚路径，而不是只比较代理进程数量。

## 8. 掌握标准

你应能画出生产请求经过的每个代理和 TLS/身份边界，指定超时、重试与日志所有者，并根据故障域和容量选择 Sidecar、节点代理或集中 Gateway。

## 9. 参考资料 {/* #参考资料 */}

- [Envoy Deployment Types](https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/intro/deployment_types)
- [Istio Architecture](https://istio.io/latest/docs/ops/deployment/architecture/)
