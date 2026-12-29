---
title: "API 聚合层（APIService）"
sidebar_label: "03. API 聚合层（APIService）"
sidebar_position: 3
description: "APIService 是 Kubernetes 的 API 聚合层机制，允许外部 API Server 注册到主 API Server 下，实现统一的 API 接口暴露。本文介绍其架构原理、注册方式与典型应用。"
tags: [Kubernetes, 扩展, PartII, 学习路线]
---

# API 聚合层（APIService）

`kubectl get pods` 正常、`kubectl top pods` 却失败，两条命令可以共用入口，但请求抵达主 API Server 后走的是不同的后端。

## 1. 概述 {/* #概述 */}

APIService 是在聚合层中登记 API 组和版本的对象。下面讨论 `spec.service` 指向远端服务的情形。该字段为空的本地注册仍由本机处理链响应，不能把所有登记都理解成外部代理。

## 2. 设计目标 {/* #设计目标 */}

API 聚合层的设计目标如下：

- **统一 API 入口**：核心组如 Pod 在 `/api/v1`，有名称的组在 `/apis/组名/版本`；两者都可使用同一主 API 入口。
- **支持外部系统集成**：允许独立服务注册到 Kubernetes API。
- **保持核心稳定**：无需修改 kube-apiserver 源码即可扩展功能。

这让 Kubernetes 成为可扩展的控制平面，而不仅仅是编排器。

## 3. 架构原理 {/* #架构原理 */}

API 聚合层由两个关键组件构成：

- **主 API Server（kube-apiserver）**：负责接收所有 API 请求。
- **扩展 API Server（aggregated apiserver）**：由用户或第三方实现，注册到主 API Server 下。

当请求到达主 API Server 时，如果路径匹配某个注册的 `APIService`，则会被代理转发到对应的扩展 API Server。

```mermaid
flowchart LR
    Client["kubectl / client-go"]
      --> KubeAPIServer["kube-apiserver"]
    KubeAPIServer -->|/apis/metrics.k8s.io/v1beta1| AggregatedServer["metrics-server"]
    AggregatedServer --> ResourceDB["Custom Data Source"]
```

## 4. 注册机制 {/* #注册机制 */}

由安装者创建 `APIService` 进行登记。以下是示意，CA 为占位符，优先级用于 API 发现排序，不代表请求调度优先级。

```yaml
apiVersion: apiregistration.k8s.io/v1
kind: APIService
metadata:
  name: v1beta1.metrics.k8s.io
spec:
  service:
    name: metrics-server
    namespace: kube-system
  group: metrics.k8s.io
  version: v1beta1
  groupPriorityMinimum: 100
  versionPriority: 100
  insecureSkipTLSVerify: false
  caBundle: <Base64-encoded-CA>
```

该对象描述了外部服务的访问地址（通常为 Kubernetes Service）及通信安全策略。主 API Server 会根据此配置将请求反向代理到扩展服务。

## 5. 示例：Metrics Server {/* #示例metrics-server */}

`metrics-server` 是典型的 APIService 实现，用于聚合节点与 Pod 的 CPU、内存指标。

部署完成后，可通过如下命令查看注册信息：

```bash
kubectl get apiservice | grep metrics
```

```text
v1beta1.metrics.k8s.io   kube-system/metrics-server   True   25s
```

然后使用：

```bash
kubectl get --raw /apis/metrics.k8s.io/v1beta1/nodes
```

主 API Server 会将该请求代理至 metrics-server，实现统一访问入口。

## 6. 证书与安全配置 {/* #证书与安全配置 */}

### 6.1 后端 Ready，为什么代理仍然失败

设 Service 叫 `metrics-server`，位于 `kube-system`。先把一次请求里的不同身份分开：

| 方向 | 在验证谁 | 需要查的证据 |
|---|---|---|
| 调用方 → 主 API Server | 发起请求的用户或 ServiceAccount | 当前身份对 `metrics.k8s.io` 的具体资源和操作是否有权限 |
| 聚合层 → 扩展服务 | 后端 HTTPS 服务器 | `APIService.spec.caBundle` 对应的信任链、服务 DNS 名、证书有效期和端口 |
| 扩展服务接收代理请求 | 代表原用户转发身份的代理 | 代理客户端证书、受信的请求头 CA、允许的代理名称和身份头配置 |
| 扩展服务处理请求 | 经验证的原调用方是否获准 | 委托授权配置、相关权限和后端拒绝原因 |

