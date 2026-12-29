---
title: "Knative"
sidebar_label: "02. Knative"
sidebar_position: 2
description: "从同名的两种 Service 出发，看请求、版本和事件分别由谁管理，区分原生能力、平台扩展与安装前提。"
tags: [Kubernetes, Serverless, Knative, Serving, Eventing]
---

# Knative

普通 Kubernetes 服务把副本数改为零，域名仍能解析，下一次请求却未必有人接。Knative 如何让一个没有业务进程的服务重新开始工作？先看集群在业务停下后还保留了什么。

## 1. Knative 简介 {/* #knative-简介 */}

Serving 管同步调用：版本、地址、按请求伸缩。Eventing 管事件从哪里来、由谁订阅、如何交付。可以只用 Serving 发布 HTTP 接口；也可以把事件投给普通 Kubernetes Service，不要求每个接收端都能缩到零。

### 1.1 核心特性 {/* #核心特性 */}

| 同一个需求 | 需要的对象或组件 | 不能替它做什么 |
|---|---|---|
| 给现有副本一个稳定入口 | 核心 Service、对应端点和服务网络 | 没有后端时自动创建副本 |
| 保住第一条请求，唤醒指定版本 | Serving 入口、Activator、伸缩控制器 | 保证请求无限等待或持久化 |
| 一条订单事件同时通知两个系统 | Broker 和两个匹配的 Trigger | 保证两个系统的写操作一起提交 |
| 新 Pod 没有合适的机器 | 调度器与已接入的节点供给器 | 仅靠提高应用副本上限制造 GPU |

## 2. Knative 架构 {/* #knative-架构 */}

图中实线是数据流，虚线是控制与反馈。为突出分工只画了一个业务版本；控制器不需要在每条请求到来时重新创建 Route。

```mermaid
flowchart TD
  U["声明 Knative Service"] -.-> S["Serving 控制器"]
  S -. "版本与副本" .-> P["Pod：queue-proxy → 用户容器"]
  S -. "配置路由" .-> G["入口网关"]
  H["客户端"] --> G
  G -->|"可直接转发"| P
  G -->|"需要缓冲"| A["Activator"]
  A --> P
  P -. "观测负载" .-> K["伸缩控制器"]
  A -. "报告需求" .-> K
  K -. "调整 Deployment" .-> P
```

例如入口中已经有 `quote` 的路由，即使没有业务副本，入口仍能指向 Activator。若把控制面和入口组件也一起撤掉，留下 CRD 并不能继续提供服务。伸缩器异常时已有副本可能还能处理部分请求；入口异常时即使全部副本健康，外部用户仍可能访问不到。

## 3. Knative Serving {/* #knative-serving */}

### 3.1 核心概念 {/* #核心概念 */}

#### 3.1.1 Service（服务） {/* #service服务 */}

同一命名空间可以存在两个名为 `quote` 的 Service，因为它们在不同的 API 组。示例用完整资源名避免命令行短名混淆。

```bash
kubectl -n demo get services.serving.knative.dev quote -o json | jq '
  {apiVersion,kind,url:.status.url,revision:.status.latestReadyRevisionName}'
kubectl -n demo get svc quote -o json | jq '
  {apiVersion,kind,type:.spec.type,alias:.spec.externalName,selector:.spec.selector}'
```

