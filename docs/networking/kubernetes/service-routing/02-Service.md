---
title: "Service"
sidebar_label: "02. Service"
sidebar_position: 2
description: "Kubernetes Service 为 Pod 提供稳定的网络访问抽象，通过标签选择器将流量路由到后端 Pod，支持多种服务发现方式和代理模式，是微服务架构中的核心组件。"
tags: [Kubernetes, 服务发现, 学习路线]
---

# Service

> Service 是 Kubernetes 微服务架构中实现稳定服务发现与流量调度的基础设施，合理设计可极大提升系统的可用性与可维护性。

## 1. Service 概述 {/* #service-概述 */}

在 Kubernetes 集群中，Pod 具有生命周期性，IP 地址并不总是稳定可靠。通过 ReplicaSet 或 Deployment 等控制器可以动态地创建和销毁 Pod。对于需要为其他 Pod 提供服务的一组后端 Pod，前端应用如何发现并连接这些后端 Pod，是微服务架构中的关键问题。

Kubernetes Service（服务）定义了一种抽象，将一组功能相同的 Pod 逻辑分组，并通过标签选择器（Label Selector）实现流量路由。Service 能够为后端 Pod 提供统一的访问入口，解耦前后端依赖，提升系统弹性。

例如，一个图像处理服务有三个可用副本。客户端连接 Service 的名称和端口，不需要跟踪每个 Pod IP。常规四层转发为**连接**选择后端，HTTP 长连接上的多次请求可能一直打到同一副本。Pod 退出仍可能中断旧连接。

带选择器的 Service 由控制器维护 EndpointSlice，节点数据面再消费这些端点。外部访问还要有可达的入口，例如负载均衡器或网关，并非创建 ClusterIP 就能从集群外访问。

## 2. 定义 Service {/* #定义-service */}

Service 是 Kubernetes 的 REST 对象，可通过 YAML/JSON 配置并提交到 API Server 创建。

以下为典型 Service 配置示例：

```yaml
apiVersion: v1
kind: Service
metadata:
  name: my-service
spec:
  selector:
    app: MyApp
  ports:
    - protocol: TCP
      port: 80
      targetPort: 9376
```

这里分配集群 IP，客户端连 80，数据面把连接导向同命名空间内匹配且可用的后端 9376。省略 targetPort 时默认沿用 port。

`targetPort` 可为数字或字符串（引用容器端口名），便于后端升级时端口变更而不影响客户端调用。Service 支持 TCP、UDP、SCTP 协议，默认 TCP。

### 2.1 无选择器的 Service 如何找到后端 {/* #无选择器的-service */}

**后端能直连，为什么通过服务名访问失败？**

假设迁移期间要让前端通过 `my-service:80` 访问集群外的旧服务。省略选择器后，不会有内置控制器替它发现后端。下面两个对象是独立示例，不要与上面的同名 Service 同时创建。IP 是文档示例地址，需换为实际可达的后端。

```yaml
apiVersion: v1
kind: Service
metadata:
  name: my-service
  namespace: demo
spec:
  ports:
    - name: http
      port: 80
      targetPort: 9376
---
apiVersion: discovery.k8s.io/v1
kind: EndpointSlice
metadata:
  name: my-service-legacy
  namespace: demo
  labels:
    kubernetes.io/service-name: my-service
    endpointslice.kubernetes.io/managed-by: example.net-ops
addressType: IPv4
ports:
  - name: http
    protocol: TCP
    port: 9376
endpoints:
  - addresses: ["192.0.2.17"]
    conditions:
      ready: true
```

```bash
kubectl -n demo get svc my-service -o wide
kubectl -n demo get endpointslice -l kubernetes.io/service-name=my-service -o yaml
```

1. 先看服务名是否解析到 VIP。DNS 有记录，只表示服务名这一层存在。
2. 若第二条命令为空，查命名空间和 `kubernetes.io/service-name` 标签。关联靠标签，不靠切片的文件名或名称前缀。
3. 有切片时，核对地址族、端口名、协议、实际后端端口与可用状态。手工写 `ready: true` 不会产生健康检查，后端变化也要由维护者同步。
4. 对照同一客户端到后端的直连、回程路由以及到 VIP 的转发。无选择器且端点未映射到 Pod 时，`kubectl port-forward service/my-service` 不适合作连通性验证。