服务端证书需要被聚合层信任，不要求一定由集群通用 CA 签发。`caBundle` 传递的是受信 CA 的 PEM 数据（在 YAML 中用 Base64 表示）；省略时通常使用 API Server 所在环境的系统信任根。它不能代替反向验证代理身份的 CA。不能仅凭收到用户名请求头就信任对方，也不应为了解决证书错误关闭校验。参见[聚合层配置](https://kubernetes.io/docs/tasks/extend-kubernetes/configure-aggregation-layer/)。

### 6.2 为什么能查发现接口，却拿不到 Pod 指标

```bash
kubectl get apiservice v1beta1.metrics.k8s.io -o json |
  jq '{service:.spec.service,conditions:.status.conditions}'
kubectl -n kube-system get endpointslice -l kubernetes.io/service-name=metrics-server
kubectl get --raw /apis/metrics.k8s.io/v1beta1 | jq '.resources[].name'
kubectl auth can-i list pods.metrics.k8s.io -n data
kubectl get --raw /apis/metrics.k8s.io/v1beta1/namespaces/data/pods |
  jq '.items[] | {name:.metadata.name,timestamp,window}'
```

用第一条实际返回的服务名称和命名空间调整第二条。发现请求的往返时间按[聚合层要求](https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/apiserver-aggregation/)应不超过五秒，这不是所有业务请求的统一超时值。

- 如果 `Available=False`，先读 `reason/message`。服务或端点缺失，先比对选择器、端口和就绪状态；若发现检查包含 x509 报错，核查后端证书。业务 Pod 可以访问 Service 不代表控制面也能访问。
- 如果能列出资源类型，但读取命名空间的指标返回 403，先查原调用方权限及扩展服务授权。能发现资源不代表能列举对象。
- 若有正常响应，只缺某些节点的指标，对比最近样本时间、该节点上的 Pod 和采集端日志，按[资源指标的两段链路](../../commands/06-kubectl权限指标等待与原始API.md)继续检查。APIService 注册状态为真不能证明样本完整。

## 7. 开发与部署流程 {/* #开发与部署流程 */}

实现新的 APIService 通常包括以下步骤：

1. **实现扩展 API Server**
   使用 `k8s.io/apiserver` 库编写支持 Kubernetes API 规范的独立服务。
   参考：[sample-apiserver](https://github.com/kubernetes/sample-apiserver)

2. **部署 Service 与 Deployment**
   将扩展 API Server 部署到集群，并通过 ClusterIP Service 暴露。

3. **注册 APIService 对象**
   创建 `APIService` 资源，绑定 group/version 与对应服务。

4. **验证通信**
   使用 `kubectl get --raw` 验证代理路径是否正常工作。

## 8. 适用场景 {/* #适用场景 */}

APIService 适用于以下典型场景：

- 聚合外部数据源（如监控、日志、审计系统）
- 构建多租户 API 入口层
- 向 Kubernetes 注册系统级别管理 API
- 实现平台级自定义控制平面（如 Service Catalog）

若只要持久化声明、校验字段并协调状态，通常先考虑 [CRD](./04-CRD.md)。两类扩展可以共存，Operator 也能使用聚合 API。

## 9. 局限性与演进 {/* #局限性与演进 */}

[部署扩展服务](https://kubernetes.io/docs/tasks/extend-kubernetes/setup-extension-api-server/)时，除了让进程启动，还需要完成服务发现、证书轮换、身份校验、授权和高可用设计。后端额外增加一次代理通信，但也可以直接从专用存储计算结果，不必复制全部数据到主集群。实际延迟要区分代理往返、后端排队和数据源耗时，不能只按扩展类型排序。

## 10. 总结 {/* #总结 */}

把 `APIService` 看作路由登记，把扩展 API Server 看作服务提供方。排障时分别验证发现、资源请求和真实数据。

## 11. 参考资料 {/* #参考文献 */}

- [APIService 字段定义](https://kubernetes.io/docs/reference/kubernetes-api/apiregistration/api-service-v1/)
- [示例扩展服务](https://github.com/kubernetes/sample-apiserver)
- [Metrics Server](https://github.com/kubernetes-sigs/metrics-server)
