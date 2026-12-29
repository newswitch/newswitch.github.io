---
title: "Kubernetes 常见故障：分层定位与只读取证"
sidebar_label: "08. 常见故障分层定位与只读取证"
sidebar_position: 8
description: "从 API、Node、调度、运行时、存储、网络和 GPU 逐层收敛故障，用有限只读查询形成证据与下一步判断。"
tags: [Kubernetes, 故障排查, GPU, CNI, CSI]
---

# Kubernetes 常见故障：分层定位与只读取证

“Pod 起不来”可能发生在 API 拒绝请求、调度失败、镜像拉取、卷挂载、网络创建或应用启动阶段。不同阶段的责任组件和证据不同，先判断请求停在哪里，比同时重启 kubelet、CNI 和 Device Plugin 更有效。

## 1. 对象路径与排查顺序

```mermaid
flowchart TD
  A[API 接受对象了吗] --> B[是否已经分配 Node]
  B --> C[kubelet 与运行时能否创建容器]
  C --> D[卷 / 网络 / 设备是否就绪]
  D --> E[应用启动和探针是否成功]
  E --> F[Service / DNS / 网关是否正确接流]
```

这是一条定位顺序，不表示 CNI、CSI 和设备注入在所有运行时中都严格串行，也不表示每次故障都必须从头扫描整个集群。

## 2. 采集边界：先限定集群、对象和时间

示例 namespace 为 `app`、Pod 为 `order-api-abc`、节点为 `worker-01`，必须先替换真实对象。以下读取对象与有限日志，不会主动删除或重启资源，但仍受 RBAC、API 压力和日志敏感性限制。

```bash
kubectl config current-context
kubectl version --client
kubectl -n app get pod order-api-abc -o wide
kubectl -n app describe pod order-api-abc
kubectl -n app get events --field-selector involvedObject.name=order-api-abc \
  --sort-by=.metadata.creationTimestamp
```

对象名可能复用，Event 还要对照 `involvedObject.uid`。Event 有保留期和聚合语义，没看到历史事件不能证明它没发生；当前对象状态也不能完整还原过去。`kubectl exec/debug`、临时 Pod、port-forward 和进入宿主机都属于额外访问或变更，不包含在这个只读入口中。

## 3. API 入口：失败是否发生在对象创建之前

如果客户端报 Forbidden，先核对账户和对应动作权限，而不是怀疑节点资源。若超时，区分 kubeconfig 指向、证书、代理和 API 服务路径。

```bash
kubectl auth can-i get pods -n app
kubectl get --raw='/readyz'
```

`auth can-i` 会提交授权检查请求，但不修改业务对象；`readyz` 需要相应非资源 URL 权限。它们都失败时，要根据具体错误分支，而不是把 Forbidden 当成 unhealthy。

`readyz` 成功只说明命中的 API 实例在该时刻通过对应检查，不证明所有副本、Webhook、控制器和写路径都正常。控制面日志、etcd 与请求延迟应在明确权限和范围后继续收集。托管控制面可能需要使用云平台提供的诊断入口，不能假设能登录 master。

### 3.1 收到 429 就一定是集群忙吗

