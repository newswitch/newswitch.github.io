---
title: "kubectl auth、top、wait 与 get --raw：权限、指标和状态收敛"
sidebar_label: "06. kubectl auth、top、wait 与 get --raw：权限、指标和状态收敛"
sidebar_position: 6
description: "使用 kubectl auth 验证 RBAC，top 查询 Metrics API，wait 等待 Condition，并通过 get --raw 诊断原始 API 路径。"
tags: [Kubernetes, kubectl, RBAC, Metrics API, wait, API]
---

# kubectl auth、top、wait 与 get --raw：权限、指标和状态收敛

这组命令回答四个常见问题：身份有没有权限、对象用了多少资源、状态是否已经收敛、API 原始响应是什么。它们适合自动化验收，但必须理解数据来源与边界。

## 1. auth whoami 与 can-i `[R]`

```bash
kubectl auth whoami
kubectl auth can-i get pods -n ai-prod
kubectl auth can-i create pods --subresource=exec -n ai-prod
kubectl auth can-i get pods/inference --subresource=log -n ai-prod
kubectl auth can-i get /readyz
kubectl auth can-i delete nodes
kubectl auth can-i --list -n ai-prod
kubectl auth can-i get pods -n ai-prod --as=system:serviceaccount:ai-prod:inference
```

单项 `can-i` 通过 SelfSubjectAccessReview 询问当前身份的授权结果。`--as` 先要求调用方有模拟权限，能模拟不等于目标主体凭证可用。非资源 URL 直接写路径，能读取 `/readyz` 不等于能列出 Pod。

### 1.1 读得到 Pod，为什么仍然看不到日志

假设同一身份在同一命名空间查询，得到以下示意结果：

```text
get    pods/inference                     yes
get    pods/inference --subresource=log    no
create pods           --subresource=exec   no
```

在 [kubectl auth can-i](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_auth/kubectl_auth_can-i/) 的位置参数里，`pods/inference` 是资源类型加**对象名**。在 RBAC 规则中，`pods/log` 才是用斜杠表示的资源加**子资源**。把后一种写法直接搬到命令行，可能查成名叫 log 的 Pod。

只需读日志时，应核对该命名空间的 `get pods/log` 授权，不必开放执行命令权限。上例的 `create` 检查 POST 执行请求；若客户端采用不同的连接方式，按实际请求动词复核。授权通过后仍读不到日志，再区分容器名、日志轮转和 API Server 到 kubelet 的链路。

`--list` 可能不完整反映 Webhook Authorizer 或条件化策略，也不应被当作授权证明导出给非授权人员。

### 1.2 同一条命令，本地成功而 CI 报 403，怎样做最小对照

用失败任务的**实际运行环境**执行身份自查，不使用 `--as`。以下示例需要 jq，只取用户名和组；不要把未脱敏的身份信息发布到公共日志。

```bash
kubectl auth whoami -o json | jq '.status.userInfo | {username, groups}'
kubectl auth can-i get deployments.apps/atlas-chat -n shop
kubectl auth can-i list deployments.apps -n shop
```

