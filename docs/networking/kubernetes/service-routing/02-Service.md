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

例如，一个图像处理服务运行了多个副本，前端应用无需关心具体调用哪个 Pod，Service 负责将请求分发到后端所有可用副本。Pod 的变更（如重启、扩缩容）不会影响客户端访问，Service 抽象实现了这种解耦。

对于集群内应用，Kubernetes 提供 Endpoints API 自动更新后端地址。对于集群外访问，Service 通过虚拟 IP（VIP）实现统一入口，自动路由到后端 Pod。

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

该 Service 会将流量转发到所有带有 `app=MyApp` 标签的 Pod 的 9376 端口，并分配一个集群内部 IP（Cluster IP）。Service 的选择器持续评估，自动更新同名 Endpoints 对象。

`targetPort` 可为数字或字符串（引用容器端口名），便于后端升级时端口变更而不影响客户端调用。Service 支持 TCP、UDP、SCTP 协议，默认 TCP。

### 2.1 无选择器的 Service {/* #无选择器的-service */}

Service 也可用于代理集群外部服务或特殊场景（如跨 Namespace、混合部署），此时无需 selector：

```yaml
apiVersion: v1
kind: Service
metadata:
  name: my-service
spec:
  ports:
    - protocol: TCP
      port: 80
      targetPort: 9376
```

需手动创建 Endpoints：

```yaml
apiVersion: v1
kind: Endpoints
metadata:
  name: my-service
subsets:
  - addresses:
      - ip: 1.2.3.4
    ports:
      - port: 9376
```

> Endpoint IP 不能为回环、链路本地或多播地址。

## 3. Service 类型 {/* #service-类型 */}

Kubernetes 支持多种 ServiceType，满足不同访问需求。

| 类型           | 说明                                                         | 典型场景           |
|----------------|--------------------------------------------------------------|--------------------|
| ClusterIP      | 仅集群内可访问（默认）                                       | 内部微服务通信     |
| NodePort       | 每个 Node 分配静态端口，外部可通过 `<NodeIP>:<NodePort>` 访问 | 开发测试、简单暴露 |
| LoadBalancer   | 云厂商负载均衡器，自动分配外部 IP                             | 生产级外部访问     |
| ExternalName   | 通过 CNAME 指向外部 DNS 名称                                 | 代理外部服务       |

### 3.1 ClusterIP {/* #clusterip */}

仅集群内部可访问，适合微服务间通信。

### 3.2 NodePort {/* #nodeport */}

每个 Node 分配静态端口，外部可通过 `<NodeIP>:<NodePort>` 访问。端口范围默认 30000-32767。

### 3.3 LoadBalancer {/* #loadbalancer */}

云平台自动创建负载均衡器，分配外部 IP，适合生产环境暴露服务。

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
status:
  loadBalancer:
    ingress:
      - ip: 146.148.47.155
```

### 3.4 ExternalName {/* #externalname */}

通过 CNAME 方式代理外部服务，无需代理流量。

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

> ExternalName 不能直接解析为 IP，推荐用于 DNS 名称代理。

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

Pod 启动时，kubelet 为每个 Service 注入环境变量（如 `REDIS_MASTER_SERVICE_HOST`）。需注意 Service 必须先于 Pod 创建。

### 7.2 DNS {/* #dns */}

推荐方式。DNS 根据 Service 类型提供相应记录。跨 Namespace 可使用 `my-service.my-ns`，这是带 Namespace 的相对名称；
完整域名形如 `my-service.my-ns.svc.cluster.local`，其中集群域名可以自定义。

## 8. Headless Service {/* #headless-service */}

如无需负载均衡和 VIP，可将 `spec.clusterIP` 设为 `"None"`，实现 Headless Service。此时 DNS 直接返回所有后端 Pod 的 IP，适合自注册、状态同步等场景。

- 有选择器：DNS 返回 Pod IP 列表
- 无选择器：由自定义控制器或受控流程维护 EndpointSlice；新方案不依赖已弃用的旧 Endpoints API

## 9. 外部 IP 与 externalIPs {/* #外部-ip-与-externalips */}

Service 可通过 `externalIPs` 字段暴露外部 IP，需由集群管理员保证路由可达。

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
    - 80.11.12.10
```

## 10. 虚拟 IP 实现与冲突避免 {/* #虚拟-ip-实现与冲突避免 */}

普通 ClusterIP Service 分配 VIP；Headless 与 ExternalName 是重要例外。VIP 转发可由 iptables、nftables、
存量 IPVS 或替代数据面实现。VIP 不会自动生成物理网络到它的路由，也不等于独立代理进程。

## 11. API 对象与参考 {/* #api-对象与参考 */}

Service 字段与当前行为见[官方说明](https://kubernetes.io/docs/concepts/services-networking/service/)，
不要用旧 v1.28 参考解释新增的流量分发字段。

## 12. 总结 {/* #总结 */}

Kubernetes Service 通过标签选择器、虚拟 IP、灵活的代理和服务发现机制，实现了微服务架构下的高可用、可扩展和易维护的服务访问。建议结合实际场景选择合适的 Service 类型和发现方式，提升系统健壮性。

## 13. 参考资料 {/* #参考文献 */}

- [使用 Service 连接前端和后端 - kubernetes.io](https://kubernetes.io/docs/tutorials/connecting-apps/connecting-frontend-backend/)
- [DNS for Services and Pods - kubernetes.io](https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/)
