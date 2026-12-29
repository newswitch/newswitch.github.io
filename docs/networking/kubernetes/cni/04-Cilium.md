---
title: "基于 eBPF 的网络 Cilium"
sidebar_label: "04. 基于 eBPF 的网络 Cilium"
sidebar_position: 4
description: "Cilium 是一个基于 eBPF 技术的开源云原生网络、可观测性和安全解决方案。本文介绍 Cilium 的核心概念、架构组件、主要特性以及与 Hubble 的集成，帮助读者了解如何利用 eBPF 技术实现高性能的容器网络和安全策略。"
tags: [Kubernetes, 网络, 学习路线]
---

# 基于 eBPF 的网络 Cilium

本文以 **Cilium v1.20.5 正式版**为当前入口，区分 CNI、Service 数据面、L7 代理和 Hubble。它们可以协作，但不是所有流量都依次经过的一条固定链。

## 1. Cilium 核心概念 {/* #cilium-核心概念 */}

Cilium 是为云原生环境设计的网络、可观测性和安全平台，基于 Linux 内核的 eBPF 技术，能够透明地为容器和服务提供网络连接、负载均衡和安全防护，无需修改应用代码或容器配置。

### 1.1 eBPF 技术基础 {/* #ebpf-技术基础 */}

> **扩展的伯克利包过滤器**（eBPF, Extended Berkeley Packet Filter）是 Linux 内核中的一项创新技术，允许在内核空间运行沙盒程序，无需修改内核源码或加载内核模块。eBPF 最初用于网络包过滤，现已扩展到系统调用过滤、性能分析和安全等领域。

eBPF 的主要特点：

- 安全性：程序加载时经过内核校验，仍受 Hook、Helper、权限与内核支持约束
- 高性能：在适合的内核 Hook 执行，常可使用 JIT；收益取决于实际路径，不能理解成所有程序都在一个通用虚拟机中解释执行
- 可编程性：支持复杂逻辑和状态维护
- 实时性：可实时处理网络包和系统事件

## 2. Hubble：网络可观测性平台 {/* #hubble网络可观测性平台 */}

Hubble 是 Cilium 的网络可观测性组件，提供对 Kubernetes 集群网络流量的深度可视化和监控。

### 2.1 Hubble 的核心功能 {/* #hubble-的核心功能 */}

- 实时流量监控：可视化服务间通信
- 安全事件跟踪：监控网络安全策略执行
- 性能分析：分析网络延迟、吞吐量和错误率
- 故障诊断：定位网络连接和策略配置问题

### 2.2 监控工具集成 {/* #监控工具集成 */}

Hubble 支持多种监控和可视化工具：

- Hubble CLI：命令行实时查询和分析
- Hubble UI：Web 界面展示网络拓扑和流量
- Prometheus：导出网络指标，支持告警和存储
- Grafana：自定义网络性能和安全仪表板

## 3. 主要特性与优势 {/* #主要特性与优势 */}

Cilium 通过 eBPF 技术实现了高性能、身份驱动和应用层感知的网络安全能力。

### 3.1 身份驱动的安全模型 {/* #身份驱动的安全模型 */}

- 标签驱动：基于 Kubernetes 标签定义服务身份
- 动态适配：自动适应容器生命周期
- 策略简化：无需管理复杂 IP 和端口规则
- 多集群支持：支持跨集群身份识别和策略执行

### 3.2 应用层协议感知 {/* #应用层协议感知 */}

Cilium 可以结合代理处理受支持的 L7 协议和策略，但这不是 eBPF 对任意密文直接进行语义解析。
HTTP 路径、方法等规则需要可见的明文协议和相应代理路径；TLS 加密内容在没有正确终止、解密与证书配置时不能被直接读取。
gRPC 还涉及 HTTP/2 与具体实现支持；双向 TLS、透明加密和业务身份认证分别判断，不能视为启用 Cilium 后自动获得。

不要把旧版 Kafka L7 功能列表当成当前版本的通用支持承诺。生产应逐项核对所选版本的策略类型、协议解析器、代理和可观测能力。

### 3.3 高性能网络处理 {/* #高性能网络处理 */}

- 内核级处理：减少上下文切换
- XDP 支持：网卡驱动层包处理，极低延迟
- 负载均衡优化：支持 DSR 和一致性哈希
- 高效连接跟踪：状态管理性能优异