| 查询 | 对应 API | 结论边界 |
| --- | --- | --- |
| [auth whoami](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_auth/kubectl_auth_whoami/) | [SelfSubjectReview](https://kubernetes.io/docs/reference/kubernetes-api/definitions/self-subject-review-v1-authentication/) | 看本次请求的有效身份。客户端没有该命令或服务端不支持时，不能据此判定令牌已过期 |
| 单项 [can-i](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_auth/kubectl_auth_can-i/) | SelfSubjectAccessReview | 评估指定请求属性。`get` 指定名称和 `list` 集合可以得到相反结果 |
| `can-i --list` | [SelfSubjectRulesReview](https://kubernetes.io/docs/reference/kubernetes-api/definitions/self-subject-rules-review-v1-authorization/) | 查看命名空间内可枚举的规则。某些授权器不支持完整列举，结果可能不完整，不能用来代替逐次授权 |

这些检查要向 API 提交自查请求，不会创建业务工作负载，但自查接口本身可能不可用。脚本要分清明确的 `no` 与插件启动失败、请求超时、接口本身被拒；只看“退出码不为零”不能给出根因。

示例：开发机是 `devuser / shop-readers`，两项结果是 `yes / no`；CI 是 `ci-bot / ci-readers`，两项均为 `no`。先查[实际选中的用户项](../operations/access/04-kubeconfig与跨集群访问.md)，再确认服务端主体是否符合预期。若身份正确，查[具名授权的正反例](../security/cluster/09-Kubeconfig用户认证授权.md)。若自查为 yes、实际仍失败，核对应用是否先做了 list、使用另一份配置，或另一次写请求被准入拒绝。

## 2. top 与 Metrics API `[R/A]`

```bash
kubectl top node
kubectl top node gpu-01
kubectl top pod -n ai-prod
kubectl top pod -n ai-prod --containers
kubectl top pod -A --sort-by=cpu
```

`top` 依赖资源指标 API，通常由 Metrics Server 提供 `metrics.k8s.io`，显示最近窗口的 CPU/Memory 使用量，主要为 Autoscaling 信号优化。它不是 Prometheus 历史监控：没有磁盘、网络、GPU、P95，也不保证与 cgroup 瞬时值一致。

常用参数：`--containers`、`--sort-by=cpu|memory`、`--sum`、`--use-protocol-buffers`、`--show-capacity`（Node 支持情况看版本）。

### 2.1 同一个 Pod 为什么 top 和监控面板的数不同

```bash
kubectl top pod api-0 -n ai-prod --containers
kubectl get --raw='/apis/metrics.k8s.io/v1beta1/namespaces/ai-prod/pods/api-0' |
  jq '{timestamp,window,containers:[.containers[] | {name,usage}]}'
```

假设只截出下列两个容器的读数，窗口结束于 10:00:30：

```text
window   name    cpu          memory
30s      app     240000000n   409600Ki
30s      proxy    60000000n    51200Ki
```

`n` 是十亿分之一核。业务进程在这段窗口平均用了 240m，代理用了 60m，合计 300m，相当于 30 秒内累计约 9 核秒。不能据此断言任一秒都恰好跑在 0.3 核。内存对应的工作集约为 400 MiB 和 50 MiB，并非 30 秒平均值，也不能由它直接推出程序堆大小。

对比看板时先对齐 Pod UID、时间戳、查询窗口、容器集合与单位。若看板只画业务容器且使用五分钟平均值，与这里的 300m 不同不代表谁采错了。参见[资源指标链路](https://kubernetes.io/docs/tasks/debug/debug-cluster/resource-metrics-pipeline/)与[kubectl top 的用途](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_top/)。

## 3. wait：等待 Condition/JSONPath

```bash
kubectl wait -n ai-prod --for=condition=Available deployment/inference --timeout=5m
kubectl wait -n ai-prod --for=condition=Ready pod -l app=inference --timeout=5m
kubectl wait -n ai-prod --for=delete pod/old-pod --timeout=2m
kubectl wait -n ai-prod --for=condition=Complete job/example --timeout=30m
kubectl wait -n ai-prod --for=jsonpath='{.status.phase}'=Bound pvc/model-cache --timeout=2m
```

`wait` 只等待指定表达式，不代表业务健康。例如 Pod Ready 可能早于模型加载完成，也可能因探针设计错误而虚假成功。脚本必须设置有限 `--timeout`，失败后输出对象、Condition 和 Event，而不是无限重试。

### 3.1 作业已经失败，为什么脚本还在等

Pod 有 `status.phase`，Job 用 `status.conditions` 表达最终结果。即使某个 Pod 是 Succeeded，其他分片也可能还未结束。反过来，只等 `Complete=True` 的脚本不会因为 `Failed=True` 自动改走失败分支。要及时结束，就在有截止时间的监视循环中检查**两种**终态。

```bash
kubectl -n ai-prod get job example -o jsonpath='{.metadata.uid}{"\n"}{range .status.conditions[*]}{.type}{"="}{.status}{" "}{.reason}{"\n"}{end}'
```

| 返回情况 | 自动化下一步 |
|---|---|
| 原 UID，Complete=True | 核对业务产物与批次号，再通知下游 |
| 原 UID，Failed=True | 记录 reason，转到[重试和终止过程](../controllers/06-Job.md)，不再等成功 |
| 原 UID，无终态 | 在有限时间内继续观察；超时表示未得到结论 |
| 资源不存在或 UID 改变 | 检查 TTL、清理和重新提交记录，不把同名新任务的结果给旧批次 |
| 请求被拒绝或连接中断 | 记录观测失败，不能当成作业失败或成功 |

**问题：** 用 [kubectl wait](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_wait/) 等待 PVC 绑定后才创建消费 Pod，为什么也可能一直超时？

**答案：** 使用 WaitForFirstConsumer 的未绑定动态卷往往需要调度器先看到消费 Pod 的拓扑约束。脚本把创建消费者放到绑定之后，反而形成了循环等待。先读存储类与事件，不能只把超时从两分钟调成半小时。

## 4. get --raw：原始 API `[R]`

```bash
kubectl get --raw='/version'
kubectl get --raw='/readyz?verbose'
kubectl get --raw='/apis/metrics.k8s.io/v1beta1/nodes'
kubectl get --raw='/api/v1/namespaces/ai-prod/pods?limit=10'
```

该命令复用 kubeconfig、TLS 和认证，直接访问 API Path，适合验证 Discovery/Aggregated API/Health Endpoint。路径、Query 必须 URL 编码；返回可能很大或包含敏感字段。它不是绕过 RBAC 的后门。

## 5. API Service 和 Metrics 故障链

```bash
kubectl get apiservice
kubectl describe apiservice v1beta1.metrics.k8s.io
kubectl get --raw='/apis/metrics.k8s.io/v1beta1'
kubectl logs -n kube-system deploy/metrics-server
```

`top` 报 Metrics API not available 时，依次检查 APIService Available Condition、Service/Endpoint、证书/CA、Metrics Server 到 kubelet 的网络和认证、节点时间。

### 5.1 top 能看节点，为什么只缺一台上的 Pod

请求方向是 kubectl → API Server → 聚合接口的服务；采集方向通常是 Metrics Server → 各节点 kubelet。两条路径在不同时间发生。查询成功可能只读到了已有样本，不能证明每台机器还在持续上报。

```bash
kubectl get apiservice v1beta1.metrics.k8s.io -o json |
  jq '{service:.spec.service,available:.status.conditions}'
kubectl -n ai-prod get pods -o wide
kubectl get --raw='/apis/metrics.k8s.io/v1beta1/namespaces/ai-prod/pods' |
  jq -r '.items[] | [.metadata.name,.timestamp,.window] | @tsv'
```

| 观察 | 优先验证 | 为什么 |
|---|---|---|
| 普通 Pod 列表能查，指标路径返回 403 | `kubectl auth can-i list pods.metrics.k8s.io -n ai-prod` | 同名资源属于不同 API 组 |
| APIService 不可用，多命名空间同时报错 | 按实际服务名检查 EndpointSlice、服务证书、聚合层连通性 | 可能是公共查询路径故障 |
| 只有 worker-b 上长期运行的 Pod 连续多轮缺失 | 找采集器访问该节点的错误，再核对地址选择、证书 SAN、认证与网络 | 公共入口正常不能证明每个采集目标正常 |
| 只有刚启动的副本缺样本 | 对比创建时间与下一轮采样 | 暂无测量不能按零用量处理 |

`APIService` 把某一 API 组和版本的请求交给扩展服务。资源指标正常时，自定义或外部指标仍可能走完全不同的服务。见[聚合层原理](https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/apiserver-aggregation/)和[聚合层配置](https://kubernetes.io/docs/tasks/extend-kubernetes/configure-aggregation-layer/)。

## 6. 安全边界

`auth` 查询会留下审计记录；Impersonation 是高敏权限。`top` 在大集群范围查询会产生聚合负载。`get --raw` 可访问非资源 URL 与聚合 API，具体能力受 RBAC 约束，输出要按敏感数据处理。不要把 `/debug`、profiling 或未经保护的组件端口暴露给普通用户。

## 7. 常见错误

| 现象 | 排查 |
|---|---|
| can-i yes 但请求被拒 | Admission、对象级策略、Webhook、实际 Context/Namespace 不同 |
| can-i no 但控制器能操作 | 控制器使用另一个 ServiceAccount/身份 |
| top 无数据 | Metrics APIService、Metrics Server、kubelet、刚创建对象尚无样本 |
| wait 超时 | Condition 名/大小写、Selector 对象集合、Controller 是否更新状态 |
| raw 返回 404 | API Group/Version/Resource 路径错误或功能未启用 |
| raw 返回 403 | 当前身份无对应 Resource/NonResourceURL 权限 |

## 8. 掌握标准

能按 Verb/Resource/Subresource/Namespace 验证权限；能解释 Metrics API 与监控系统差异；能写有界 `wait` 并在失败时采证；能用原始 API 区分 Aggregation、RBAC 和服务端健康问题。

## 9. 官方参考 {/* #官方参考 */}

- [kubectl auth can-i](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_auth/kubectl_auth_can-i/)
- [kubectl top](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_top/)
- [kubectl wait](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_wait/)
- [Kubernetes API Access Control](https://kubernetes.io/docs/reference/access-authn-authz/)