**问题：** 可否把另一个 Service 的 ClusterIP 填作端点？

**答案：** 不可将另一 Service 的 VIP 当成普通后端。若只是跨命名空间访问现有服务，优先使用其跨命名空间 DNS 名。旧 Endpoints API 自 v1.33 起弃用，新示例见[无选择器的 Service](https://kubernetes.io/docs/concepts/services-networking/service/#services-without-selectors)。

### 2.2 两个后端，为什么出现了多张 EndpointSlice

假设 Service `api` 的端口名叫 `web`，对外端口 80，`targetPort: http`。滚动更新期间，旧 Pod 的容器端口 `http` 是 8080，新 Pod 的同名端口改成了 9090。客户端仍然连 80，两个 Pod 都 Ready，为什么它们不在同一个切片里？

```bash
kubectl -n apps get svc api -o custom-columns='NAME:.spec.ports[*].name,PORT:.spec.ports[*].port,TARGET:.spec.ports[*].targetPort'
kubectl -n apps get endpointslices -l kubernetes.io/service-name=api -o custom-columns='SLICE:.metadata.name,FAMILY:.addressType,PORT:.ports[*].port,ADDR:.endpoints[*].addresses'
```

```text
NAME   PORT   TARGET
web    80     http

SLICE       FAMILY   PORT   ADDR
api-q2c8t   IPv4     8080   10.244.1.7
api-b7htm   IPv4     9090   10.244.2.8
```

[EndpointSlice API](https://kubernetes.io/docs/reference/kubernetes-api/service-resources/endpoint-slice-v1/) 中，`ports` 和 `addressType` 属于整个切片。控制器先解析每个 Pod 上的命名端口，端口组合不同就得分组；双栈端点还要按 IPv4、IPv6 分开。因此 Pod 很少也可能有多张表。若某个容器没有声明名为 http 的端口，不能从容器里确实有进程在监听推导出控制器一定能解析该名字。

**为什么不每次都把表填满？** 一个切片对象改动后，关注它的客户端要接收更新。为了填一个空位搬动多张表，反而让更多节点处理变更。[控制器的切片策略](https://kubernetes.io/docs/concepts/services-networking/endpoint-slices/)默认以每片 100 个端点为上限，可通过 `--max-endpoints-per-slice` 配置，最高 1000。它尽量少修改现有切片，不保证张数最少；上例不是容量触发的分片。

### 2.3 如何把切片还原成可连接的地址

先按命名空间和 `kubernetes.io/service-name` 找全切片，再读每片对应的端口。多端口服务还需匹配端口名和协议。以下命令保留端点和条件的对应关系，避免把多个数组的打印顺序误当成关联键。

```bash
kubectl -n apps get endpointslices -l kubernetes.io/service-name=api -o json |
  jq -r '.items[] as $s | $s.ports[]? as $p
    | select($p.name == "web" and $p.protocol == "TCP")
    | $s.endpoints[] as $e | $e.addresses[] as $a
    | [$s.metadata.name,$s.addressType,$a,$p.port,$e.nodeName,
       ($e.conditions | tojson)] | @tsv'
```

命令列的是候选记录，不是数据面最终选择。切片变更抵达的先后顺序可能不同，短时间内同一目标可在多张切片中出现。看候选数量时按地址族、地址、协议和对应端口去重，再结合[终止端点条件](../../../cloud-native/kubernetes/pods-workloads/10-Pod终止与EndpointSlice摘流.md)、流量策略与客户端所在节点判断。若在排查一次历史请求，还需当时的端点和连接证据。

## 3. Service 类型 {/* #service-类型 */}

Kubernetes 支持多种 ServiceType，满足不同访问需求。

| 类型           | 说明                                                         | 典型场景           |
|----------------|--------------------------------------------------------------|--------------------|
| ClusterIP      | 仅集群内可访问（默认）                                       | 内部微服务通信     |
| NodePort       | 每个 Node 分配静态端口，外部可通过 `<NodeIP>:<NodePort>` 访问 | 开发测试、简单暴露 |
| LoadBalancer   | 云厂商负载均衡器，自动分配外部 IP                             | 生产级外部访问     |
| ExternalName | 通过 CNAME 指向外部 DNS 名称 | 为外部服务提供名称别名 |

### 3.1 ClusterIP {/* #clusterip */}

仅集群内部可访问，适合微服务间通信。

#### 3.1.1 一个 Service 为什么有两个 ClusterIP

以 `shop` 命名空间的 `orders` 为例，下面的声明要求双栈，IPv4 为主。`port` 是客户端访问服务的端口，`targetPort` 是后端实际接收连接的端口。示例只定义 Service，假定已有匹配的双栈 Pod。

```yaml
apiVersion: v1
kind: Service
metadata:
  name: orders
  namespace: shop
spec:
  type: ClusterIP
  ipFamilyPolicy: RequireDualStack
  ipFamilies: [IPv4, IPv6]
  selector:
    app: orders
  ports:
    - name: http
      port: 80
      targetPort: 8080
      protocol: TCP
```

[上游双栈说明](https://kubernetes.io/docs/concepts/services-networking/dual-stack/)中的字段有明确分工。以创建普通、自动分配 VIP 的 Service 为例：

| `ipFamilyPolicy` | 仅支持 IPv4 的集群 | 支持双栈的集群 |
|---|---|---|
| `SingleStack`（省略策略与地址族时的默认行为） | 一个 IPv4 VIP | 一个 VIP，未指定地址族时按集群首个服务网段决定 |
| `PreferDualStack` | 未显式要求不支持的地址族时可使用单栈 | 正常情况下分配两族 VIP |
| `RequireDualStack` | 无法满足时创建失败 | 要求两族 VIP 都分配成功 |

上表假设请求的地址族合法、地址池有余量。`PreferDualStack` 的回退针对集群能力，并不承诺在第二个地址池耗尽、请求参数冲突或网络不通时自动纠正。它也不是连接失败后的重试策略。

```bash
kubectl -n shop get svc orders -o jsonpath='{.spec.ipFamilyPolicy}{"\n"}{.spec.ipFamilies}{"\n"}{.spec.clusterIPs}{"\n"}{.spec.clusterIP}{"\n"}'
```

```text
RequireDualStack
["IPv4","IPv6"]
["10.96.8.20","fd00:10:96::20"]
10.96.8.20
```

`ipFamilies[i]` 描述 `clusterIPs[i]` 的地址族。单数字段 `clusterIP` 保留第一个 VIP，兼容只认识一个地址的调用方。这里只打印最后一行会漏掉 IPv6；只把第一行读作“双栈可用”，又跳过了网络验证。

#### 3.1.2 集群升级成双栈后，旧 Service 为什么仍只有 A 记录

原先的单栈 Service 不会因为集群有了第二个地址池就自动取得第二个 VIP。对于已有普通 Service，可以保留第一族并按支持条件添加或移除第二族；不能把 `[IPv4, IPv6]` 原地调换为 `[IPv6, IPv4]` 来改变主族。需要不同主族时，应评估独立新 Service、DNS 切换和原有调用方对旧 VIP 的依赖。退回单栈时，仍缓存第二个地址的客户端也可能继续尝试旧地址。

无头 Service 的 `clusterIP: None` 不经过普通 VIP 分配。检查它的 A/AAAA 时看实际发布的端点，不能套用上面的 VIP 对照表。接着读[地址池变更的三种情况](./10-ClusterIP分配与ServiceCIDR.md)和[同一请求的双栈排障](./12-IPv4与IPv6双栈请求路径与分层排障.md)。

### 3.2 NodePort {/* #nodeport */}

每个 Node 分配静态端口，外部可通过 `<NodeIP>:<NodePort>` 访问。端口范围默认 30000-32767。

### 3.3 LoadBalancer {/* #loadbalancer */}

服务类型只是声明。需要对应的负载均衡控制器完成资源配置，结果可能是内网地址、公网地址或主机名。

```yaml
apiVersion: v1
kind: Service
metadata:
  name: my-service
spec:
  selector:
    app: MyApp
  ports:
    - protocol: TCP
      port: 80
      targetPort: 9376
  type: LoadBalancer
```

#### 3.3.1 已有入口地址，为什么还保留 NodePort

```bash
kubectl get svc my-service -o json |
  jq '{class:.spec.loadBalancerClass,allocate:.spec.allocateLoadBalancerNodePorts,
       ports:.spec.ports,ingress:.status.loadBalancer.ingress}'
```

传统实现把流量转给节点端口，再转到后端。若提供方支持直接将流量送到 Pod，才考虑关闭 `allocateLoadBalancerNodePorts`（默认 true）。`loadBalancerClass` 指定由哪类实现负责；设置后不可直接改成另一类。没有对应控制器时，单靠重建 Pod 不会得到入口。

**问题：** 输出显示 allocate 为 false，但 ports 里仍有 `nodePort: 31876`，配置没生效吗？

**答案：** 这个开关不会自动释放已经分配的端口。先从负载均衡后端和健康检查确认旧端口是否仍被使用，再规划逐端口移除与回退。入口地址存在也不证明后端健康。对照 [Service API](https://kubernetes.io/docs/reference/kubernetes-api/core/service-v1/)。

#### 3.3.2 ipMode 是 Proxy，后端要读 PROXY Protocol 吗

先把上节输出中的 `ingress` 展开。下面是两种状态示意，来自不同入口：

```text
A   ip=203.0.113.10   ipMode=VIP
B   ip=203.0.113.11   ipMode=Proxy
```

[Service 的负载均衡 IP 模式](https://kubernetes.io/docs/concepts/services-networking/service/#load-balancer-ip-address-mode)描述的是**流量被送达时的目的地址**。它由控制器在 `status.loadBalancer.ingress[]` 中报告，只能与 `ip` 一起出现。只有 `hostname` 的条目不能据此还原模式。

| 模式 | 到达时的目的地址示意 | 下一步看哪里 |
|---|---|---|
| VIP（默认语义） | 节点接到 `203.0.113.10:443` | 节点是否处理该 VIP 与服务端口 |
| Proxy，目标为节点 | `10.0.1.7:30443` | 节点端口、外部流量策略及本地端点 |
| Proxy，直接交给 Pod | `10.244.1.8:8443` | 负载均衡的后端注册与实际监听 |

仅凭 B 这一行不能区分后两种情况。更不能推断连接源是谁、有无 HTTP 头、是否携带 PROXY 前缀。`externalTrafficPolicy` 管外部流量的端点选择，PROXY Protocol 是两端对连接内容的约定。判断交付目的、候选端点与协议前缀，需要三份不同的证据。接着读[从源地址到应用日志](./13-客户端真实IP与多级代理信任边界.md)。

### 3.4 ExternalName {/* #externalname */}

DNS 返回 CNAME，客户端直接访问目标，不会经过 Service 代理。HTTP Host 和 TLS 校验的名称可能与目标不同。

```yaml
apiVersion: v1
kind: Service
metadata:
  name: my-service
  namespace: prod
spec:
  type: ExternalName
  externalName: my.database.example.com
```

> externalName 应填写可解析的域名，不能用一个看起来像 IPv4 的字符串来代替 A 记录。

## 4. Service 代理模式 {/* #service-代理模式 */}

常规集群由 kube-proxy 实现 Service VIP；Cilium 等也可以承担替代实现。本文按 Kubernetes 1.37 区分当前方案，
不能通过是否存在 kube-proxy Pod 判断 Service 转发能力。

### 4.1 iptables 代理模式 {/* #iptables-代理模式 */}

kube-proxy 监控 Service 与 EndpointSlice 等对象，生成转发规则。连接建立后通常由连接跟踪复用 NAT 状态，
不能把每个请求都理解为从头线性扫描全部规则。支持基于客户端 IP 的会话亲和性（`service.spec.sessionAffinity: ClientIP`）。

![iptables 代理模式下 Service 概览图](/images/k8s/service-discovery/service/services-iptables-overview.webp)

### 4.2 IPVS 代理模式 {/* #ipvs-代理模式 */}

IPVS 模式使用内核 IPVS，并结合 iptables 实现部分 Service 语义。它曾用于改进大规模性能，但不能据此认定永远优于其他方案。
**Kubernetes 自 1.35 起弃用 kube-proxy 的 IPVS 模式**；存量仍需维护，新建方案不再以它作为通用优选。

### 4.3 nftables 与 eBPF 替代实现

| 方案 | 主要边界 |
| --- | --- |
| kube-proxy iptables | 维护既有规则路径，性能与版本、更新规模有关 |
| kube-proxy nftables | 使用内核 nftables API；需要 Linux 5.13+ 及网络插件兼容 |
| kube-proxy IPVS | 当前为弃用路径，保留用于理解存量集群 |
| Cilium 等 eBPF 实现 | 由对应项目承担 Service 语义，按其支持矩阵与配置判断 |

使用 `iptables-nft` 命令不等于启用 kube-proxy `nftables` 模式。迁移还要核对 NodePort 监听地址、localhost 访问、
防火墙与连接状态，不能只改模式名或删除旧组件。[Service 代理说明](https://kubernetes.io/docs/reference/networking/virtual-ips/)。

### 4.4 就近路由与仅本地路由

`trafficDistribution` 表达节点/可用区偏好，`internalTrafficPolicy: Local` 则施加仅节点本地端点的约束。
后者没有本地端点时不会自动回退。配置与回退边界见[拓扑感知路由](./03-拓扑感知路由.md)。

## 5. 多端口 Service {/* #多端口-service */}

Service 支持暴露多个端口，需为每个端口命名，避免歧义。

```yaml
apiVersion: v1
kind: Service
metadata:
  name: my-service
spec:
  selector:
    app: MyApp
  ports:
    - name: http
      protocol: TCP
      port: 80
      targetPort: 9376
    - name: https
      protocol: TCP
      port: 443
      targetPort: 9377
```

## 6. 自定义 ClusterIP {/* #自定义-clusterip */}

可通过 `spec.clusterIP` 指定自定义集群 IP，需在 `--service-cluster-ip-range` 范围内。若无效，API Server 返回 422 错误。

## 7. 服务发现机制 {/* #服务发现机制 */}

Kubernetes 支持环境变量和 DNS 两种服务发现方式。

### 7.1 环境变量 {/* #环境变量 */}

默认启用服务链接时，kubelet 可为同一命名空间中已存在的普通 ClusterIP Service 注入环境变量。`enableServiceLinks: false` 可关闭这些普通服务链接；已有容器的环境变量不会随 Service 变化刷新。

### 7.2 DNS {/* #dns */}

推荐方式。DNS 根据 Service 类型提供相应记录。跨 Namespace 可使用 `my-service.my-ns`，这是带 Namespace 的相对名称；
完整域名形如 `my-service.my-ns.svc.cluster.local`，其中集群域名可以自定义。

## 8. Headless Service {/* #headless-service */}

`clusterIP: None` 表示不分配统一的虚拟 IP。带选择器时，控制器维护 EndpointSlice，DNS 依据可发布端点返回地址；不带选择器则需另行维护端点，且无选择器的无头 Service 要求 `port` 与 `targetPort` 一致。不能把“无头”理解成 Service 会为所有同名 Pod 发记录。

### 8.1 查到两个 IP，客户端应该连哪个端口

设 `db-peer` 是无头 Service，`db` 是普通 ClusterIP Service。二者选择同一组 Pod，端口名均为 `sql`，这里为了对照都使用 TCP 5432，集群域为 `cluster.local`。Pod 有相应的主机名和子域，两个端点都已就绪。

```bash
dig +short db.data.svc.cluster.local. A
dig +short db-peer.data.svc.cluster.local. A
dig +short _sql._tcp.db-peer.data.svc.cluster.local. SRV
```

```text
10.96.8.20

10.244.1.7
10.244.2.8

0 50 5432 db-0.db-peer.data.svc.cluster.local.
0 50 5432 db-1.db-peer.data.svc.cluster.local.
```

前两组是地址，最后两行是示意 SRV 答案，依次表示优先级、权重、端口和目标名。优先级与权重仅为示例。普通 Service 的命名端口也可以有 SRV 记录，目标是服务域名。SRV 依赖端口有名字，普通只查询 A/AAAA 的客户端不会自动消费 SRV。

**如果把 Service 端口改成 15432，Pod 仍监听 5432 呢？** 访问普通 VIP 可以映射端口；客户端若直接拿无头服务返回的 Pod IP 拨号，就没有这个 VIP 转发步骤。应使用真实端点端口或能理解相应服务发现记录的客户端。直接取第一个 IP 也不能保证均衡、自动重试或识别数据库主库。

### 8.2 同样两个副本，为什么只返回一个地址

比较 Pod Ready、切片的 `conditions` 和 Service 的 `publishNotReadyAddresses`。一般情况下，没有就绪的同伴可能尚未发布；开启该开关可让用于发现的地址提前出现，并不证明应用已经能接收读写。反过来，旧记录还可能留在客户端缓存中。见[域名记录规则](https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/)和[有状态副本的启动依赖](../../../cloud-native/kubernetes/controllers/03-StatefulSet.md)。

## 9. 外部 IP 与 externalIPs {/* #外部-ip-与-externalips */}

`externalIPs` 不负责分配或通告地址。以下只用于辨认历史清单：此字段自 Kubernetes v1.36 起弃用，应规划向负载均衡器或 Gateway API 迁移。

```yaml
apiVersion: v1
kind: Service
metadata:
  name: my-service
spec:
  selector:
    app: MyApp
  ports:
    - name: http
      protocol: TCP
      port: 80
      targetPort: 9376
  externalIPs:
    - 192.0.2.10
```

## 10. 虚拟 IP 实现与冲突避免 {/* #虚拟-ip-实现与冲突避免 */}

普通 ClusterIP Service 分配 VIP；Headless 与 ExternalName 是重要例外。VIP 转发可由 iptables、nftables、
存量 IPVS 或替代数据面实现。VIP 不会自动生成物理网络到它的路由，也不等于独立代理进程。

### 10.1 直连一个 Pod 正常，为什么 VIP 仍然超时

沿用第 2.2 节的滚动更新，假设 `10.96.8.20:80` 是本例 api 服务入口。将同一调用方、同一时间窗口内的观测并排列出来。以下为独立的教学样例，不是线上测试结果。

| 访问对象 | 观察结果 | 可以排除什么 |
|---|---|---|
| api.apps 的 DNS 查询 | 命中期望 VIP | 这一次查名没有返回错误地址 |
| 旧 Pod 的 8080 | 建连成功 | 到这个端点的 TCP 路径并未完全中断 |
| 新 Pod 的 9090 | 超时 | 已经有一条不经过 VIP 也失败的路径 |
| VIP 的 80 | 新建连接偶发超时 | 不能仅凭客户端超时确认选中了哪一个端点 |

先查新副本的实际监听、就绪探针和允许的目标端口，再按端点所在节点比较跨机通路。若所有候选直连都通过，继续核对[本地流量约束](./03-拓扑感知路由.md)、源节点的代理同步与连接状态。一次重试成功可能只是换了后端。要把失败归因到具体副本，还需要同一时刻的后端日志或转发记录。参见[上游 Service 诊断步骤](https://kubernetes.io/docs/tasks/debug/debug-application/debug-service/)。

## 11. API 对象与参考 {/* #api-对象与参考 */}

Service 字段与当前行为见[官方说明](https://kubernetes.io/docs/concepts/services-networking/service/)，
不要用旧 v1.28 参考解释新增的流量分发字段。

## 12. 总结 {/* #总结 */}

Kubernetes Service 通过标签选择器、虚拟 IP、灵活的代理和服务发现机制，实现了微服务架构下的高可用、可扩展和易维护的服务访问。建议结合实际场景选择合适的 Service 类型和发现方式，提升系统健壮性。

## 13. 参考资料 {/* #参考文献 */}

- [使用 Service 连接前端和后端 - kubernetes.io](https://kubernetes.io/docs/tutorials/connecting-apps/connecting-frontend-backend/)
- [DNS for Services and Pods - kubernetes.io](https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/)