## 4. 网络模型与部署模式 {/* #网络模型与部署模式 */}

Cilium 支持多种网络模型，适应不同基础设施和性能需求。

### 4.1 Overlay 网络模式 {/* #overlay-网络模式 */}

- VXLAN：常用的跨节点封装方式，VNI 不等于完整的租户安全策略
- Geneve：灵活封装，支持扩展元数据

WireGuard 是独立的透明加密能力，不是与 VXLAN/Geneve 并列的 Pod 路由模式。
Tunnel 模式叠加 WireGuard 时，可能先进行 VXLAN/Geneve 封装，再走 WireGuard 加密；需要一起核对 MTU、端口与开销。
[透明加密路径](https://docs.cilium.io/en/stable/security/network/encryption-wireguard/)。

适用于底层网络受限、跨云或混合云场景。

### 4.2 Native Routing 模式 {/* #native-routing-模式 */}

- BGP 集成：与数据中心路由器对接
- 云网络集成：利用云平台原生路由
- 不增加对应 Overlay 封装，但依赖 Underlay 路由、地址规划和安全边界，不能据此保证所有场景性能最优

适用于高性能、可控网络环境。

### 4.3 已指定网关，为什么新 Pod 第一笔请求地址仍不对

[Cilium Egress Gateway](https://docs.cilium.io/en/stable/network/egress-gateway/egress-gateway/) 把选择工作负载、匹配外部目的网段和选择出口节点分开。以文档对应的实现为例，先核对 Egress Gateway 功能、BPF masquerading 和 kube-proxy replacement 是否启用。普通 NetworkPolicy 允许连接，不负责选择出口。

1. 用 `kubectl get ciliumegressgatewaypolicies.cilium.io -o yaml` 检查实际 Pod 标签、目标 CIDR、排除范围及网关节点标签。用 `kubectl -n kube-system get pods -l k8s-app=cilium -o wide` 分别找到工作负载节点与出口节点的 Agent。
2. 在两个对应 Agent 中分别读取 `cilium-dbg bpf egress list`。不要随机看一个 DaemonSet 副本就下结论。下面是同一条匹配在两处的示意：

```text
观察点       Source IP      Destination CIDR    Egress IP     Gateway IP
工作负载节点  10.244.2.17    198.51.100.20/32    0.0.0.0       10.0.3.9
网关节点      10.244.2.17    198.51.100.20/32    10.0.3.10     10.0.3.9
```

源节点要知道把包送给谁，具体 SNAT 由网关执行。非网关节点显示 `0.0.0.0` 不能单独判故障。网关上还要核对 `egressIP` 确实属于本机设备，或者核对指定接口实际选用的地址。上游还有 NAT 时，外部看到的仍可能是另一个地址。

新 Pod 创建到策略实际生效有时间差。对比首次建连时间、源节点出现条目的时间及对端记录；若仅最初几秒出现其他来源，不能用稍后的正确映射否认现场。对“任何时刻都不允许其他出口”的场景，应由上游独立约束放行路径。就绪探针只影响接流，不能约束应用在启动时主动外连。再按[新旧连接对照](./06-Pod出站网络与固定出口排障.md)验证。

## 5. 组件架构 {/* #组件架构 */}

Cilium 采用分布式组件架构，便于扩展和集成。

![Cilium 组件架构图](/images/k8s/networking/cilium/cilium-arch.webp)

### 5.1 Cilium Agent {/* #cilium-agent */}

每个节点运行 Cilium Agent，负责：

- 网络配置：为 Pod 分配 IP 和配置接口
- 策略执行：将安全策略编译为 eBPF 程序
- 状态同步：与 Kubernetes API 同步集群状态
- 指标收集：采集网络与安全指标

支持 REST、gRPC、CNI 等多种接口。

### 5.2 Cilium Operator {/* #cilium-operator */}

负责集群级操作：

- IP 地址管理
- CRD 管理
- 证书生成与轮换
- 垃圾回收

### 5.3 数据存储 {/* #数据存储 */}

常见 Kubernetes 部署通过 API Server 和 CRD 协调身份、策略与节点状态；API Server 再负责其持久化，
不表示每个 Cilium Agent 都直接连接 Kubernetes 的 etcd。独立 kvstore、ClusterMesh 等路径需要另外配置，不能与默认 API 数据路径混为一谈。

### 5.4 Service 替代与代理分流

```mermaid
flowchart TD
    A["应用建立连接 / 发包"] --> B["配置决定的 eBPF Service 与策略 Hook"]
    B --> C["选定 Pod 后端与转发路径"]
    B -->|"需要 L7 处理的流量"| P["所选代理路径"]
    P --> C
    C --> D["Native Routing 或 Overlay"]
    D --> E["本地 / 远端后端"]
    B -.-> H["Hubble 事件与指标"]
    P -.-> H
```

图表示可选关系，不是保证每个连接都经过所有 Hook。完整 kube-proxy replacement 还依赖 socket-LB、内核和安装参数。
没有 kube-proxy Pod 不代表 Service 没有负载均衡；也不能在未准备替代数据面时直接删除 kube-proxy。
两套实现的 NAT/连接状态并不天然互通，迁移可能中断已有连接。
[kube-proxy replacement](https://docs.cilium.io/en/stable/network/kubernetes/kubeproxy-free/)。

看到 `KubeProxyReplacement: True` 后，还需确认哪台节点、哪种协议、哪个挂载点执行了选择。按[从 connect 到后端的五步核对](./07-Cilium无kube-proxy与Socket负载均衡.md)，对照客户端和外部流量的不同入口。

## 6. 命令行工具使用 {/* #命令行工具使用 */}

Cilium CLI 用于集群管理，Agent 容器中的 `cilium-dbg` 用于该节点数据面诊断；Hubble CLI 查询观测服务。
旧资料把这些命令都写成 `cilium`，容易在新版本遇到子命令不存在或查询层次不对。

```bash
# 查看集群状态
cilium status

# 先找具体 Agent Pod，再只读查询该节点；替换实际 Pod 名
kubectl -n kube-system get pods -l k8s-app=cilium -o wide
kubectl -n kube-system exec <cilium-pod> -- cilium-dbg status --verbose
kubectl -n kube-system exec <cilium-pod> -- cilium-dbg endpoint list
kubectl -n kube-system exec <cilium-pod> -- cilium-dbg service list
kubectl -n kube-system exec <cilium-pod> -- cilium-dbg bpf lb list
```

`cilium connectivity test` 会创建测试工作负载并产生流量，不是只读检查；应在允许的测试范围执行。
抓包、Monitor 与 Hubble 输出也可能包含业务元数据，应控制采集窗口和权限。

### 6.1 网络策略示例 {/* #网络策略示例 */}

以下为典型的 Cilium 网络策略配置：

```yaml
apiVersion: "cilium.io/v2"
kind: CiliumNetworkPolicy
metadata:
  name: "l7-rule"
spec:
  endpointSelector:
    matchLabels:
      app: web-server
  ingress:
  - fromEndpoints:
    - matchLabels:
        app: api-gateway
    toPorts:
    - ports:
      - port: "80"
        protocol: TCP
      rules:
        http:
        - method: "GET"
          path: "/api/v1/.*"
        - method: "POST"
          path: "/api/v1/data"
          headers:
          - "Content-Type: application/json"
```

该策略允许带有 `app: api-gateway` 标签的 Pod 通过 HTTP GET 和 POST 方法访问 `app: web-server` 的特定路径。

### 6.2 Hubble 显示 DROPPED，就是那条 NetworkPolicy 拒绝了吗

[Kubernetes 的 Cilium 策略入口](https://kubernetes.io/docs/tasks/administer-cluster/network-policy-provider/cilium-network-policy/)讨论的是由 Cilium 执行标准策略的能力。上节的 `CiliumNetworkPolicy` 却是扩展资源，里面的 HTTP 路径规则不能直接放进标准的 `networking.k8s.io/v1` 对象。

排查普通 TCP 连接时，先从源、目标节点的 `endpoint list` 找到本机端点，再看[安全身份](https://docs.cilium.io/en/stable/security/network/identity/)和方向。端点编号标识这个节点上的端点，安全身份反映一组与安全有关的标签，多个副本可能相同；两者不能互换。来源 IP 变化也不等于身份必变。

已经授权并接好 [Hubble CLI](https://docs.cilium.io/en/stable/observability/hubble/hubble-cli/) 时，可对照同一时间窗口的两端记录：

```bash
hubble observe --pod apps/api-7 --since 5m
hubble observe --pod data/db-0 --since 5m --verdict DROPPED
```

| 读到的字段组合（示意） | 可以继续判断什么 |
|---|---|
| 源端出站转发，目标端入站 `Policy denied`，目标 TCP 5432 | 这次目标侧的策略判定值得优先查。比对来源身份、实际端口、标准与扩展规则 |
| 只有 `DROPPED`，原因不是策略拒绝 | 沿具体原因查，例如端点不可达；不要先扩大权限 |
| 只有源端转发 | 确认当前查询是否覆盖目标节点、事件是否保留，再查中间链路 |

还要核对 Agent 的[策略执行模式](https://docs.cilium.io/en/stable/security/policy/intro/)。默认模式下按端点和方向进入隔离；`always` 和 `never` 会改变这个前提。知道某处报了策略拒绝，也不能直接点名某一份 YAML。把方向、身份、时间和目的端口放回[同一条连接的前后记录](../security/05-网络策略执行点与跨层丢包定位.md)里判断。

## 7. 性能优化与最佳实践 {/* #性能优化与最佳实践 */}

为获得最佳性能和稳定性，建议关注以下方面。

### 7.1 部署建议 {/* #部署建议 */}

- v1.20.5 的基本要求为 Linux 5.10 或等效发行版回移能力，官方列有 RHEL 8.10 的 4.18 例外；不能把任意 4.18/4.19 内核视为兼容
- 合理配置 Cilium Agent 资源和 eBPF map 大小
- 选择合适的数据路径模式，优化 MTU，必要时启用 XDP

基本内核要求不代表 XDP、BGP、加密或特定卸载全部可用，还需核对对应功能、驱动和 Kubernetes 支持矩阵。
见[系统要求](https://docs.cilium.io/en/stable/operations/system_requirements/)。

### 7.2 监控与故障排除 {/* #监控与故障排除 */}

- 监控网络延迟、吞吐、策略执行、eBPF 性能等关键指标
- 在正确 Agent 上使用 `cilium-dbg monitor`，或使用已配置的 Hubble 追踪丢弃与策略结果
- 检查 eBPF 程序加载和网络策略配置
- 利用 Hubble 分析流量和安全事件

## 8. 与云原生生态集成 {/* #与云原生生态集成 */}

Cilium 与 Kubernetes 及主流云原生工具深度集成。

- 完全兼容 Kubernetes NetworkPolicy
- 高性能 Service 负载均衡
- 支持 Ingress 控制器和服务网格（如 Istio）
- 集成 Falco、OPA/Gatekeeper、Prometheus/Grafana、Jaeger/Zipkin 等安全与可观测工具

## 9. 总结 {/* #总结 */}

Cilium 通过 eBPF 技术为 Kubernetes 提供了高性能、可观测和安全的网络解决方案，支持细粒度安全控制和深度网络可视性。建议结合实际场景选择合适的部署模式和策略，充分发挥 Cilium 在云原生网络治理中的优势。

### 9.1 练习与答案

**问题：开启 eBPF 是否意味着 HTTP 请求都在内核中完成 L7 解析？**

答案：不是。受支持的 L7 处理可能引入代理；密文也不会因为启用 eBPF 自动成为明文。

**问题：WireGuard 与 VXLAN 是只能选一个的网络模式吗？**

答案：不是。路由封装与透明加密是不同维度，可能叠加，需共同规划 MTU 与数据路径。

**问题：怎样解释没有 kube-proxy 但 ClusterIP 仍能访问？**

答案：先检查是否由 Cilium 等替代实现承担 Service 数据面；不能仅凭进程名称判断 VIP 转发能力。

## 10. 参考资料 {/* #参考文献 */}

- [Cilium 官方网站 - cilium.io](https://cilium.io)
- [Cilium v1.20.5 正式发布](https://github.com/cilium/cilium/releases/tag/v1.20.5)
- [Cilium 文档 - docs.cilium.io](https://docs.cilium.io)
- [eBPF 官方网站 - ebpf.io](https://ebpf.io)
- [Hubble 项目 - github.com](https://github.com/cilium/hubble)
- [CNCF Cilium 项目 - cncf.io](https://www.cncf.io/projects/cilium/)