先取已有的 HTTP 状态码、响应头和脱敏的 [Status 对象](https://kubernetes.io/docs/reference/kubernetes-api/definitions/status-v1-meta/)。例如下面是两次不同请求的简化记录：

```text
POST .../pods/web-0/eviction    429   reason=TooManyRequests   message=驱逐会违反中断预算
GET  .../namespaces/demo/pods   429   reason=TooManyRequests   message=暂时无法接收更多请求
```

第一条是[驱逐接口](https://kubernetes.io/docs/concepts/scheduling-eviction/api-eviction/)的保护行为之一，核对选择器、健康副本和 `disruptionsAllowed`，加大 API 并发不能补出可用副本。第二条要按请求时间、入口日志、[分类响应头和拒绝指标](../../architecture/06-APF请求排队与并发隔离.md)找谁限流。`reason` 相同不代表原因相同，`message` 用于辅助理解，不把易变文案作为自动化唯一判据。还有些入口只返回自己的错误页，根本没有 Kubernetes Status。

若是[本地等令牌](../access/02-kubectl命令行工具.md)，可能还没收到任何 HTTP 响应。若只有控制台报错，换到[托管入口对照](../../../public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md)检查端点、访问来源与用户身份是否相同。

### 3.2 同样是进不去集群，哪里拒绝了请求

先保留失败时刻、请求方法与路径、返回类型、可用的审计标识和客户端错误摘要。不要保存认证请求头、插件输出、签名地址或完整配置。表中错误是示意，同一状态码可能由不同组件产生。

| 可见证据 | 先查哪里 | 能否靠修改 Role 解决 |
| --- | --- | --- |
| `exec ... not found`，插件等待交互 | 构建镜像、运行账号、插件输入，先判断客户端能否取到材料 | 此时加权限无助于启动插件 |
| `x509: certificate signed by unknown authority` | 谁在校验哪个端点；核对受信 CA、代理与证书链 | 还不能推断授权结果 |
| 返回 HTML 登录页或网关 403 | 代理、入口访问策略、目标地址；和控制面审计对时 | 先确认是否到达目标 API |
| API 返回 401 | 核对身份来源、签发方、受众、时间和刷新结果 | 没有得到预期身份时，不能先推断缺哪条规则 |
| `User "system:anonymous" cannot ...` | 该路径是否允许匿名，请求是否携带预期的凭据 | 不要给匿名组补业务权限 |
| `User "ci-bot" cannot get resource "deployments" ...` | 核对 API 组、命名空间、资源名、子资源、动作、主体和组 | 确认身份正确后再评估授权 |
| 创建请求失败，状态说明命中某条准入策略或配额 | 对照对象内容、策略、配额和审计，先确认授权是否通过 | 扩大读取权限不能绕过写入约束 |

例如目标是**读一个 Deployment**，却看到错误动词是 list，就不能拿具名 get 的 yes 当反证。普通读取不走准入，先查客户端是否预先枚举集合。反过来，若是创建被拒，`auth can-i create` 返回 yes 也没有模拟准入。参见[三种自查 API](../../commands/06-kubectl权限指标等待与原始API.md)和[审计证据](../../security/cluster/14-API审计与请求追溯.md)。

只在审计策略、保留期和采集完整性已知时，审计缺失才有较强的排除力。TLS 失败、上游拦截、自查走了另一入口都可能让你在目标集群查不到对应记录。

### 3.3 Deployment 已存在，先判断是否有新 Pod

```bash
kubectl -n demo get deployment atlas-chat
kubectl -n demo get rs -o custom-columns='NAME:.metadata.name,OWNER:.metadata.ownerReferences[0].name,WANT:.spec.replicas,HAVE:.status.replicas'
kubectl -n demo get events --field-selector involvedObject.kind=ReplicaSet,reason=FailedCreate
```

只在目标命名空间内按名称、修订和控制者 UID 对照新旧对象。不要用任意一条 FailedCreate 解释整个命名空间的现象。

| 第一处可见异常 | 下一步 |
| --- | --- |
| 没有新 ReplicaSet | 查 Deployment 的暂停、模板是否真的变化、控制器创建副本集的错误 |
| 新组期望数大于零、实际为零，创建事件带 `violates PodSecurity` | 读[安全级别、字段与版本](../../security/cluster/13-Pod安全准入与CEL校验.md)，核对是否由控制器或注入组件带入 |
| 新组创建事件提示签名、证明缺失或验证器调用失败 | 先区分策略明确拒绝和无法完成验证，再看[镜像证据与准入范围](../../security/cluster/16-镜像签名验证与供应链准入.md) |
| 新 Pod 有 UID，没绑定节点 | 转下一节，对照调度事件、约束与资源 |
| 已绑定节点，消息涉及镜像用户、配置文件或卷 | 看[节点侧安全上下文和卷准备](../../security/cluster/15-安全上下文与容器进程权限.md)，不要先改发布账号权限 |

旧 Pod 仍 Ready 不代表新建路径可用。只有历史记录而没有当前对象时，别把“现在查不到”和“当时从没建成”画等号。

## 4. Pending：先看有没有 NodeName

教学事件：

```text
Warning  FailedScheduling  default-scheduler
0/4 nodes are available: 2 Insufficient nvidia.com/gpu,
2 node(s) had untolerated taint {dedicated: storage}.
```

它表示候选节点分别被不同约束排除，不是四台机器的 GPU 都坏了。还需检查 Pod requests、亲和性、污点、拓扑、Quota、PVC 绑定和调度器选择。

```bash
kubectl -n app get pod order-api-abc -o yaml
kubectl -n app get resourcequota,limitrange
kubectl get node worker-01 -o wide
kubectl describe node worker-01
```

requests 参与调度，不是当前监控利用率。节点 GPU 利用率低也不代表有可分配资源；设备可能已被其他 Pod 申请，或因健康状态未计入 Allocatable。DRA 等资源声明模型需另查 ResourceClaim 和驱动状态，不能只检查传统扩展资源数量。

如果已有 NodeName，仍显示 Pending/ContainerCreating，应转向 kubelet 和创建阶段，别继续只研究调度打分。

## 5. Node 与运行时：状态不是应用结论

Node Ready 主要描述节点与控制面及 kubelet 的相关状态，不保证所有磁盘、CNI 路径或 GPU 都健康。NotReady/Unknown 也可能来自心跳或 API 路径异常，不一定是整机断电。

在已授权节点终端查看：

```bash
systemctl status kubelet containerd --no-pager --full
journalctl -u kubelet --since '-10 min' --no-pager -n 150
crictl ps -a
```

运行时可能不是 containerd，CRI endpoint 应核对本机配置。`ImagePullBackOff` 先按 Pod UID 找到最初的失败记录，再[对照拉取、解包和容器创建事件](../../../containers/images/05-从镜像拉取到容器启动与节点缓存.md)。若失败的是初始化容器，业务容器可能还没有日志。`CrashLoopBackOff` 是容器多次退出后的退避状态，不是具体根因。

```bash
kubectl -n app logs order-api-abc -c api --since=10m --tail=200 --timestamps
kubectl -n app logs order-api-abc -c api --previous --tail=100 --timestamps
```

OOMKilled、退出码、探针失败和进程日志要相互印证。退出码 137 说明与 SIGKILL 常见对应，但不能脱离终止原因就断言 OOM。

### 5.1 已有节点、没有应用日志，怎么知道沙箱是否准备好

```bash
kubectl -n app get pod order-api-abc -o json |
  jq -r '.status.conditions[]? |
    [.type, .status, .lastTransitionTime, (.reason // "-")] | @tsv'
```

读取[Pod 条件](https://kubernetes.io/docs/concepts/workloads/pods/pod-condition/)时不要假定数组是按发生时间排列的。旧版本、功能开关或上报时机可能导致某个条件不存在；缺失不能当作 False。

| 观察到的组合 | 下一步 |
| --- | --- |
| PodScheduled 为 True，PodReadyToStartContainers 为 False | 查看最近的挂载、动态资源准备、RunPodSandbox 与 CNI 事件。刚绑定时短暂为 False 也正常 |
| PodReadyToStartContainers 为 True，Initialized 为 False | 若有初始化容器，先查它的镜像、状态和日志，别只看主容器 |
| 两者为 True，业务容器仍 Waiting | 看业务容器的拉取、配置和进程创建错误。沙箱成功不代表每个镜像都能运行 |
| 之前为 True，后来 PodReadyToStartContainers 又变成 False | 比较 Pod UID 和[历次沙箱 ID](../../../containers/interfaces/02-容器运行时接口-CRI.md)，核对节点重启、沙箱丢失及网络重建 |

反例：一个**没有初始化容器**的 Pod 可以在建立沙箱之前就报告 `Initialized=True`。看到这个值仍不能排除 CNI 故障。如果事件写的是找不到运行时处理器，则先查[RuntimeClass 与节点配置](../../scheduling/13-RuntimeClass与Pod额外开销.md)。若错误出现在 ID 映射挂载，转查[用户命名空间与文件系统](../../security/cluster/17-用户命名空间与容器身份映射.md)。

## 6. 存储：Bound 不等于 Mounted，更不等于数据正确

```bash
kubectl -n app get pvc
kubectl -n app describe pvc order-data
kubectl -n app describe pod order-api-abc
```

需要额外集群权限时再查看相关 PV、StorageClass、VolumeAttachment 和 CSI 组件日志。分清动态供给、绑定、Attach、Stage/Publish、文件系统权限和应用恢复阶段。

`WaitForFirstConsumer` 下，PVC Pending 可能是等待调度决策，不一定是存储坏了；多重挂载错误也不能通过直接删除 VolumeAttachment 当作常规修复。先确认原节点、卷是否仍被使用和存储提供者的隔离流程。

接口细节见 [CSI](../../../../storage/kubernetes/interfaces/04-容器存储接口-CSI.md)。

## 7. 网络：从后端就绪到实际访问路径

```bash
kubectl -n app get svc order-api -o yaml
kubectl -n app get endpointslices -l kubernetes.io/service-name=order-api -o yaml
kubectl -n app get networkpolicy
```

先看 selector、端口映射、EndpointSlice 地址与就绪条件。Service 没有后端时优先检查工作负载和就绪，不应立即重启 kube-proxy。

Pod IP 直连成功、Service 失败，可以缩小范围，但两次测试还要匹配来源、后端、端口、协议和报文大小。不能因此完全排除 NetworkPolicy、跨节点路径、MTU 或特定端点问题。Service 实现可能是 iptables、IPVS、nftables 或 eBPF，不能默认所有集群都有相同的 KUBE 链。

DNS 故障应区分应用查询名、搜索域、CoreDNS、上游解析和网络；“Pod Running”不证明其 DNS 查询正常。

### 7.1 能查 Pod 却读不到日志，哪一段出不了网

[控制面到节点的通信](https://kubernetes.io/docs/concepts/architecture/control-plane-node-communication/)和业务 Pod 访问外部 API 是两条独立路径。普通 `get pod` 读的是 API 对象；获取容器日志通常还要由 API Server 联系目标节点上的 kubelet。即使 Node Ready、应用能对外请求，也不能证明控制面能反向访问节点。

```bash
kubectl -n app auth can-i get pods --subresource=log
kubectl -n app get pod order-api-abc -o wide
kubectl -n app logs order-api-abc -c api --tail=10 --since=5m
```

先区分无权读 `pods/log`、容器名不对应、容器还未启动，以及错误消息明确指出下游连接失败。只在一台节点失败时，对照另一节点相同工作负载的日志请求，保留节点名、错误中的目标地址、时间和失败阶段。读日志本身失败时，不要把另一次 `exec` 当作完全独立的旁证。

### 7.2 错误里的 10250 和客户端连接的 6443 是哪两跳

```text
示意：Error from server: Get "https://10.0.2.8:10250/containerLogs/app/order-api-abc/api": dial tcp 10.0.2.8:10250: i/o timeout
```

客户端已收到服务端返回的错误。先核对错误中的地址是不是目标节点当前公布的地址，检查实际端口和路径；超时不同于证书名称错误，也不能直接认定是防火墙。按[端口与协议表](https://kubernetes.io/docs/reference/networking/ports-and-protocols/)，6443 和 10250 分别是 API Server 与 kubelet API 的常见端口；托管入口可能对外是 443，代理隧道还会改变实际网络路径。不要因此向公网开放 kubelet 端口。

### 7.3 配置里的 Egress 指的是谁的出站

自建控制面若设置了 `--egress-selector-config-file`，应读 API Server 实际挂载的 [EgressSelectorConfiguration](https://kubernetes.io/docs/reference/config-api/apiserver-config.v1beta1/)。在 `egressSelections` 中先找 `cluster` 项的连接配置，再看 `proxyProtocol` 和传输端点。`etcd`、`controlplane` 与 `cluster` 是不同选择，能读存储不能保证到节点的代理可用。它不为业务 Pod 选择公网 SNAT；业务调用看[请求进程到外部入口](../../../../networking/kubernetes/cni/06-Pod出站网络与固定出口排障.md)。

### 7.4 控制面不能直接拨通节点，日志为何仍可读取

使用 [Konnectivity](https://kubernetes.io/docs/tasks/extend-kubernetes/setup-konnectivity/) 时，集群内 Agent 主动与 Server 建立连接。控制面经代理使用已建立的通道，Agent 再访问集群内目标。逻辑请求向节点发出，不等于控制面必须直接拨通每个节点。

```text
已有隧道的建立方向：Agent → Konnectivity Server
一次日志请求的逻辑路径：API Server → Server → Agent → kubelet
```

全体节点同时异常时，检查 API Server 到代理端点的配置、Server 可用性和 Agent 连接情况。仅一个目的节点异常时，核对代理到该节点的路由、证书、监听和 kubelet 状态。不能假定负责转发的 Agent 一定就在目标节点上。托管环境看不到代理日志时，保留对照请求的时间与错误，请控制面维护方核对，不把缺少观测权限写成“隧道中断”。

## 8. GPU：资源注册、注入、运行与通信分开

```text
硬件/驱动可见
 → Device Plugin 或资源驱动注册
 → 调度分配
 → 容器设备与库注入
 → 框架初始化及模型加载
 → 多卡通信与业务服务
```

`nvidia-smi` 成功只能覆盖其中部分路径；Pod 分配到 GPU 也不说明框架和 NCCL 初始化成功。节点查询会接触驱动，故障设备可能使查询挂起，应限时、限次并保留内核日志。

继续阅读 [GPU Pending](../../../../gpu/cluster/troubleshooting/01-GPU%20Pod%20一直%20Pending%20的排查流程.md)、[设备注入](../../../../gpu/cluster/troubleshooting/04-Pod%20分配%20GPU%20后看不到%20GPU.md)、[Xid 证据链](../../../../gpu/cluster/troubleshooting/06-NVIDIA%20Xid%20错误排查.md)。NPU 同样需要分层，但设备驱动、资源名和通信工具不能照抄 NVIDIA 命令。

## 9. 输出分级结论，不自动生成修复动作

一份有用结果应包括：受影响对象及 UID、故障窗口、停在哪一层、直接证据、反例/未证实部分、下一条最小查询。工具缺失和权限不足应标成“未知”，不能当作“健康”。

```text
结论：Pod 已调度到 worker-01，容器尚未创建。
证据：持续 FailedMount，目标 PVC 已 Bound，CSI node 日志仍缺失。
范围：不是无候选节点；尚不能确认是节点挂载还是存储端故障。
下一步：按卷 ID 获取目标 CSI node 的限时日志，并对照存储端。
禁止推断：不因 PVC Bound 就认定存储正常，不自动删 Pod/卷对象。
```

### 9.1 如何复核一份自动诊断报告

对照 [ACK AIOps 的检查、巡检和诊断](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/overview-of-the-aiops-suite/)，把问题分成三类：变更前能否满足前置条件，周期内哪些状态在偏离基线，故障时哪条依赖路径断了。它们可以读取相同指标，却不能共用一个结论。

假设诊断报告称“节点内存不足导致服务 503”。09:00 出现节点 MemoryPressure，09:02 发生 Deployment 发布，09:03 网关首次报错。核实三项：

1. 按对象 UID 对齐当时的副本、节点和终止事件。若压力发生在没有该服务副本的节点，缺少直接证据。
2. 从发布前后的 EndpointSlice 记录和网关上游日志找出何时失去后端。若新版本就绪探针路径错误、旧版本已退出，这是另一个可检验的解释。
3. 若事件已过期，仅有当前端点列表，不要倒推出 09:03 的历史。将缺失的时间窗写进结论，查留存日志和历史指标。把诊断规则与验证结果一起记录，后续才能统计误报。

能复现上述检验才适合移植规则。托管诊断服务给出的建议不能替代对象历史，也不意味着自建集群需要复制厂商的内部算法。

### 9.2 Pod 诊断提示运行时异常，是一台机器还是一份镜像

[ACK Pod 诊断](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/pod-diagnostics) 的范围可能包含节点和集群组件。迁回自建环境，先用同一时段的几个副本做对照。只取获授权的命名空间，避免把“看不到其他租户”当成“没有其他异常”。

```bash
kubectl get pods -n demo -o wide
kubectl get events -n demo --sort-by=.metadata.creationTimestamp
kubectl describe node worker-b
```

```text
实例      节点       镜像版本  最早失败位置
infer-0   worker-b   v7        FailedCreatePodSandBox
infer-1   worker-c   v7        engine 已启动
cache-0   worker-b   v3        FailedCreatePodSandBox
```

这组证据支持优先查 worker-b 上新建沙箱的路径，不能证明 v7 本身有错。先核对事件消息、CNI 和运行时日志。如果相同节点上的旧 Pod 仍能通信，也不能排除“只有新增沙箱失败”。反过来，若同一镜像在各节点都报 manifest 不匹配，先查发布摘要和节点架构。

有节点读取权限且已配置正确的 CRI 端点时，在目标 Linux 节点按时间复核。以下时间按节点本地时区，示例假定使用 systemd 和 containerd：

```bash
journalctl -u kubelet -u containerd --since '2026-07-11 02:00:00' \
  --until '2026-07-11 02:08:00' --no-pager
crictl pods --name infer-0
crictl ps -a --pod "$SANDBOX_ID"
```

最后一行使用上一步确认的沙箱 ID，并按命名空间、UID 和尝试代次排除旧沙箱。创建早期就失败，可能根本没有业务容器可列。没有主机访问权时，应交付节点、Pod UID、错误、运行时类型和时间区间给有权限的一方。不要为获取日志默认创建高权限节点调试 Pod。参考 [crictl](https://kubernetes.io/docs/tasks/debug/debug-cluster/crictl/) 和 [ACK 节点诊断](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/node-diagnostics)。

### 9.3 为什么诊断通过，用户仍然收到 503

[集群诊断](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/work-with-cluster-diagnostics/) 是有范围和时间点的检查。触发某些诊断可能在节点执行采集程序，先确认范围与授权；查看已有报告和主动启动采集不是同一个操作。以 [Ingress 诊断](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/ingress-diagnostics) 为例，报告在 02:10 显示入口控制器健康，不能替 02:04 的请求背书。

| 同一个请求的证据 | 优先检查 | 仍不能推断 |
|---|---|---|
| 边缘有记录，目标控制器日志无记录 | 外部负载均衡健康状态、入口类、转发目标、采样和日志缺口 | 一定没到集群 |
| 控制器命中规则，找不到可选上游 | 当时的 Service 端口、EndpointSlice 条件、控制器配置同步 | 一定是业务进程崩溃 |
| 记录了上游地址和状态码，应用按同一请求 ID 返回 503 | 应用限流、依赖、负载和发布版本 | 一定需要重启入口 |

在自建环境里，外部负载均衡可替换为实际前置代理，诊断项换成它的上游状态和访问记录。按[应用调试篇](../../troubleshooting/03-调试Kubernetes.md)复核后端，再对照事件和配置变更。若历史端点未留存，应把该区间标为未知，不能拿恢复后的列表补写故障现场。

## 10. 自检与答案

1. **权限不足时能否把缺失结果标绿？** 不能，应记录未能观察，保留诊断缺口。
2. **Pod Running 是否代表服务可用？** 不代表，还要看 Ready、真实请求路径和应用语义。
3. **查询所有 namespace 是否总比查单个更好？** 不是，范围过大会增加权限、负载和敏感信息暴露，先从目标开始。

参考：[Debug Pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/)、[Troubleshooting Clusters](https://kubernetes.io/docs/tasks/debug/debug-cluster/)。命令细节见 [Pod 调试与现场取证](../../commands/04-kubectl-Pod调试与现场取证.md)。
