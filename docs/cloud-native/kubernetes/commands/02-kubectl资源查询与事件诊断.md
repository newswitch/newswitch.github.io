---
title: "kubectl get、describe 与 events：资源查询和状态诊断"
sidebar_label: "02. kubectl get、describe 与 events：资源查询和状态诊断"
sidebar_position: 2
description: "掌握 kubectl get 的选择器、排序、Watch 和结构化输出，并用 describe、events 建立对象状态证据链。"
tags: [Kubernetes, kubectl, get, describe, events, 故障排查]
---

# kubectl get、describe 与 events：资源查询和状态诊断

`get` 读取 API 对象，`describe` 把相关字段、Condition 和 Event 组织成人类可读诊断，`events` 按对象和时间查询事件。三者都不是日志，也不会直接进入节点运行时。

## 1. 精确选择对象 `[R]`

```bash
kubectl get pod -n ai-prod
kubectl get pod inference-7d9f -n ai-prod
kubectl get pod -A -l app=inference
kubectl get pod -A --field-selector spec.nodeName=gpu-01
kubectl get deploy,sts,ds -n ai-prod
kubectl get all -n ai-prod
```

`all` 只是一组常见资源，不代表命名空间中的全部对象，通常不含 ConfigMap、Secret、PVC、NetworkPolicy 和 CRD。

选择参数：`-n/--namespace`、`-A/--all-namespaces`、`-l/--selector`、`--field-selector`、`--chunk-size`、`--ignore-not-found`。Label Selector 支持等值、集合运算；Field Selector 只支持该资源声明的少数字段。

## 2. 输出格式

```bash
kubectl get pod -n ai-prod -o wide
kubectl get pod inference -n ai-prod -o yaml
kubectl get pod -n ai-prod -o json
kubectl get pod -n ai-prod -o name
kubectl get pod -n ai-prod -o custom-columns='NAME:.metadata.name,PHASE:.status.phase,NODE:.spec.nodeName'
kubectl get pod -n ai-prod -o jsonpath='{range .items[*]}{.metadata.name}{"\t"}{.status.phase}{"\n"}{end}'
```

自动化优先 JSON + `jq` 或稳定的 JSONPath/custom-columns；默认表格是人类界面，列会随版本和资源变化。`-o yaml --show-managed-fields` 可观察字段所有权，但输出很大。

## 3. 排序、Watch 和一致性

```bash
kubectl get pod -n ai-prod --sort-by=.metadata.creationTimestamp
kubectl get pod -n ai-prod --watch
kubectl get pod -n ai-prod --watch-only
kubectl get pod inference -n ai-prod -o jsonpath='{.metadata.resourceVersion}'
```

