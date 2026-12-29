---
title: "Knative Serving"
sidebar_label: "03. Knative Serving"
sidebar_position: 3
description: "沿报价服务拆解 Revision、流量回退、KPA 并发与窗口、缩至零、域名和探针。"
tags: [Kubernetes, Serverless, PartIII, 学习路线]
---

# Knative Serving

新版部署成功，主域名还在返回旧结果；主域名切回旧版后，新版又多出一个 Pod。要解释这两件事，先看谁创建版本，谁决定请求去向，谁负责唤醒副本。

## 1. Knative Serving 概述 {/* #knative-serving-概述 */}

下文用社区 Serving 接口推演一次发布。若还分不清同名的两种 Service，先读[Knative 的对象与组件](./02-Knative.md)。

## 2. 核心架构 {/* #核心架构 */}

先从创建一次服务看控制关系。这里的 Service 是 `serving.knative.dev/v1` 下的类型，不是同名的 Kubernetes 核心 Service。修改模板时，Configuration 产生新的 Revision；只调整 Route 的权重不必重建每个版本。

```mermaid
flowchart TD
    S["Knative Service"] --> C["Configuration：管理版本"]
    S --> R["Route：分配流量"]
    C --> V["Revision：本次版本快照"]
    V --> D["Deployment"]
    D --> P["Pod：queue-proxy 与业务容器"]
    V --> A["PodAutoscaler"]
    A --> K["伸缩控制器"]
    K -->|调整目标副本| D
    R --> G["入口路由配置"]
```

图中的箭头是控制关系，不是 HTTP 请求依次经过的进程。Revision 可以在零副本时继续存在，路由配置也不会随最后一个 Pod 退出而消失。

## 3. 核心资源 {/* #核心资源 */}

### 3.1 Service（服务） {/* #service服务 */}

以下 YAML 用于读字段，不是可以直接发布的业务镜像。假设 `demo` 中有一个返回报价的 `quote` 服务，应用监听 8080，在响应和日志中记录平台提供的 `K_REVISION`。这样才能知道哪一个版本处理了某次请求。

```yaml
apiVersion: serving.knative.dev/v1
kind: Service
metadata:
  name: quote
  namespace: demo
spec:
  template:
    metadata:
      annotations:
        autoscaling.knative.dev/class: "kpa.autoscaling.knative.dev"
        autoscaling.knative.dev/metric: "concurrency"
        autoscaling.knative.dev/target: "10"
        autoscaling.knative.dev/target-utilization-percentage: "70"
        autoscaling.knative.dev/min-scale: "0"
        autoscaling.knative.dev/max-scale: "12"
    spec:
      containerConcurrency: 8
      containers:
        - image: registry.example.com/quote:v1
          ports:
            - containerPort: 8080
          resources:
            requests:
              cpu: 500m
              memory: 512Mi
```

`spec.template` 描述一个版本怎样运行，`spec.traffic` 描述请求应该去哪。这里未写流量规则，正常情况下主地址会跟随最新就绪版本。若下一版只准预览，必须在改模板前或同一次受控变更中明确固定原有流量，不能等新版就绪后才补规则。

### 3.2 Configuration（配置） {/* #configuration配置 */}

配置控制器根据模板管理 Revision。假设 `v1` 形成 `quote-00001`，把镜像改成 `v2` 后创建 `quote-00002`。下面两个字段可能暂时不同：

```bash
kubectl -n demo get configurations.serving.knative.dev quote -o json | jq '
  {generation:.metadata.generation, seen:.status.observedGeneration,
   created:.status.latestCreatedRevisionName, ready:.status.latestReadyRevisionName}'
```

```text
created=quote-00002   ready=quote-00001
```

这说明新版本已经创建，但最新就绪记录仍是旧版。先看第二版的 Conditions、镜像解析、调度和启动，不要把创建成功当成切流成功。如果代次尚未追平，还可能只是在读上一轮的状态。

### 3.3 Revision（版本） {/* #revision版本 */}

Revision 的规格是固定的，状态和副本数会变化。版本名不等于容器镜像标签，也不等于当前有一台机器在跑。示例使用上面两个名字，实际以查询结果为准。

```bash
kubectl -n demo get revisions.serving.knative.dev -l serving.knative.dev/service=quote
kubectl -n demo get revisions.serving.knative.dev quote-00002 -o json | jq '
  {image:.spec.containers[0].image, hard:.spec.containerConcurrency,
   current:.status.actualReplicas, wanted:.status.desiredReplicas,
   conditions:[.status.conditions[]? | {type,status,reason,message}]}'
```