第一条读应用入口和版本。第二条读核心网络对象，可能看到别名和空选择器，也可能没有同名对象。不要因为查不到同名的核心 Service，就判定整个 Serving 安装失败。普通选择器 Service 的对照见[连接应用与服务](https://kubernetes.io/docs/tutorials/services/connect-applications-service/)。

#### 3.1.2 Configuration（配置） {/* #configuration配置 */}

Configuration 管模板。把业务镜像从 v1 改为 v2，会使控制器创建新的版本。若改的是主地址的流量比例而非模板，不需要为此创建一组不同的业务进程。

#### 3.1.3 Revision（版本） {/* #revision版本 */}

Revision 固定一次模板。它下面的 Pod 可以故障重建，也可以全部退出。把旧版本名记下来有助于回退，但还要确认对象没有被回收、旧制品仍可取到、外部数据格式仍兼容。

#### 3.1.4 Route（路由） {/* #route路由 */}

Route 描述地址到版本的映射。网络适配器负责把规则交给实际入口。浏览器不会依次访问 Service、Configuration、Revision、Route 四个 API 对象。控制器预先准备好路径，网关收到请求时才使用它。

### 3.2 流量管理 {/* #流量管理 */}

#### 3.2.1 金丝雀部署 {/* #金丝雀部署 */}

假设 `quote-00001` 占 95%，`quote-00002` 占 5%。这是请求分配规则，不是要求集群运行 19 个旧 Pod 和 1 个新 Pod。若新版每次执行更慢，它甚至可能需要更多并发容量。

#### 3.2.2 基于标签的路由 {/* #基于标签的路由 */}

给新版单独的 `preview` 标签，可以在主地址仍然全部指向旧版时验证新版。标签地址本身仍需访问控制。用[流量规则和实际状态](./03-Knative-Serving.md)核对访问的是最新创建、最新就绪，还是固定的旧版。

### 3.3 自动扩缩容 {/* #自动扩缩容 */}

#### 3.3.1 KPA (Knative Pod Autoscaler) {/* #kpa-knative-pod-autoscaler */}

KPA 根据目标版本的在途请求或请求速率估算容量。零副本时由 Activator 观察到需求，已有副本时 queue-proxy 提供负载信息。伸缩控制器改变目标数，最终仍需 Kubernetes 创建、调度和启动 Pod。

#### 3.3.2 配置参数 {/* #配置参数 */}

先看 `spec.template.metadata.annotations` 的伸缩类和指标，再看 `spec.template.spec.containerConcurrency`。前者决定按什么负载调副本，后者约束单份进入应用的并发。把一个改小可能更早扩容，把另一个改小则可能更早排队。两者如何一起计算见 [Serving 第 5 节](./03-Knative-Serving.md)。

## 4. Knative Eventing {/* #knative-eventing */}

### 4.1 事件驱动架构 {/* #事件驱动架构 */}

```mermaid
flowchart LR
  S["订单系统或 Source"] --> B["Broker"]
  B -->|"匹配 Trigger A"| Q["库存服务"]
  B -->|"匹配 Trigger B"| E["通知服务"]
```

箭头表示交付关系，不表示每个 Trigger 都要单独启动一个进程。库存服务已完成而通知服务失败时，要分别检查各订阅，不要简单重发整笔订单。

### 4.2 核心组件 {/* #核心组件 */}

#### 4.2.1 Broker（事件代理） {/* #broker事件代理 */}

Broker 暴露接收地址。先核实类型、实际后端和 Ready；API 对象存在不代表有可持久化的队列。

#### 4.2.2 Trigger（触发器） {/* #trigger触发器 */}

Trigger 把过滤条件和订阅地址关联起来。同一 Broker 上可以有多条重叠的规则，不是匹配第一条就停止。

#### 4.2.3 Source（事件源） {/* #source事件源 */}

Source 把上游变化转成事件。它可以直接投给指定服务，也可以先进入 Broker。前者没有经过后者的筛选规则。接收者若是 Knative Service，投递的 HTTP 请求还会走上面的版本与伸缩路径。

### 4.3 CloudEvents 标准 {/* #cloudevents-标准 */}

```json
{
  "specversion": "1.0",
  "source": "/orders",
  "id": "evt-104",
  "type": "com.example.order.created",
  "datacontenttype": "application/json",
  "data": {"orderId": "o-72"}
}
```

`source + id` 标识事件，`orderId` 标识业务订单。同一订单可以有创建、支付、取消三条不同事件。为什么只按订单号去重会误删正常操作，见[事件投递与重试](./04-Knative-Eventing.md)。

## 5. 安装和配置 {/* #安装和配置 */}

### 5.1 使用 YAML 安装 {/* #使用-yaml-安装 */}

以自建社区集群为例，先根据目标 Kubernetes 版本选定彼此兼容的 Serving、网络适配器和可选 Eventing 版本，固定发布清单。依次核对：

1. CRD 已建立，API 能发现资源，准入 Webhook 有可用后端。只安装 CRD，集群虽然认识字段，却没有控制器负责交付。
2. Serving 核心组件正常。选择与现场网关相符的网络适配器，并确认网关本身、DNS 和证书；装一个适配器不等于底层网关已经就绪。
3. 只有需要事件时才接入 Eventing 以及匹配的 Broker、Channel 或 Source 实现。安装核心组件不会自动提供所有外部系统的连接器。
4. 从业务入口验证一次冷请求、热请求和明确版本的响应。仅验证系统 Pod 全部 Running 不够。

### 5.2 使用 Operator 安装 {/* #使用-operator-安装 */}

Operator 用自定义资源描述平台本身的期望状态。它维护 Serving 安装，Serving 控制器再维护业务版本，这是两级协调。下面先识别环境，不在已有托管组件上重复安装。

```bash
kubectl api-resources --api-group=operator.knative.dev
kubectl api-resources --api-group=serving.knative.dev
kubectl api-resources --api-group=eventing.knative.dev
kubectl -n knative-serving get deploy,svc
```

若由 Operator 管理，先查 `kubectl get knativeservings.operator.knative.dev -A` 和它的状态；若由云平台管理，从组件记录核实版本和配置来源。没有 Operator API 只能说明不能通过该 API 管理，不能证明 Serving 不存在。不要同时让手写清单、Operator 和云控制台覆盖同一配置。

## 6. 监控和调试 {/* #监控和调试 */}

### 6.1 查看服务状态 {/* #查看服务状态 */}

```bash
kubectl -n demo get services.serving.knative.dev quote
kubectl -n demo get configurations.serving.knative.dev quote
kubectl -n demo get routes.serving.knative.dev quote
kubectl -n demo get revisions.serving.knative.dev -l serving.knative.dev/service=quote
```

按顺序回答：服务对外公布了什么、哪个版本已创建、目标实际指向哪里、对应版本能否运行。没有查看共享组件的权限时，先收集业务对象、版本、时间和入口响应。

### 6.2 日志调试 {/* #日志调试 */}

发布变更未生效先查控制器事件，零副本未唤醒查 Activator 与伸缩决策，已绑定但不接流查应用和 queue-proxy。系统组件日志与业务 Pod 日志不在同一个地方，详见[按请求定位](./08-从零副本到首个响应.md)。

### 6.3 性能监控 {/* #性能监控 */}

至少分开观察需求量、期望副本、就绪容量和真实响应时间。以版本为维度，再按首次请求和常态请求比较。整个服务的平均值可能掩盖 5% 灰度流量全部失败。

## 7. 最佳实践 {/* #最佳实践 */}

### 7.1 应用配置优化 {/* #应用配置优化 */}

让应用监听正确端口和容器网络地址，用就绪检查表达业务是否可用；把必须保留的数据放到 Pod 生命周期以外。缩零前应明确如何处理在途请求、临时文件和尚未确认的消息。

### 7.2 网络配置 {/* #网络配置 */}

先识别集群内地址、外部主地址和标签地址分别经由哪个入口。若集群内可达而外部失败，从外部 DNS、TLS、Host、路径和网关规则逐层对照，不能用直连 Pod 成功代替完整验收。

## 8. 故障排除 {/* #故障排除 */}

### 8.1 常见问题 {/* #常见问题 */}

| 现象 | 先找的证据 |
|---|---|
| API 不认识 Service | 命令使用的 API 组、CRD 与已提供版本 |
| API 认识但对象创建被拒绝 | 准入响应、字段约束与 Webhook 后端 |
| 对象创建后长期没有状态 | 控制器是否工作、是否能读取对象和写回状态 |
| Revision 已就绪，主地址仍不通 | Route 条件、入口实际规则与请求主机名 |
| 收到了事件但没有业务结果 | Trigger 匹配、投递响应与业务提交记录 |

## 9. 总结 {/* #总结 */}

**自检：** 应用处理订单事件一定要安装 Serving 吗？

**答案：** 不一定。Broker 和 Trigger 可以将事件投给支持相应协议的普通接收端。只有希望它具备 Serving 的版本路由、请求唤醒等语义时，才需要这条 Serving 路径。反过来，纯 HTTP 服务也不用先建 Broker。

## 10. 参考资料 {/* #参考文献 */}

[Serving 架构](https://knative.dev/docs/serving/architecture/) · [固定版本清单安装](https://knative.dev/docs/install/yaml-install/serving/install-serving-with-yaml/) · [Operator](https://knative.dev/docs/install/operator/knative-with-operators/) · [事件源](https://knative.dev/docs/eventing/sources/) · [ACK 应用模型](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/introduction-to-the-knative-service-model) · [ACK 组件管理](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/deploy-knative)