List 后 Watch 是控制器维持本地视图的常用方式。普通断线时可从最后成功处理的 resourceVersion 续看。服务端已无法提供所需历史、返回 `410 Gone` 时才需要重建视图。详见 [API 的资源版本与分页语义](https://kubernetes.io/docs/reference/using-api/api-concepts/)。

### 3.1 看到两页结果和一次断线，哪些数据还能用

```bash
kubectl get pods -n demo -l app=web --chunk-size=100 -o name
kubectl get pods -n demo -l app=web --watch --output-watch-events
kubectl get --raw='/api/v1/namespaces/demo/pods?limit=2&labelSelector=app%3Dweb' |
  jq '{version:.metadata.resourceVersion,more:(.metadata.continue // "" | length > 0),names:[.items[].metadata.name]}'
```

第一条的 `--chunk-size` 限制普通列表请求每批的量，不是最多显示 100 个对象。第二条先取得当前集合再跟踪变化，持续运行到中止；换成 `--watch-only` 就不能假设已有对象都会先出现。第三条用原始 API 只取一页，`jq` 仅展示局部结果。

```text
第 1 页   version=R  more=true   names=[web-a,web-b]
第 2 页   version=R  more=false  names=[web-c]
后续事件  DELETED web-b uid=U1
后续事件  ADDED   web-b uid=U2
```

这是示意，不是四次互不相关的查询。第二页须保持筛选条件不变，把上一页返回的 `continue` 令牌作为 URL 编码后的参数带回。以令牌是否为空决定结束，不以本页条数判断。完整集合的版本 R 是监听起点；版本串按原值传递，不自行加一。

**问题：** 第二页请求时令牌过期，能单独再查 web-c 拼上吗？

**答案：** 若要一致快照，应从头重新分页。否则会把不同时刻的集合混在一起。示例中还发生了同名重建，按 UID 区分对象，再查对应事件。参见 [get 参数表](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_get/)。

## 4. describe 如何读

```bash
kubectl describe pod inference -n ai-prod
kubectl describe node gpu-01
kubectl describe pvc model-cache -n ai-prod
```

按顺序看：Identity/Owner → Spec 关键选择 → Status/Conditions → Container State/Last State → Requests/Limits → Mount/Volume → Node/Topology → Events。`describe` 是客户端拼装文本，不适合脚本解析；需要精确字段时回到 `get -o json`。

## 5. 事件查询

```bash
kubectl events -n ai-prod
kubectl events -n ai-prod --for pod/inference
kubectl events -n ai-prod --for deployment/inference --watch
kubectl get events -n ai-prod --sort-by=.metadata.creationTimestamp
```

Event 有限期保留、可能聚合重复次数，也可能在故障后已经过期。记录 `regarding` 对象 UID、reason、reporting controller、首次/末次时间和 count。不同组件时钟漂移会影响排序判断。

### 5.1 同名 Pod 换过一次，为什么看起来一直在报错

假设 `inference-0` 由 StatefulSet 接管，02:03 重建后名字没变。按名列事件适合初筛，归因时用原 UID。下面显式查询 `events.k8s.io/v1`，避免把核心组 Event 的字段直接套进来：

```bash
uid=$(kubectl get pod inference-0 -n demo -o jsonpath='{.metadata.uid}')
kubectl get events.events.k8s.io -n demo -o json |
  jq -r --arg uid "$uid" '
    .items[] | select(.regarding.uid==$uid) |
    [.regarding.uid,.reason,.reportingController,
     (.eventTime // .deprecatedFirstTimestamp // .metadata.creationTimestamp),
     (.series.lastObservedTime // .deprecatedLastTimestamp // .eventTime),
     (.series.count // .deprecatedCount // 1)] | @tsv'
```

```text
UID   原因                报告者    首次        最近        次数
u16   FailedMount         kubelet   02:00:03   02:02:47   6
u17   Unhealthy           kubelet   02:04:20   02:04:40   3
```

这是对两个留存 UID 分别查询后合并的示意，命令默认只选当前一个。第一行是旧实例挂载报错，不能解释新实例就绪失败。六次是该事件序列截至上次更新的出现次数，不等于六个 Pod，更不等于六次重启。单条事件可能没有 `series`，创建时间只是写入 API 的时间。按创建时间排序不能还原每一次探测。

若查核心 `v1` 事件，常见字段换为 `involvedObject.uid`、`message`、`count` 和 `lastTimestamp`。查 [ACK 事件中心](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/event-monitoring) 或自建后端时，先确认采集规则和字段映射，再按集群、命名空间、UID、上报组件和时间过滤。事件过期、采集器断流、没有查询权限都能让结果为空。按聚合次数做统计时，同一条序列从 4 更新为 6，只新增 2 次，不能把两个快照相加成 10。

对照 [Event API](https://kubernetes.io/docs/reference/kubernetes-api/cluster-resources/event-v1/) 和 [kubectl events](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_events/)。

### 5.2 两小时前的故障，事件列表为空说明什么

[API Server 的 `--event-ttl`](https://kubernetes.io/docs/reference/command-line-tools-reference/kube-apiserver/) 上游默认值为 1 小时，实际保留取决于集群配置。它控制 API 中 Event 的保留，不是容器日志保留时长，也不决定外部归档的生命周期。两小时前的一次性错误可能已过期；同一个原因持续上报时，又可能看到一条最近更新的序列。

例如 02:15 用户断流，04:20 才调查：

1. 先确认集群、命名空间、当时的 UID 与读取权限。查询报 `Forbidden` 属于无权读取，与查询成功但返回空数组不同。
2. 在事先启用的归档中，按原 UID 展开时间窗，分别记下[首次观察与序列最近观察](https://kubernetes.io/docs/reference/kubernetes-api/cluster-resources/event-v1/)。02:10 首次、02:18 最近、合计 6 次，并不能证明 02:15 恰好发生了一次。
3. 用当时节点上的 kubelet 日志和容器终止时间验证是否重启。若要查“谁提交了删除”，应找当时已启用且策略覆盖该请求的审计记录；若要查“哪次调用断了”，应看[入口与应用日志](../../../sre/observability/kubernetes/13-从入口请求到容器实例与推理任务的日志追踪.md)。

Event 是组件选择上报的线索，不是逐请求流水。事后开启转存不能还原已经消失的记录。

## 6. 常见诊断映射

| 状态 | 首要证据 |
|---|---|
| Pending | Pod Conditions、scheduler Event、PVC、Node Taint/资源/亲和性 |
| ContainerCreating | kubelet Event、Image Pull、CNI、CSI、Secret/ConfigMap |
| CrashLoopBackOff | `status.containerStatuses`、Last State、前一实例日志 |
| Terminating | deletionTimestamp、Finalizer、PreStop、VolumeUnmount、Node 连通性 |
| Node NotReady | Node Conditions/Lease、kubelet/journal、运行时、网络和磁盘 |
| Deployment 不收敛 | ReplicaSet/Pod、Progressing/Available Condition、更新预算与配额；另查同时发生的节点驱逐 |

## 7. 安全与性能边界

大范围 `-A -o yaml` 可能给 API Server 和客户端带来明显负载，并暴露 Secret 引用、镜像与节点信息。高基数集群使用 Label/Field Selector、分页和合理超时。读取 Secret 数据需要专门 RBAC；不要在终端历史或工单粘贴解码值。

## 8. 掌握标准

能为一次故障保存对象 JSON、UID/ResourceVersion、Condition 与 Event 时间线；能区分期望状态、当前状态和最近事件；能写不依赖默认表格的查询；能说明事件缺失不等于事件从未发生。

## 9. 官方参考 {/* #官方参考 */}

- [kubectl get](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_get/)
- [kubectl describe](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_describe/)
- [kubectl events](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_events/)