字段为空和数值为零是两件事。用对应的 Deployment、Pod 与事件复核。如果镜像拉取、外部配置或模型文件有问题，即便老版本对象还在，也不保证它今天还能重新启动。

### 3.4 Route（路由） {/* #route路由 */}

Service 管理的 Route 把期望流量解析成具体版本及地址。下文修改的都是 **Knative Service 的流量字段**；直接改它派生的 Route，可能被上层控制器改回。

```bash
kubectl -n demo get routes.serving.knative.dev quote -o json | jq '
  {url:.status.url, wanted:.spec.traffic, resolved:.status.traffic,
   conditions:[.status.conditions[]? | {type,status,reason}]}'
```

`revisionName` 固定版本；`latestRevision: true` 是随配置演进的引用；`tag: latest` 仅仅是取了一个叫 latest 的标签。这三者不能互换。`status.traffic` 是控制器解析结果，还不是实际访问统计。

## 4. 流量管理 {/* #流量管理 */}

### 4.1 金丝雀部署 {/* #金丝雀部署 */}

下面三个阶段都使用同一个主地址。假设第二版已经就绪，并且示意中的名称确实存在。首行让第二版可通过标签地址预览；第二行只改权重；第三行把主地址的新流量全部指回第一版。

| 阶段 | 第一版 | 第二版 | 观察什么 |
|---|---:|---:|---|
| 预览 | 100% | 0%，标签 preview | 新域名能否访问、结果是否正确、首次响应多慢 |
| 灰度 | 95% | 5%，保留标签 | 只统计主地址，按 Revision 比较错误率和延迟 |
| 回退 | 100% | 0%，按需移除标签或整个目标 | 确认主地址已收敛，排查标签、在途流和重试 |

灰度阶段的 Service 片段如下。若要求停止一切新请求进入第二版，还应移除对应的独立访问路径并验证，而不是只把第二行的权重设为零。

```yaml
spec:
  traffic:
    - revisionName: quote-00001
      percent: 95
    - revisionName: quote-00002
      percent: 5
      tag: preview
```

**为什么 20 个请求都没有命中新版？** 假设每次独立按权重选择，全部落在旧版的概率是 `0.95²⁰ ≈ 36%`。少量样本不能否定权重。反过来，若主地址共 1000 次请求，新版处理 50 次且失败 5 次，旧版全部成功，总错误率只有 0.5%，新版却是 10%。检查每版分母，排除单独打向标签地址的探测流量。流式请求要按请求计数，不能把一条流中的每个 Token 当成一次路由。

### 4.2 基于标签的路由 {/* #基于标签的路由 */}

```bash
kubectl -n demo get services.serving.knative.dev quote -o json | jq '
  {main:.status.url, traffic:[.status.traffic[]? |
    {tag,url,revisionName,percent,latestRevision}]}'
```

用状态返回的实际 URL，不凭版本号拼地址。若 `preview` 有 URL，即使在主地址占 0%，对该地址的访问仍可唤醒副本。标签是路由能力，不是身份验证。若需要测试人员专用入口，要独立验证暴露范围和访问策略。

固定比例也不是用户分群。一次用户会话的两次请求可能被不同版本处理；需要会话一致性时，应让入口按明确规则固定实验组，并让应用处理会话和数据兼容。上游的[渐进式放量](https://knative.dev/docs/serving/rolling-out-latest-revision/)还可能让当前流量与最终权重短时不同，先核对是否启用。

### 4.3 域名和路径路由 {/* #域名和路径路由 */}

不要在 `spec.traffic[]` 里写 `url.domain` 或 `url.path`。流量目标选择版本，标签地址由控制器报告。域名后缀、单域映射和路径改写分别属于域名配置、DomainMapping 和入口路由能力，见第 7 节。

### 4.4 为什么发布回退不是 Deployment 回滚

普通 Deployment 更新 Pod 模板会创建或复用 ReplicaSet，滚动替换期间 Service 选择器可能同时选中两版 Pod。此时新旧副本数并不承诺精确的请求权重。Knative 可以同时保留两个 Revision 的独立后端和伸缩状态，再按请求选择版本。一次只改 `traffic` 的回退不需要重新构建镜像，也不是给派生 Deployment 执行 `rollout undo`。

回退前先验证目标版本仍存在、能从零启动且能读取当前数据。回退后按入口主机名和请求开始时间核实实际命中。若 v2 已写入 v1 不能读的新格式，切流不会还原数据库；要单独解决兼容性。已有长连接如何结束，见[请求时间线](./08-从零副本到首个响应.md)。

## 5. 自动扩缩容 {/* #自动扩缩容 */}

### 5.1 KPA (Knative Pod Autoscaler) {/* #kpa-knative-pod-autoscaler */}

把第 3 节的几个数字放在一起看。KPA 对一个 Revision 计算副本需求，不是给整个主域名统一分配副本。假设稳态下该版本的平均总在途请求为 27，暂时忽略窗口切换、速率限制和就绪延迟。

```text
注解给出的软目标 target                 = 10
容器入口的硬上限 containerConcurrency    = 8
计算时采用较小的非零限制                = 8
乘以目标利用比例                        = 8 × 70% = 5.6
估算目标副本数                          = ceil(27 / 5.6) = 5
```

5.6 是多份副本在时间窗口内的平均目标，不是允许处理半个请求。两份就绪副本即使都跑满，按硬上限也只有 16 个同时进入应用的名额。其余需要等待或可能失败。调低软目标可以更早扩容；调低硬上限可以保护非线程安全或显存敏感的处理器，但也可能增加排队。`containerConcurrency: 0` 表示不以该字段限制每份并发，不能理解为不接收请求。

### 5.2 扩缩容指标 {/* #扩缩容指标 */}

下面几种指标不是同一个量的不同叫法。

#### 5.2.1 并发度（Concurrency） {/* #并发度concurrency */}

一次请求从到达到完成，在所选观测点上占用一段时间。稳定无积压增长时，平均在途量约为每秒通过量乘以平均停留秒数。假设两组请求都是 100 次/秒，第一组平均 50 毫秒，第二组平均 2 秒，对应约 5 和 200 个在途请求。慢查询或长推理会让并发升高，不一定是流量增加。

#### 5.2.2 RPS (Requests Per Second) {/* #rps-requests-per-second */}

当请求代价接近、吞吐容易估算时，可按 RPS 设置软目标。以下是 `spec.template.metadata.annotations` 片段，实际伸缩目标还受利用比例等配置影响。

```yaml
autoscaling.knative.dev/metric: "rps"
autoscaling.knative.dev/target: "100"
```

若变慢的是所有副本共用的下游，把并发上涨一律解释成副本不够，可能让更多连接一起压向同一个瓶颈。要同时看每版的请求量、在途量、应用处理时间和依赖等待。

#### 5.2.3 CPU 利用率 {/* #cpu-利用率 */}

使用 [HPA 类的 CPU 指标](https://knative.dev/docs/serving/autoscaling/autoscaling-metrics/)时，先确认相应组件、资源指标和 CPU request。这组注解替换上面的 KPA 选择，不是让两者同时改同一个工作负载。

```yaml
autoscaling.knative.dev/class: "hpa.autoscaling.knative.dev"
autoscaling.knative.dev/metric: "cpu"
autoscaling.knative.dev/target: "70"
autoscaling.knative.dev/min-scale: "1"
```

没有业务 Pod 时没有它的 CPU 样本，不能套用 KPA 接住首条 HTTP 请求的机制。若需求有明显日周期，比较[提前扩容与实时反馈](../../kubernetes/controllers/09-HPA.md)各自的时延。

### 5.3 峰值已经消失，为什么副本数没立刻降下来

假设稳定窗口为 60 秒，短窗口比例为 10%，即 6 秒。前 54 秒总并发一直为 10，后 6 秒突然变成 110。按时间均匀采样，长窗口均值只有 20，短窗口均值却是 110。两者可能都正确。

KPA 用短窗口识别突发，当短时需求相对就绪副本容量超过配置的阈值时可进入 Panic 模式。此时优先扩容、抑制缩容。持续一段稳定窗口不再需要紧急扩容后，才退出该模式。短窗口不是“每 6 秒扩一次”的定时器。判断副本为何没降，要再看下限、缩容延迟和最近一次峰值。

### 5.4 下限为零，为什么仍有一份实例

| 字段 | 它约束的时间点 | 常见误解 |
|---|---|---|
| `initial-scale` | 新 Revision 首次创建时的初始目标，还受下限及全局是否允许初始为零影响 | 新版先起一份就说明不能缩零 |
| `activation-scale` | 已经缩零后再次唤醒时的起步规模 | 每次收到一个请求就固定增加这么多副本 |
| `min-scale` 与 `max-scale` | 该版本的副本边界 | 上限等于已经备好的容量 |
| `scale-down-delay` | 决定减少副本前保留较高需求一段时间 | 只对最后一个 Pod 有效 |
| `scale-to-zero-pod-retention-period` | 决定缩零后最后一个 Pod 至少保留多久 | 这是整条冷启动的超时 |
| `scale-to-zero-grace-period` | 全局设置，移走最后一个 Pod 前给内部网络编程的等待上界 | 保证最后一个 Pod 至少再活这么久 |

上表是上游字段短名。支持逐版本设置的项使用 `autoscaling.knative.dev/` 前缀。先核实使用 KPA、全局允许缩零，再查对应 Revision 和集群配置。不能把所有时间简单相加后承诺精确删除时刻。

```bash
kubectl -n demo get revisions.serving.knative.dev quote-00002 -o json | jq '
  .metadata.annotations | with_entries(select(.key | startswith("autoscaling.knative.dev/")))'
kubectl -n knative-serving get cm config-autoscaler -o json | jq '
  .data | del(._example)'
```

假设 `min-scale=0`、`initial-scale=1`、`activation-scale=3`。新版本可以先启动一份完成初始化，闲置后降到零，再来请求时以至少三份为激活目标；这不是说首个请求要等三份全好才会被处理。若最后一份一直不走，核对标签地址、探测流量是否进入实际业务路径，以及平台是否另有保留实例策略。

## 6. 运行时行为 {/* #运行时行为 */}

### 6.1 请求处理流程 {/* #请求处理流程 */}

根据 [Knative 请求路径](https://knative.dev/docs/serving/request-flow/)，当目标 Revision 没有可用副本时，入口可先把请求交给 Activator 暂存。下图合并了多个控制循环，只画关键依赖。

```mermaid
sequenceDiagram
    participant I as 入口
    participant A as Activator
    participant S as KPA 伸缩控制
    participant K as Kubernetes
    participant Q as 就绪副本的 queue-proxy
    participant B as 业务容器
    I->>A: 目标版本没有可用副本
    A-->>S: 报告请求需求
    S->>K: 调整目标副本数
    Note over K: 控制器创建 Pod，调度后由节点启动容器
    K-->>A: 观察到可用端点
    A->>Q: 转发仍在等待的请求
    Q->>B: 交给应用处理
    B-->>Q: 返回响应
    Q-->>A: 返回响应
    A-->>I: 返回响应
```

Activator 不负责创建 Pod，queue-proxy 也不负责启动业务进程。容量充足时入口可以直接把请求送到副本的 queue-proxy。是否继续经过 Activator 取决于版本、负载与[目标突发容量](https://knative.dev/docs/serving/load-balancing/)；这个参数不是客户端允许并发数，也不是持久化消息队列的深度。

### 6.2 冷启动优化 {/* #冷启动优化 */}

假设客户端超时为 8 秒。一条请求从零副本开始，调度等了 2 秒，镜像拉取 4 秒，加载模型与就绪检查 7 秒，执行耗时 1 秒。若这些阶段串行，最早需要 14 秒。最后看到一个健康 Pod，不代表刚才的请求成功过。

```bash
kubectl get ksvc,revision -n demo
kubectl get pods -n demo -l serving.knative.dev/service=quote -o wide
kubectl get events -n demo --sort-by=.metadata.creationTimestamp
```

把入口请求时间与首个 Pod 的调度、容器启动、就绪和应用首条记录对齐。若只是拉取慢，预置镜像能减少 4 秒，但余下 10 秒仍超时。要评估保留热副本、降低初始化时间或把可延迟任务改成异步提交。`min-scale: "1"` 表示希望保留至少一个副本，不是故障期间的就绪保证。

**问题：** 新部署已经有一个 Ready 副本，为什么灰度请求仍会冷启动？

**答案：** 先按请求命中的 Revision 对齐流量权重、标签路由和就绪端点。常驻的是旧版本，不代表新版本也有热副本。检查目标 Revision 自己的[上下界设置](https://knative.dev/docs/serving/autoscaling/scale-bounds/)，不要只看服务总副本。

### 6.3 副本数已经到了，为什么第一条请求还是失败

把控制器的目标、Deployment 已创建、Pod Ready、入口可转发和应用第一次正确响应分别记时。若看到的是第二次请求返回 200，不能回填为第一次成功。继续读[从零副本到首个响应](./08-从零副本到首个响应.md)，对照双端点、超时和流式响应的完整案例。

## 7. 网络和安全 {/* #网络和安全 */}

### 7.1 域名配置 {/* #域名配置 */}

集群级 `config-domain` 定义默认域名后缀，是否能解析还要看 DNS。若只想给一个服务配置 `quote.example.com`，可在支持的社区环境中用下列 DomainMapping。需要域名已授权给该命名空间，例如平台管理员已处理 ClusterDomainClaim。先从 API 发现核对版本，不能仅凭 YAML 通过就认定域名归属和证书正确。

```yaml
apiVersion: serving.knative.dev/v1beta1
kind: DomainMapping
metadata:
  name: quote.example.com
  namespace: demo
spec:
  ref:
    apiVersion: serving.knative.dev/v1
    kind: Service
    name: quote
```

### 7.2 TLS 证书 {/* #tls-证书 */}

假设入口确实暴露 HTTPS，且应用提供无副作用的 `/version`。以下是请求形状示例，域名与保留地址需替换；一次 GET 就可能唤醒副本，不能当成纯只读的集群查询。

```bash
curl -sS -i --max-time 8 https://quote.example.com/version
curl -sS -i --max-time 8 --resolve quote.example.com:443:192.0.2.20 \
  https://quote.example.com/version
```

第二条只为本次连接指定目标 IP，仍带原域名的 TLS SNI 和 HTTP 主机名。若配置了显式代理，要先确认真正由谁解析和连接。普通请求失败而指定地址成功时，比较 DNS 答案与入口地址；两者都在握手时报错，检查证书覆盖范围、链和监听器；收到 HTTP 404，再区分网关未命中规则还是应用本身返回。直接请求 IP 再补 Host 头，不能复现同一次 TLS 主机名协商。

### 7.3 网络插件 {/* #网络插件 */}

先看 `knative-serving/config-network` 与实际网关控制器，再按安装的适配器检查规则下发。Kourier、Istio、Contour 的对象和日志入口不一样。集群有 Kubernetes Ingress 控制器，不代表它会处理 Knative 生成的内部路由。迁移 ACK 的网关和自定义注解时，参考[从 ACK 手册到自建集群](../../public-cloud/alibaba-cloud/ack/02-从ACK手册到自建集群.md)。

## 8. 监控和可观测性 {/* #监控和可观测性 */}

### 8.1 指标收集 {/* #指标收集 */}

先查采集配置和实际导出的指标，再画图。`ServiceMonitor` 选择的是 Service 对象，端口名要匹配 Service 端口；仅创建一个监视对象不代表采集器已选中它。上游 OpenTelemetry 仪器名称和最终 Prometheus 时序名也不一定相同。

### 8.2 关键指标 {/* #关键指标 */}

| 观测量举例 | 配合什么解释 |
|---|---|
| `kn.revision.concurrency.stable` 与 `kn.revision.concurrency.panic` | 对照长短窗口，解释尖峰与当前平均值的差异 |
| `kn.revision.concurrency.target` | 对照硬并发、软目标和利用比例，验证分母 |
| `kn.revision.pods.desired` | 与实际 Deployment 和就绪端点比较，定位供给滞后 |
| `kn.revision.capacity.excess` | 结合突发容量、实际路由和代理日志判断是否留有余量 |

### 8.3 分布式追踪 {/* #分布式追踪 */}

按 Revision、主地址或标签地址、请求开始时间分别聚合。请求标识适合留在日志和追踪里，不宜作为每条时序的标签。组件采样率不同或前后代理没有传播上下文时，缺失一段 Span 不代表请求没有经过这层。

## 9. 故障排除 {/* #故障排除 */}

### 9.1 常见问题 {/* #常见问题 */}

| 现象 | 最先对照 | 为什么 |
|---|---|---|
| 修改后仍返回旧内容 | Configuration 的两个版本名和 Route 的实际目标 | 有新版不等于主地址已指向新版 |
| 主地址只指向旧版，新版仍被访问 | 标签 URL、重试、请求开始时间 | 权重只解释该入口的流量 |
| 无流量仍保留一份 | 实际伸缩类、下限、最后活动和保留策略 | 仅一条注解不能决定删除时刻 |
| 首条失败，下一条成功 | 入口与容器时间线 | 冷启动可能超过调用方预算 |

### 9.2 调试技巧 {/* #调试技巧 */}

```bash
kubectl -n demo get deployments,pods -l serving.knative.dev/revision=quote-00002
kubectl -n demo get events --sort-by=.metadata.creationTimestamp
kubectl -n knative-serving logs deployment/autoscaler --since=15m --tail=100
```

最后一条只是常见上游部署中的一个日志入口，多副本时需覆盖相应实例。没有系统命名空间权限时，先提供版本、请求标识、业务对象状态和准确时间窗。

## 10. 最佳实践 {/* #最佳实践 */}

### 10.1 应用配置优化 {/* #应用配置优化 */}

给启动、响应和关闭各自的时间预算。就绪检查反映业务能否接单，不能仅靠镜像里的 `HEALTHCHECK`。终止时明确拒绝新任务、保存必要状态、完成在途请求或安全交接；固定休眠不能代替这些动作。

### 10.2 流量管理策略 {/* #流量管理策略 */}

发布前先证明旧版仍能恢复，发布时按版本核算失败率，回退后复查所有地址。若新版只获 5% 的请求，同时又允许缩零，要单独统计首次请求失败率，否则预览流量可能恰好让它常热，掩盖真实问题。

### 10.3 同一次冷启动，三个面板为什么说法不同

假定某修订版已缩至零，入口按需经过 Activator，应用前有 queue-proxy，另外接入了网格。不是每个部署都有完全相同的代理链。

```text
12:00:01  gateway     收到请求 r7
12:00:03  pod         已调度，拉镜像
12:00:11  revision    出现就绪后端
12:00:12  application 处理耗时 180ms
12:00:15  collector   第一次成功抓取该实例
```

网关看到约 11 秒，应用只看到 180ms，两者的计时起点不同。中间至少还有激活、排队、拉取和就绪等待。管理机用 `kubectl get ksvc,revision,pod -n shop -o wide` 找出流量实际选中的修订，再对齐事件和入口请求 ID。若容器早已就绪而网关仍重试，比较路由与代理端点传播，而不是一味增加最小实例数。

[代理遥测](../../service-mesh/istio/03-security-observability/10-Metrics-Access-Log-Trace-Telemetry-Prometheus-Grafana与Kiali.md) 可能按源、目的分别计数，还可能记录多个重试；[监控采集](../../../sre/observability/kubernetes/10-Kubernetes监控指标分层与接入清单.md) 按周期获取样本。计数器第一次抓到 1、下一次还是 1，区间增量可为零，却不能否认首次抓取前有请求。若实例在第一次抓取前就消失，连样本都没有。先查目标和 `up`，再查计数增量，不能把缺失补零后宣布没有流量。

ACK 诊断报告描述采集当时的状态。12:05 的正常报告不能推翻 12:00 的失败；保留修订名、Pod UID、采样范围和代理日志，以入口总耗时与热实例对照确认冷启动代价。

## 11. 总结 {/* #总结 */}

**自检：** 新版创建成功、主地址返回 200、集群已有三个 Ready Pod，能证明新版已经正常接流吗？

**解答：** 不能。三项证据都可能与旧版相容。还要核对解析后的流量目标、命中的实际 Revision、该版本的响应内容和请求延迟。

## 12. 参考资料 {/* #参考文献 */}

[API 字段](https://knative.dev/docs/serving/reference/serving-api/) · [流量与标签](https://knative.dev/docs/serving/traffic-management/) · [并发](https://knative.dev/docs/serving/autoscaling/concurrency/) · [KPA 窗口](https://knative.dev/docs/serving/autoscaling/kpa-specific/) · [副本边界](https://knative.dev/docs/serving/autoscaling/scale-bounds/) · [缩至零](https://knative.dev/docs/serving/autoscaling/scale-to-zero/) · [域名映射](https://knative.dev/docs/serving/services/custom-domains/) · [指标语义](https://knative.dev/docs/serving/observability/metrics/serving-metrics/) · [Deployment 更新](https://kubernetes.io/docs/tutorials/kubernetes-basics/update/update-intro/)
