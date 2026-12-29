---
title: "ACK 控制面、节点池、网络、存储、身份与升级"
sidebar_label: "01. 托管集群边界与运维"
sidebar_position: 1
description: "把 ACK 托管边界与 Kubernetes 原理连接起来，解释节点池、Pod 地址、云身份、CSI、入口和升级恢复。"
tags: [阿里云, ACK, Kubernetes, Terway, RRSA]
---

# ACK 控制面、节点池、网络、存储、身份与升级

ACK 是阿里云容器服务 Kubernetes。使用托管控制面不意味着应用、节点、插件、身份和数据都由平台替租户负责。学习 ACK 应在已有 Kubernetes 原理上识别云资源与托管边界，而不是重写另一套 Pod、Service 教程。

从产品手册学习通用能力，先看[从 ACK 手册到自建集群](./02-从ACK手册到自建集群.md)，再回来对照下列托管边界。

## 1. 托管什么仍需按集群类型确认

托管控制面、不同节点形态和附加组件有各自责任边界。创建集群时记录类型、正式 Kubernetes 版本、地域/可用区、网络插件、节点 OS/运行时、组件与支持周期。

控制面健康不代表所有业务有冗余。节点池、工作负载分布、PDB、数据副本、备份和入口容量仍需分别设计。控制面产品的保障不能直接作为业务 SLA。

### 1.1 机器正常，为什么管理员和业务看到两个结果

先问接口由谁提供，再问谁持有操作权限。按 [ACK 集群形态](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/product-overview/what-is-ack/)核实当前服务范围；下表只比较典型托管控制面和自行运行 kubeadm 的环境。不能从产品名称推断某个组件的自动升级、证书轮换或备份保留承诺。

| 依赖 | 控制面托管时要拿到的证据 | 自建时还要独立维护 |
|---|---|---|
| API 入口 | 私网连通性、访问端点、鉴权结果与平台事件 | VIP、负载均衡后端、健康检查、各实例监听及证书 |
| 身份与证书 | 区分管理客户端凭证、API 服务端证书、Webhook 与业务 HTTPS 证书 | 识别每个签发者，分别管理续期、分发、加载与信任链 |
| etcd 与控制器 | 平台控制面健康信号、资源状态是否推进、可用的诊断与恢复接口 | 成员多数派、磁盘延迟、快照恢复、控制器选主与告警 |
| 数据与应用 | 卷中数据、外部账号、对象存储、备份和业务一致性仍单独验收 | 还要维护相应服务端、插件和独立恢复介质 |

**问题：** 管理员的 kubectl 报证书错误，已有推理请求仍然成功，应该先恢复 etcd 吗？

**答案：** 不应该。现存数据面可能继续处理请求；一次失败也可能只涉及该客户端。先对照访问的端点、系统时间、证书报错方向与另一条已授权的访问路径。只在有权限时检查 `kubectl get --raw='/readyz?verbose'` 和控制器进度。只有旧凭证失败时先处理该凭证；多条路径都失败再按入口、控制面和存储分层收集证据。托管环境无法看到 etcd 主机并不能证明其健康或损坏。

### 1.2 同一集群，为什么办公机成功而流水线失败

[访问 ACK 集群](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/access-clusters/)之前，把每条调用的来源和终点分开。集群名称相同，不代表访问端点、凭据、解析器和代理相同。

| 调用者 | 要核对的实际输入 | 可以排除什么 |
| --- | --- | --- |
| 运维机上的 kubectl | 当前上下文、server、请求身份、代理 | 若能成功读一个指定对象，只证明这一条路径可用 |
| CI Runner | 实际执行进程所在网络、临时凭据、入口所见源地址 | DNS 已成功而连接超时，优先看下一跳和访问边界 |
| 集群内控制器 | 进程使用的集群内地址、ServiceAccount 和目标资源 | 能读本空间的 Pod，不证明能列举全集群或访问外部入口 |
| 节点 kubelet | 机器本身解析的端点、客户端身份、心跳与租约记录 | 节点持续上报不代表控制台访问每个 API 都正常 |

先分别读取[实际上下文和端点](../../../kubernetes/operations/access/02-kubectl命令行工具.md)，再对照同一时间、同一资源、同一动作。若测试账号权限不同，只能比较建连和 TLS 阶段，不能直接比较授权结果。

### 1.3 只是改了公网访问控制，为什么内网也受影响

在[私网 CLB 加 EIP](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/control-public-access-to-the-api-server-of-a-cluster/)的接入方式下，公网和私网地址可以指向同一个负载均衡实例。若两者共用 6443 监听，[监听上的 ACL](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-network-acls-for-the-api-server-of-an-ack-cluster/)会同时影响两条路径。

假设办公出口能连，修改规则后 VPC 内的流水线和一部分管理功能一起超时。先核对两端是否共用监听、变更时间、实际来源地址和平台要求保留的控制面及管理来源。别把办公室电脑的局域网地址当成公网入口看到的地址，也不要通过放开所有来源来试错。若已有明确的 Kubernetes 403，再转向请求身份与 RBAC。

### 1.4 换成 NLB 域名，旧的检查方法哪些会失效

[ACK 的 NLB 接入方式](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/connect-to-the-cluster-api-server-through-nlb)使用域名提供端点，访问控制看对应安全组。先确认集群实际使用的端点，不要把上一节 CLB 共享监听的结论套过来。

例如管理工具改连 `api.ops.example`。解析返回了负载均衡地址，连接也能建立，却在 TLS 阶段报告名称不匹配。CNAME 只解决指向哪里，不会改变客户端要验证的名称。检查客户端实际配置的校验名、入口证书 SAN 与信任链，不能把证书错误归因于排队。若仍有旧连接可用，还要区分连接池复用与新建连接的结果。

### 1.5 节点 Ready 开始抖动，为什么要先查节点解析

[节点接入链路变更说明](https://help.aliyun.com/zh/ack/product-overview/announcement-of-link-switching-for-node-access-to-the-control-plane-in-ack-managed-clusters)记录了部分托管集群的 kubelet、kube-proxy 从固定 IP 转向 API Server 域名的过程。这是有适用范围的迁移，不能按今天的版本号认定所有存量节点都已切换。

假设旧池正常，新池改用定制 DNS 后心跳间歇中断。先核对两池节点组件**实际配置**的地址，再从节点操作系统检查该地址，而不是只在应用容器查 `kubernetes.default.svc`。示例主机名需换为已授权的实际端点。

```bash
getent ahosts control.internal.example
journalctl -u kubelet --since '10 minutes ago' --no-pager \
  | grep -Ei 'lookup|dial tcp|x509|lease|too many requests' | tail -n 25
```

若新池报域名不存在而旧池还用固定地址，先查 VPC 私有解析、转发规则与节点 DNS 配置。若同一地址能解析、连接成功但返回 429，转查[请求分类与控制面压力](../../../kubernetes/architecture/06-APF请求排队与并发隔离.md)。节点日志仅取必要窗口，共享前遮盖标识和地址。

### 1.6 控制台的 API 异常和客户端的 429 是不是同一件事

[控制台访问异常说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/support/ack-console-troubleshooting-cluster-access-exceptions)中类似 `ErrorQueryClusterNamespace` 的提示可能涉及管控服务到入口的连接；`ForbiddenQueryClusterNamespace` 则应检查当前主体对应的集群授权。界面上的包装错误不能直接作为 kube-apiserver 返回的原始状态码。

若能列举 Pod，点开日志才失败，先看 `pods/log` 权限，再沿[API Server 到 kubelet 的路径](../../../kubernetes/operations/cluster/08-Kubernetes常见故障分层定位与只读取证.md)定位。若多个客户端同一时间都有 429，保留各自的时间、动作、端点和脱敏的请求标识，转到[控制面指标与审计对照](./02-从ACK手册到自建集群.md)。

## 2. 节点池是批量生命周期边界

节点池组织规格、镜像、系统配置、标签/Taint、扩缩容和维护策略。加入已有 ECS 还涉及节点身份、运行时、网络、磁盘与旧工作负载风险，不是把 IP 填进去就完成纳管。

优先以批准的节点池配置生成可替换节点，验证加入、可调度、网络、CSI、设备与实际任务。手工修改单节点后，要确认是否会被后续维护或重建覆盖。

通用新增节点检查见 [集群节点纳管](../../../kubernetes/operations/cluster/05-多环境集群新增节点纳管与验收.md)；云产品的节点条件另按 [ACK 已有 ECS 纳管](https://www.alibabacloud.com/help/en/ack/ack-managed-and-ack-dedicated/user-guide/add-existing-ecs-instances-to-an-ack-cluster)核对。如果节点来自其他云或 IDC，继续对照[混合云节点的回连、业务流量与边缘自治](./04-混合云节点注册与业务连通.md)。

### 2.1 节点自愈会不会等所有副本都迁走

假设节点出现容器运行时故障。先找告警对应的 Node Condition，再确认节点池是否启用自愈、命中了哪条规则、允许的最后动作是什么。节点异常、规则触发、采取动作和业务恢复是四个时间点。

```bash
kubectl get node worker-a -o json |
  jq '.status.conditions[] | {type,status,reason,lastTransitionTime}'
kubectl get events -A --field-selector involvedObject.kind=Node,involvedObject.name=worker-a \
  --sort-by=.metadata.creationTimestamp
kubectl get pdb -A
```

在[托管节点池的系统与组件修复模式](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/auto-repair/)下，故障类型决定先修哪些组件。若允许升级为重启主机，排水会尝试遵守 PDB；手册明确指出排水失败后仍可能继续后续操作。因而 `disruptionsAllowed=0` 不是禁止主机重启的开关。对长训练任务要核对最近可恢复的检查点，对有状态服务要确认旧写入者已经隔离。

### 2.2 五台 GPU 节点一起异常，为什么只处理了一台

在支持[自定义自愈流程](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/custom-node-auto-repair)的节点池，故障信号可能来自云侧事件或节点问题检测器。先看每台机器是否生成了对应的事件和条件，再分辨三种停顿：

- 同时修复数达到上限：已有任务执行，其他节点排队。
- 故障规模命中熔断条件：先判断是否同一交换机、同一节点镜像或同一驱动批次异常。
- 规则要求人工授权：查具体停在哪一步，不能把等待批准理解成修复工具超时。

若只有一台恢复 Ready，仍需核对设备数量、拓扑和原任务能否恢复。自建环境要分别落实信号来源、执行动作的权限、并发限制与恢复验收；部署检测器不会自动获得云主机重启能力。参见[修复与扩容的边界](../../../kubernetes/operations/cluster/09-节点池与自动扩缩容.md)。

### 2.3 同一个池，为什么新旧两台机器能跑的任务不同

假设老机器 `worker-old` 跑得好好的，新机器 `worker-new` 也是 Ready，却不接训练任务。先保存节点池配置和最近的变更记录，再比较控制面实际看到的差异。下面的业务标签是示例。

```bash
kubectl get nodes worker-old worker-new -o json | jq '
  .items[] | {name:.metadata.name, id:.spec.providerID, born:.metadata.creationTimestamp,
    zone:.metadata.labels["topology.kubernetes.io/zone"],
    model:.metadata.labels["infra.example.com/accelerator"],
    arch:.status.nodeInfo.architecture, os:.status.nodeInfo.osImage,
    runtime:.status.nodeInfo.containerRuntimeVersion, taints:.spec.taints,
    allocatable:.status.allocatable}'
```

| 差异 | 如何验证 | 哪一层要改 |
|---|---|---|
| 老机器有型号标签，新机器没有 | 对照节点池模板与入群后打标的控制器 | 恢复可重复的标注来源；还要让空池模拟阶段知道约束 |
| 新机器进入另一可用区 | 看池允许的交换机、实际区和 PV 亲和性 | 对齐供应范围和卷拓扑，不能靠伪造区标签 |
| 实例规格相同，能申请的 CPU 不同 | 对照节点预留、系统镜像、kubelet 配置和常驻请求 | 先区分 Allocatable 变化与已分配请求变化 |
| 没有设备资源键 | 看目标节点上驱动和 Device Plugin 的状态与注册日志 | 先解决初始化，不能仅按实例名记入可用卡数 |

不能笼统说“改池配置只管未来节点”或“所有旧节点都立即跟着变”。例如 ACK 的自定义 kubelet 参数功能会分批作用于已有节点，新节点也会使用新配置；生效过程会重启 kubelet。要从批次进度、节点心跳、业务 Ready 数与有效配置确认生效，不能拿第一台成功代表全池成功。

#### 2.3.1 同样是八核，先算还能追加多少请求

沿用这两台节点，单独观察池里一个普通的 CPU 工作负载 `worker`。假设两个副本都已运行，分别落在旧批次与新批次的节点上。每个 Pod 只有一个 `app` 容器，CPU 请求 500m，上限 3 核。现在只想把请求提高到 2 核。两台节点都支持普通容器原地调整，CPU Manager 都为 `none`，无额外拓扑约束。下表是假设的**调整前**快照，不是 ACK 默认预留值。

| CPU 账本 | worker-old | worker-new |
|---|---:|---:|
| Capacity | 8 | 8 |
| Allocatable（可分配） | 7500m | 7000m |
| 已记账的请求，含本副本 500m | 6500m | 5000m |
| 可追加 | 1000m | 2000m |
| 追加 1500m 后的余量 | 差 500m | 余 500m |

为什么可分配 CPU 更少的新节点反倒放得下？因为它上面其他 Pod 申请得更少。验算旧节点：去掉原副本的 500m，再加回 2000m，合计 `6500 − 500 + 2000 = 8000m`，超过 7500m。把 2000m 整笔追加会重复计算，拿此刻 CPU 利用率去减也不对。

```bash
kubectl describe node worker-old worker-new
kubectl get nodes worker-old worker-new -o custom-columns='NAME:.metadata.name,KUBELET:.status.nodeInfo.kubeletVersion,CPU:.status.capacity.cpu,ALLOC:.status.allocatable.cpu'
```

对照 `Allocated resources` 的 CPU Requests、该时点的 Pod 列表、节点池变更批次及每台机器实际生效的 kubelet 配置。按[资源预留规则](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/resource-reservation-policy/)核实系统和 Kubernetes 预留；它们已体现在 Allocatable 时不要再扣。若已经发起调整，现查的请求可能已经包含新声明，不能再当成变更前的账本。此时要回看历史快照和 §6.2 的容器分配状态。

[自定义 kubelet 配置](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/customize-the-kubelet-configurations-of-a-node-pool)与 VPA 是两条独立的变更路径。前者可能改变节点预算或让 kubelet 重启，后者针对 Pod；同一时间发生不能证明谁触发了谁。若实际使用 [ACK CPU 拓扑感知调度](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/topology-aware-cpu-scheduling)，还要核实该功能要求的托管 Pro 版及节点池 `cpuManagerPolicy: none`。这与上游 CPU Manager 的 `static` 独占分配不是一套开关，单看 `none` 也不能证明已经启用拓扑调度。

#### 2.3.2 节点池切了系统镜像，为什么老节点跑得好、新节点却加不进来

先认清三种容易混淆的“镜像”。**节点系统镜像**提供宿主机操作系统和启动基础；**容器镜像**提供应用及用户态依赖，普通 Linux 容器仍共享宿主内核；**节点池模板**是创建或更新机器时采用的一组参数，除了系统镜像，还可能指定运行时、引导脚本、组件和驱动安装方式。同一份推理容器镜像在旧机能跑，不能证明新机已具备加载驱动的条件。

按 [ACK 支持的操作系统镜像](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/overview-of-os-images/)核对集群版本、架构、启动模式和实际镜像 ID。ECS 能启动某个镜像，不等于它已进入 ACK 支持清单。自定义镜像还要核对首次启动脚本与节点初始化是否争用软件包锁、修改运行时配置，或带入旧的机器身份。不要直接用仍在集群中运行的 ECS 制作节点母盘。

假设扩容任务刚换了镜像，**尚未对旧机执行系统盘替换或滚动更新**。按创建时间把池里三台同规格 GPU 机器排成一行，下面的版本名是示意：

| 证据 | old-01 | new-01 | new-02 |
|---|---|---|---|
| 实例实际镜像 / 启动内核 | image-A / K1 | image-B / K2 | image-B / K2 |
| 引导记录 | 已完成 | 获取集群引导配置超时，kubelet 尚未启动 | 已完成 |
| Node / Ready | 存在 / True | 查不到对应的新 UID | 存在 / True |
| `nvidia.com/gpu` 可分配数量 | 8 | 无 Node，不能取值 | 未上报 |

这是两个故障，不能都归因于“新内核不兼容”。

- **new-01 没有节点对象。** 在创建活动中按实例 ID 反查引导日志。先确认等待的是哪个服务，区分 DNS 解析失败、网络超时、身份校验失败和脚本退出。示例中 kubelet 还没启动，排查设备插件和 Pod 事件为时过早。若 kubelet 已运行才查 API 连接、证书申请与注册被拒的原因。
- **new-02 能入群，不能接 GPU 任务。** 用实例 ID 对上 `spec.providerID`，比较宿主运行内核、实际加载的驱动、设备插件 Pod 与注册记录。若宿主本身就查不到设备，应先查总线或驱动；若宿主可见，再查插件是否部署、是否向 kubelet 注册、资源名是否改变。完整推演见[多环境纳管与验收](../../../kubernetes/operations/cluster/05-多环境集群新增节点纳管与验收.md)。

修改模板只说明后续操作有了新输入。**把模板改回 image-A 后，已经用 image-B 启动的两台机器不会因此自动变回 K1。** 先按平台实际变更任务判断是原机更新、替换还是仅影响后续扩容，再用一台隔离的新节点核验。若故障仍在，应继续比较引导依赖、可用区与网络差异，不要同时换镜像、驱动和网段。

### 2.4 节点数从三到四，四台为什么只有三台接流

以支持手动设置期望数的普通节点池为例，池的目标从 3 调到 4，底层伸缩组交付 ECS 后，还要完成系统初始化、身份引导、Node 注册、网络和设备准备。每一层都要能回答“第四台是谁”。

1. 看节点池活动里本次申请的实例 ID 和失败重试。手动设定数量不依赖 Pending Pod；工作负载驱动的扩容则先看是否存在可通过新增节点解决的调度失败。
2. 用 `spec.providerID` 对上实际实例。只有实例没有 Node 时，检查引导任务、访问 API 的网络和凭据。已有 Node 但未 Ready，读 Conditions 和 kubelet 事件。
3. 设备已上报，再看该 Pod 是否绑定、镜像与卷是否可用、服务端点是否包含这个新 UID。节点池“已激活”不是应用验收结论。

还要先辨认谁在管数量和维护。启用托管运维能力与启用按需扩容是两个问题；智能托管节点池由平台根据工作负载管理容量及相关维护，更不应假设可照搬普通池的手动操作。迁到自建环境，逐项找出负责配机、升级、修复与回收的组件，参见[节点组与动态供给](../../../kubernetes/operations/cluster/14-从节点组到动态供给.md)。

### 2.5 缩掉一台、指定移除和排空是同一个操作吗

假设池有四台，目标机器承载一个还未完成检查点的任务。三种操作看起来都是“少用这台”，失败后的结果却不同。

| 入口 | 真正要改变的状态 | 不能假设什么 |
|---|---|---|
| `kubectl drain` | 标记不可调度，尝试让可处理的 Pod 离开 | 不自动降低云端期望数，不保证超时后恢复原状 |
| ACK 手动调低期望节点数 | 让池数量减少 | 不保证移除指定机器；官方说明即使排水失败仍可能移除节点 |
| ACK 指定移除节点 | 让选定节点退出，按当前模式和选项处理底层资源 | 排水、退出集群、释放 ECS 和数据盘不是同一个结果 |

若必须先保住任务，第一步应确认检查点可读、替代容量和预算，检查[排空条件](../../../kubernetes/commands/05-kubectl工作负载发布与节点维护.md)。无法确认时停止缩容。必须指定节点时核对该模式是否允许、排水失败如何处理、是否同时释放实例与数据盘。不能把“先减少期望数”当作无损预演，也不要绕过池直接删除底层实例。

结束后同时核查三份记录：节点池新的期望值和活动、Node 与替代 Pod 的状态、实例和磁盘的实际归属。若旧实例仍保留，还要确认其已退出原集群，不再承载旧任务。PDB 保护的是经过驱逐接口的中断，不是对基础设施回收的否决权。

[节点池概念](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/node-pool-overview/) · [创建时的配置项](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/create-a-node-pool) · [kubelet 分批生效](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/customize-the-kubelet-configurations-of-a-node-pool) · [智能托管节点池](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/auto-mode-node-pool) · [手动调整数量](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/scale-a-node-pool) · [指定移除](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/remove-a-node-11)

#### 2.5.1 一台已有 ECS，从加入到退出会改变哪些状态

假设要把一台已有机器加入节点池，承载训练任务，之后再让它退役。最值得先问的不是“执行哪个命令”，而是**机器上的哪些内容必须保留，哪些控制器还在管理它**。

| 阶段 | 先看谁的状态 | 验收证据 |
|---|---|---|
| 加入前 | ECS 与原资源池 | 确认账号、地域、VPC、当前归属和盘上数据，核对是否仍属于其他集群或伸缩组 |
| 引导与注册 | 节点池活动、主机、kubelet | 任务与实例 ID 对得上，出现对应的 Node UID，心跳持续更新 |
| 放开业务 | 调度器、网络、卷与设备组件 | 调度限制符合预期；网络、存储和目标加速资源都通过验收 |
| 封锁 | Node 的 `spec.unschedulable` | 停止普通新调度，老任务可以继续运行。`SchedulingDisabled` 是展示标记，不是 `Ready=False` |
| 排空 | Pod、驱逐接口与工作负载控制器 | 老业务 Pod 已安全离开，检查点可读，替代实例真正提供服务。DaemonSet 仍在不等于排空失败 |
| 退出与处置 | 节点池、Node、ECS、磁盘 | 逐一确认是否还属于池、是否还在注册、是否补建、实例和卷是否按约定保留 |

**加入时的关键差别。** [添加已有节点](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/add-existing-ecs-instances-to-an-ack-cluster)区分自动与手动添加。按该文档的自动添加流程，会按节点池配置重置系统，原系统盘被释放，盘上数据会丢失；原数据盘虽保留，也要核对变化后的磁盘标识和挂载。手动添加能保留原操作系统，但要自行核验内核、运行时、引导与驱动兼容性。不要把“已有 ECS 加入集群”理解成只多一条数据库记录。

**退出时的反例。** 一个作业保存检查点需要 35 分钟，Pod 的 `terminationGracePeriodSeconds` 配了 2400 秒。按当前 [ACK 指定移除的自动排水说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/remove-a-node-11)，这个入口的默认优雅退出超时是 30 分钟，不能指望拿到完整 40 分钟；超时会中断并判排水失败，后续移除停止。此时既不能断言作业安全，也不能断言实例已释放。应预先在业务侧完成并验证可恢复的检查点，单独安排足够的排空窗口，再核实剩余业务。这个时间不是 Kubernetes `drain` 的通用默认值，也不能套给所有缩容流程。

迁到自建集群后，[节点管理](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/overview-of-node-management/)中的调度、驱逐与应用恢复仍能用 Kubernetes 对象验证；自动重装、超时、补建和磁盘回收则要查实际机器管理系统。尤其不要把删除 Node 当成关闭主机或解除存储写入权。

### 2.6 为什么新节点池里没有原来的安全沙箱选项

先分清产品里的“容器运行时”和上游 CRI 接口里的“运行时处理器”。[ACK 的运行时对比](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/comparison-of-docker-containerd-and-sandboxed-container)把 containerd、安全沙箱和历史 Docker 环境列成产品选项。上游则允许同一 CRI 实现对接多种 handler。因此，自建集群里存在 containerd 不代表只能创建普通进程容器；ACK 上有一个叫 runv 的类，也不代表任意节点都能运行它。

假设旧池属于 ACK 1.33，新池准备放到 1.35 集群。对比页只写了安全沙箱的起始版本，而[安全沙箱说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/overview-10/)和[节点池专项限制](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/node-pool-management-in-sandboxed-containers)给出的适用范围是 ACK 托管或专有集群 1.16 至 1.34。按这个范围，不能用 1.33 的成功记录承诺 1.35 支持。这里是该功能的文档边界，不是上游 RuntimeClass 的版本限制，也不表示旧版本仍处于维护期。

对于落在范围内的环境，还要取以下条件的交集，具体以目标地域、版本的最新支持清单和实际可选项为准：

| 维度 | 专项文档里的约束 | 判断错误时的典型现象 |
| --- | --- | --- |
| 机器 | 要求弹性裸金属规格 | 普通 ECS 有空闲 CPU，也不能据此认定可以作为沙箱节点 |
| 系统镜像 | 不支持自定义或云市场镜像；在上述范围的 1.30 及以上版本要求 Alibaba Cloud Linux 3 | 沿用普通池的自定义基线时无法按原条件建池 |
| 网络 | 支持 Flannel 和部分 Terway 组合；Terway 独占 ENI、DataPath v2 不在该说明的支持范围 | 同样叫 Terway，另外一个集群的网络模式却不兼容 |

先查控制台或集群配置中的准确版本和网络模式，再核对节点池支持矩阵。创建阶段就无法选出组合时，修改 Pod 镜像或调大 requests 都不解决问题。若目标版本没有受支持的组合，应先评估替代隔离架构，而不是为保留旧类名退回失去维护的版本。

### 2.7 Pod 上已经写了 runv，怎样确认实际运行方式

在[普通容器与 runV 的对比示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/differences-between-runc-and-runv)里，`runv` 是集群提供的 RuntimeClass 名称。它表达请求的隔离方式，不是判断实例已经运行成功的充分条件。

```bash
kubectl get runtimeclass runv -o yaml
kubectl -n demo get pod infer-0 -o json |
  jq '{uid:.metadata.uid, class:.spec.runtimeClassName,
       overhead:.spec.overhead, selector:.spec.nodeSelector,
       node:.spec.nodeName, conditions:.status.conditions}'
```

类不存在，先核实是否选对集群、是否真的提供安全沙箱。类存在而尚未绑定，比较选择条件和额外资源预算。已绑定时，按节点和 UID 对照[实际沙箱实例](../../../containers/interfaces/02-容器运行时接口-CRI.md)、对应处理器与组件日志。如果规约里没有 runv，先比较发布模板和最终 Pod 是否被修改，不要仅凭节点池名称判断运行方式。

### 2.8 为什么只复制 RuntimeClass 仍然缺功能

ACK 还记录过 [sandboxed-container-controller](https://help.aliyun.com/zh/ack/product-overview/sandboxed-container-controller) 负责的沙箱扩展，例如虚拟机规格计算、客户机内核参数和部分存储直通。它与节点上实际启动沙箱的处理器不是同一个组件。变更记录里还包含早期版本的实现，不能仅凭历史条目断定目标集群已经安装相同控制器。

举例：原环境的 Pod 带有存储直通注解，迁移后相同的注解仍能被 API Server 保存，应用也能读文件。若目标没有对应的实现，实际可能走了宿主共享路径。比较时应同时记录最终规约、控制器和处理器版本、客户机内可见挂载及实际读写路径。参见[迁移后验证卷、日志与设备](./02-从ACK手册到自建集群.md)。

### 2.9 节点挂了数据盘，为什么根盘还会满

先问清“给谁加盘”。[ACK 节点数据盘说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/attach-data-disks-to-nodes)描述的是在节点初始化阶段安排 kubelet、容器运行时目录的放置。它不是业务 Pod 申请的 PVC，也不会让已有节点上的任意文件自动搬家。对于存量节点还要区分原地调整与切换节点池。

以[节点池文档](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/create-a-node-pool)所述的一种布局为例，数据盘承载 `/var/lib/container`，kubelet、containerd 目录再挂到这个位置下。具体路径随系统、运行时及初始化配置变化。核对旧节点和新节点各一台：

```bash
lsblk -o NAME,TYPE,SIZE,FSTYPE,MOUNTPOINTS
for dir in /var/lib/container /var/lib/kubelet /var/lib/containerd /var/log/pods; do
  if test -d "$dir"; then
    findmnt -T "$dir" -o TARGET,SOURCE,MAJ:MIN,FSTYPE
  fi
done
```

如果 kubelet 和运行时目录均在 `vdb`，而实际 Pod 日志目录、系统 journal 或采集队列仍在 `vda`，日志高峰仍可能填满系统盘。不能从目录名前缀或控制台的“已挂载”推出它们共享同一份可用空间。还要对齐 kubelet 实际报告的文件系统，避免把厂商支持的布局直接套用到自建集群。参见[节点盘与容器写入的对应关系](../../../../storage/kubernetes/volumes/13-节点临时存储计量与磁盘空间追查.md)。

### 2.10 云盘从 100 GiB 扩到 200 GiB，为什么 Pod 还在 Pending

按[ACK 节点系统盘或数据盘扩容指引](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/expand-the-system-disk-or-data-disk-of-a-node)，扩容并不只改变一个数字。以下是分层验收顺序，设备和文件系统类型必须以现场为准：

| 实际观察 | 能说明什么 | 下一步 |
| --- | --- | --- |
| 云端 200 GiB，节点块设备仍是 100 GiB | 客户机还未看到目标容量，或查错实例、磁盘 | 先对上节点、卷标识与块设备 |
| 磁盘 200 GiB，承载目录的分区 100 GiB | 容量尚未传递到分区 | 核实是否整盘、分区或 LVM 布局 |
| 分区或逻辑卷已扩大，目标路径 `df` 仍约 100 GiB | 文件系统未扩展或查错挂载点 | 对照文件系统类型及实际源设备 |
| 目标路径已扩大，Pod 仍报 `Insufficient ephemeral-storage` | 实际可写空间与调度预算仍可能不同 | 对比节点报告容量、可分配量和已分配请求 |

```bash
# 节点上：这里假设目标目录是 kubelet 数据根
df -hT /var/lib/kubelet
# 管理端：只核对相同节点
kubectl get node worker-a -o json | jq '{
  capacity:.status.capacity["ephemeral-storage"],
  allocatable:.status.allocatable["ephemeral-storage"]}'
kubectl describe node worker-a
```

扩的是独立镜像盘，不应期待节点临时存储调度容量一定等量增长。若确实扩了计量所用的文件系统，再核对节点上报时点和对应系统版本的刷新要求。ACK 文档中的部分步骤涉及重启 kubelet，有工作负载影响；不要把它当成所有布局的固定诊断动作。最后回到[调度器看到的请求与余量](../../../kubernetes/operations/cluster/02-调度与资源管理.md)。

### 2.11 同为 32 核、128 GiB，最大 Pod 数为什么影响内存预算

先区分上游机制与托管默认值。上游定义节点 Capacity、预留和 Allocatable 的关系；[ACK 节点资源预留策略](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/resource-reservation-policy/)说明平台如何给出默认值。以下按手册中 **1.28 及以上版本的默认规则**举例，假设是适用该策略的 Linux 节点池、没有自定义覆盖。具体环境应核对配置与实际报告，不把示例套到其他版本或自建节点。

CPU 按区间累加。32 核节点的总预留量为：

```text
前 1 核       1000m × 6%      = 60m
第 2 核       1000m × 1%      = 10m
第 3～4 核    2000m × 0.5%    = 10m
剩余 28 核   28000m × 0.25%   = 70m
合计                           150m
```

在这套默认规则下，`kubeReserved` 和 `systemReserved` 各占一半，即各 75m，不是各扣 150m。内存预留取 `11 × 支持的最大 Pod 数 + 255` MiB 与节点内存 25% 两者中的较小值。假设两台机器都未碰到 25% 上限：

| 节点池 | 支持的最大 Pod 数 | 预留量 | 假设硬驱逐阈值为 300 MiB，合计扣减 |
| --- | ---: | ---: | ---: |
| A | 64 | 959 MiB | 1259 MiB |
| B | 110 | 1465 MiB | 1765 MiB |

两台机器即使现在都只运行 20 个 Pod，仅这一项就能相差 `(110 - 64) × 11 = 506 MiB`。最大 Pod 数不是当前 Pod 数；网络插件和节点配置也可能影响上限。绝对值仍要从**实际报告**的 `capacity.memory` 起算，不能假设内核刚好上报 128 GiB。

### 2.12 节点池更新后，是预留变了还是代理变了

```bash
kubectl get nodes worker-a worker-b -o custom-columns='NODE:.metadata.name,KUBELET:.status.nodeInfo.kubeletVersion,PODS:.status.capacity.pods,TOTAL:.status.capacity.memory,ALLOC:.status.allocatable.memory'
kubectl describe node worker-a
kubectl describe node worker-b
```

先对齐系统镜像、内核、最大 Pod 数和节点池版本。若总量相同但 `TOTAL - ALLOC` 不同，核查实际预留、硬阈值和大页配置。若 `ALLOC` 相同但已分配请求不同，检查新增的常驻 Pod、注入的 Sidecar 与工作负载，而不是继续调小预留。

按[节点池 kubelet 配置说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/customize-the-kubelet-configurations-of-a-node-pool/)，平台默认策略迭代与主动修改节点池参数不是同一件事。旧节点可能保留此前策略，节点池变更时还可能分批生效并重启 kubelet。应核对每台节点的实际值和变更时点，不要在宿主机直接覆盖平台托管配置。迁出托管环境时，沿[从节点预留到单个 Pod 的计算](../../../kubernetes/scheduling/15-从节点预留到Pod可调度容量.md)重新校准。

### 2.13 同样写了绑核，为什么分到的 CPU 不同

先确认是谁负责挑核、谁负责把结果落到容器。以下几条路径不是同一个开关：

| 路径 | 谁做决策 | 检查哪一份结果 |
| --- | --- | --- |
| 上游 kubelet 的 CPU Manager | 在选中节点后，按本机策略和分配状态选择 CPU | 最终 QoS、独占资格、CPU 集和兄弟线程 |
| [ACK CPU 拓扑感知](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/topology-aware-cpu-scheduling) | 增强调度器结合上报的拓扑选取，节点侧组件落实绑定 | Pod 注解、分配结果、目标容器的有效 CPU 集 |
| [ACK CPU 与 GPU 联合分配](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/enable-numa-topology-aware-scheduling) | 调度阶段联合考虑 CPU 和设备亲近域 | CPU 集、实际设备 ID 与两者的 NUMA 对照 |

例如应用限制为 4 CPU。按手册的普通绑核策略，重点核对分配结果是否有 4 个逻辑 CPU 及它们对应的物理核。面向特定处理器拓扑的自动策略则可能给出比声明更多的 CPU ID，不能用集合长度推算 CPU 时间上限。若 Pod 直接指定 `nodeName` 绕过调度器，也就缺了增强路径中的选核步骤。

[ACK 的联合分配手册](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/enable-numa-topology-aware-scheduling)明确限制与单独的 CPU、GPU 拓扑感知功能同时启用。不要仅因两处都有 `cpuset-scheduler` 就叠加注解。还要分清 **CPU 与 GPU 联合放置并不自动验证普通内存和 HugePages 的分布**。

节点池使用原生内存管理策略时，按[可配置的 kubelet 参数及前提](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/customize-the-kubelet-configurations-of-a-node-pool/)核对版本、内存管理策略和各域预留。把 `systemReserved`、`kubeReserved` 或硬阈值改了，却保留旧的每域预留，可能使配置不一致。先比对实际值，再用[按域拆分内存的算例](../../../kubernetes/scheduling/17-HugePages资源申请与节点内存分配.md)复核。

### 2.14 CPU 已经绑在本地域，为什么内存还在远端

一个进程先在域 1 初始化大量缓冲区，随后线程绑定到域 0。改变线程允许使用的 CPU，并不意味着此前分配的内存页都会同步迁走。此时要核实的是已有页面，而不是再调一次 CPU 数量。

[ACK 内存就近访问加速](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-the-nearby-memory-access-acceleration-feature-on-multi-numa-instances)面向已绑核的应用，尝试把远端页迁向本地域。手册中的 `bestEffort` 是这项迁移策略，不是 Pod 的 BestEffort QoS，也不是 kubelet 的拓扑策略 `best-effort`。

验收时保存同一实例的三个时间点：绑定完成、迁移结束、业务恢复稳定负载。检查事件详情中的迁移方向和失败进程，不能只看 `completed` 字样；然后对照[实际驻留页和 CPU 亲和性](../../../../operating-systems/linux/system-internals/04-memory-management/07-NUMA内存局部性.md)，最后比较相同请求规模下的延迟和吞吐。如果进程已重启或模型已换版，就不能把前后差异单独归因于页面迁移。

### 2.15 节点修复成功，为什么业务仍不能接流

假设 10:00 节点报告 PLEG 异常，10:04 事件中心出现修复动作，10:06 显示成功，但访问服务仍返回 503。这三个时间点对应不同层的证据。下面按[节点异常排查指南](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/node-troubleshooting)和[托管节点自愈规则](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/auto-repair/)推演，时间是示意值。

1. **先查观测是否正常。** PLEG 是 kubelet 感知容器变化的机制。若运行时请求变慢或磁盘阻塞，kubelet 可能无法及时刷新容器状态。即使 `systemctl` 显示进程仍在，也要看 CRI 是否能返回、症状是否跨多个 Pod。PLEG 异常本身不是磁盘损坏的证据。
2. **再查谁决定动手。** [上游节点问题检测器](https://kubernetes.io/docs/tasks/debug/debug-cluster/monitor-node-health/)可以由 DaemonSet 或主机守护进程运行，用事件报告临时问题、用节点条件表示持续性问题。检测器上报不等于授权重启。ACK 还要核对节点池模式、故障持续时间及动作限制。以手册的系统与组件修复规则为例，`KubeletNotReady(PLEG)` 的阈值为 180 秒，先尝试运行时和 kubelet 层的修复；是否进一步重启实例取决于策略。不要把这个时间当成 Kubernetes 的通用驱逐时限。
3. **核实执行记录。** 在事件中心区分 `NodeRepairStart`、`NodeRepairAction` 和 `NodeRepairSucceed`，失败与跳过分别查 `NodeRepairFailed`、`NodeRepairIgnore`。若无相应动作记录，再核对 systemd 日志、实例操作记录和时间同步，不能把一次本地服务重启归因于云端。
4. **最后验证数据路径。** 节点恢复后，Pod 可能需要重新启动、挂载或等待探针；即使 Pod 已就绪，入口仍可能在等待后端健康检查。故障前手工封锁的节点也不一定被自动解封。

```bash
kubectl get node worker-a -o json | jq '{
  cordoned:(.spec.unschedulable // false), boot:.status.nodeInfo.bootID,
  conditions:[.status.conditions[] | {type,status,reason,lastTransitionTime}]
}'
kubectl -n demo get pods -l app=api -o wide
kubectl -n demo get endpointslice -l kubernetes.io/service-name=api -o json |
  jq '.items[].endpoints[]? | {uid:.targetRef.uid,addresses,conditions}'
```

例如旧 Pod 在修复中已经被替换，新 UID 仍在等卷，普通 Service 还没有可用端点。这时节点修复成功与业务不可用并不矛盾。若端点已正确，再对齐 Service 端口、负载均衡后端与实际请求。自建时应分别验证[本机进程监督、运行时与状态回写](../../../kubernetes/pods-workloads/13-kubelet同步循环与节点重启.md)、节点问题上报和有权限的修复执行器，它们不能相互替代。

## 3. Terway、Flannel 与地址预算

ACK 的 Terway 和 Flannel 在 Pod 地址来源、路由与功能上不同。Terway 使用适用 VPC 地址/ENI 能力，Flannel 使用其规划的容器网络方式；具体模式与功能应按集群版本和正式组件说明核对。

vSwitch 地址、ENI 限制、节点密度、可用区、Service/Pod CIDR 与互联网络都会影响扩容。创建后改变网络模型不是一个可随意切换的普通开关，规划时要保留增长与迁移空间。[ACK 网络规划](https://www.alibabacloud.com/help/en/ack/ack-managed-and-ack-dedicated/user-guide/kubernetes-cluster-network-planning)提供了插件与地址条件。

教学算例：某子网已扣除保留和其他资源后还有 200 个可用地址，新增 10 个节点的计划路径每节点需要 1 个节点地址和 20 个同时占用的 Pod 地址，则需 210 个，地址预算已经不足。实际占用受 ENI/多地址与 CNI 模式影响，这里不是所有 ACK 模式的固定公式。

### 3.1 在集群内能通信，为什么只有 Pod 访问外部服务超时

以访问同一个获准访问的外部对象仓库为例，先确认 Pod 和节点解析到了相同地址、走相同协议，区分 DNS 失败、建连超时和对端已返回拒绝。再问：**到达出口网关之前，包的源地址是谁？**

按 [ACK 单栈公网 NAT 网关示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-a-pod-to-access-an-external-network)，不考虑独立 EIP、额外代理和自定义出口实现：

| 网络路径 | NAT 网关需要覆盖的来源 | 节点能下载但 Pod 失败时先看 |
|---|---|---|
| Terway，Pod 用 VPC 地址 | Pod 所在地址范围 | 是否只覆盖了节点交换机而遗漏 Pod 交换机 |
| ACK Flannel，Pod 先经过节点地址转换 | Pod 所在节点的地址范围 | 新节点所属子网有没有相应出口路径 |

[插件对照](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/comparison-between-terway-and-flannel)与[跨节点路由](../../../../networking/kubernetes/cni/02-Flannel.md)解释的是地址怎么送达；公网出口还涉及源地址转换。云上看相关网卡、路由表、SNAT 匹配范围和对端允许的出口 IP。自建时按相同方法核对主机伪装、出口路由器和对端实际看到的源。若请求走私网服务端点，先确认私网路径，不要误套公网 NAT 规则。

### 3.2 同一条 NetworkPolicy 换到新节点池，效果为什么不一样

[ACK 的网络策略说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-network-policies)将这条配置路径限定在支持的 Terway 共享 ENI 节点上，不适用于独占 ENI 节点池。普通 ECS 节点还要区分建集群时的初始组件版本、加速模式、启用选项及当前节点是否完成生效步骤。只看当前 Terway 镜像版本，不能推出已有节点一定采用同一种策略实现。

假设两个客户端都在 apps，访问 data 中的数据库。A 位于旧池，B 位于新池，只有 A 表现符合预期。依次固定目标 Pod 与目标端口、比较调用方标签及节点池、检查两端的网络模式和执行器，再看实际新连接与已有连接。若 B 失败在查名阶段，还没有验证到数据库的规则。

把[源端和目的端选择器](../../../../networking/kubernetes/security/04-NetworkPolicy.md)迁到自建集群时，要确认新数据面确实支持并启用这套语义。云安全组、标准 NetworkPolicy 和应用角色各有作用域，不能拿其中一层的允许结果代替另外两层。

### 3.3 开了节点缓存，为什么老副本的 DNS 配置没变

[ACK NodeLocal DNSCache](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-nodelocal-dnscache) 的一种路径是由准入组件给新 Pod 注入解析设置。集群默认注入、命名空间选择和手工配置的适用范围不同；普通节点与虚拟节点的运行方式也不同。不能按是否存在一台同名 DaemonSet 来判断每个副本都已经使用缓存。

```bash
kubectl get namespace apps --show-labels
kubectl -n apps get pods -l app=api -o custom-columns='NAME:.metadata.name,CREATED:.metadata.creationTimestamp,NODE:.spec.nodeName,HOST:.spec.hostNetwork,POLICY:.spec.dnsPolicy,DNS:.spec.dnsConfig.nameservers'
kubectl -n kube-system get deploy,daemonset
```

在按命名空间启用的场景，先看 `node-local-dns-injection=enabled` 是否在 Pod 创建前就存在，再对照原模板是否为普通 Pod 的 ClusterFirst 或使用主机网络时的 ClusterFirstWithHostNet。实际 Pod 上可能已经被改成 None 并显式填写 nameservers，要同时看模板、最终对象和容器里的解析文件。旧副本不会因为后来改标签而重新经过创建准入。

[组件版本说明](https://help.aliyun.com/zh/ack/product-overview/ack-nodelocal-dnscache)区分注入控制器与缓存代理：前者异常可能仅影响新建 Pod，后者异常则可能集中影响同节点的既有应用。若只有一个业务副本读到固定地址，另查[Pod 的 HostAliases 和 DNS 策略](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-dns-resolution)。自建环境对照[上游节点缓存的监听模式](../../../../networking/kubernetes/service-routing/11-CoreDNS与节点本地缓存.md)，不要假设存在同样的标签与注入器。

### 3.4 有 SNAT 条目，为什么新增交换机上的 Pod 仍然超时

先把[公网出口配置](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/enable-an-existing-ack-cluster-to-access-the-internet)拆为三个独立判断。以普通 IPv4 Terway Pod 为例，不经过专用代理：

1. **流量送到哪个网关？** 从失败 Pod 的 IP 找到 ENI 和交换机，读该交换机**实际关联**的路由表。按目标地址匹配有效下一跳。系统路由表里有指向公网 NAT 网关的默认路由，不证明新子网的自定义路由表也有；还可能有更具体的路由。
2. **这个网关是否转换这个源？** 在实际下一跳上核对 SNAT 条目覆盖范围和关联的弹性公网 IP（EIP）。网关 A 有条目、交换机 B 却路由到网关 B，和“根本没有配置条目”是两种故障。换成默认 ACK Flannel 路径，按第 3.1 节先换成节点身份检查。
3. **对方实际接纳哪个地址？** 比较每个出口的外部入口记录。多个 EIP 都可能被使用时，不能只核对第一次看到的地址。测试本集群自己创建的公网负载均衡也可能走集群内的转发路径，不能替代真实外部依赖的记录。

如果只有新 Pod 超时，核对[新旧 ENI 与交换机](../../../../networking/kubernetes/cni/05-Pod地址分配与IPAM容量.md)。如果同一批旧 Pod 也仅在高峰出错，检查[公网 NAT 网关指标](https://help.aliyun.com/zh/nat-gateway/view-monitoring-data)：端口分配失败增加先查同一目标的会话集中度；新建丢弃增加先查建连突发；并发丢弃增加再看在途和长期保留的连接。三者都可能发生在带宽还有余量时。

### 3.5 Pod 独享 EIP，谁维护绑定

[独立 EIP 指南](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/associate-an-eip-with-a-pod-1)所述 ECS 节点路径由扩展控制器协调云上绑定，不能把 Pod 注解直接当作绑定成功。历史上的 Terway 内置 EIP 功能在 v1.7.0 移除，读旧集群配置时先认清版本和控制器。

```bash
kubectl -n demo get pod orders-0 -o wide
kubectl -n demo get podeips.alibabacloud.com orders-0 -o yaml
kubectl -n demo describe pod orders-0
```

分三步读：Pod 现在的 UID、IP 和节点是什么；同命名空间同名 PodEIP 记录了什么；云上 EIP 当前到底关联哪张网卡和私网地址。对象类型不存在、对象不存在、对象已创建但绑定失败分属 API 注册、协调触发、实际执行三个问题，还要排除当前身份无权查看。同名 Pod 重建后可能换 IP，不能只比名称。

### 3.6 有公网端口映射，主动访问时就会用同一地址吗

[PodDNAT](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-dnat-to-expose-a-pod) 回答的是外部客户连接某公网端口时，应送往哪个 Pod 的监听端口。可通过 `kubectl -n demo get poddnats.alibabacloud.com orders-0 -o yaml` 核对分配结果。只有实际声明此类映射时才会有对应对象。

假设外部连接 `203.0.113.8:30443` 被转给 Pod 的 `8443`，这条入站连接的回包沿映射返回。稍后 Pod 主动向合作方 `443` 建立的连接是**另一条流**，可能经共享 SNAT 从 `203.0.113.9` 发出。前一条连接成功，不能证明后一条的路由、地址或允许列表正确。

### 3.7 Linux 表很空，Terway 的连接表也很空吗

在启用对应 eBPF 数据面的节点上，先确认 Terway 版本、容器名和实际转发路径。以下按 [Terway 连接跟踪指南](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/optimize-conntrack-configuration-in-terway-mode)中的组件布局举例；第二条需要获准在目标组件中执行状态查询，替换成第一条找到的具体 Pod。

```bash
kubectl -n kube-system get pods -o wide --field-selector spec.nodeName=worker-a
kubectl -n kube-system exec terway-eniip-xxxxx -c policy -- cilium status --verbose
```

```text
BPF Maps: dynamic sizing: on (ratio: 0.002500)
Non-TCP connection tracking   65536
TCP connection tracking       131072
```

这两行表示容量，不是当前占用。动态大小取决于内存和比例，不能把一台机器的数套到所有节点。若已采集 `cilium_datapath_conntrack_gc_entries`，固定节点、地址族、协议和同一轮回收，合并 `alived` 与 `deleted` 看回收前规模。比如 IPv4 TCP 存活 9 万条、删除 2 万条，回收前约 11 万条，不能说还有 11 万条活跃 TCP 会话。回收采样也可能错过两轮之间的峰值。

Terway 文档注明从 1.14.0 起该监控接口默认关闭。没有时间序列先查 `prometheus-serve-addr` 和采集目标，不当作零。缩短回收周期会增加 Agent 的 CPU 开销，扩大映射要付出内存成本。若异常只出现在一台机器，先对齐该节点的丢弃、回收、资源压力和[内核连接跟踪](../../../../operating-systems/linux/system-internals/07-network-stack/09-Netfilter-Conntrack与NAT.md)，再与共享网关的指标对照。

### 3.8 创建双栈集群前，先核对哪四处地址

按 [ACK 托管集群的创建配置](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/description-of-configuration-items-for-ack-managed-clusters)，双栈并不表示所有内部通信改用 IPv6。该文档中的 Worker 与控制面通信仍使用 IPv4。对照下列条件，读者可以把同一套问题带到自建集群：

| 位置 | 具体检查 | 对应的通用能力 |
|---|---|---|
| VPC 和交换机 | VPC 已支持 IPv6，所用可用区的相关交换机有可用的 IPv6 地址空间 | 节点及工作负载网络有实际可达的前缀 |
| 实例与网卡 | Terway 共享 ENI 模式检查实例规格支持 IPv6，且两族支持的地址数量相同 | 每节点能按预期给一份沙箱分配成对地址 |
| 插件与数据面 | 确认所选产品组合支持分配、转发和所需策略 | 两族 IPAM、路由和 Service 代理均可用 |
| Service 地址池 | 该创建入口的 IPv6 段要求 ULA 范围 `fc00::/7`，前缀长度为 `/112` 至 `/120` | 独立规划虚拟地址池，不当作可路由的 Pod 公网段 |

[ACK 集群网络规划](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/kubernetes-cluster-network-planning)将 Terway 与 ACK 适配的 Flannel 区分开。此处的支持矩阵不是对开源 Flannel 所有版本的结论。换平台时先核对具体实现；自建场景的节点前缀切分见[Pod 地址分配与 IPAM 容量](../../../../networking/kubernetes/cni/05-Pod地址分配与IPAM容量.md)。

### 3.9 Pod 已经有 IPv6，为什么只能访问私网

按 [ACK 为 Pod 配置 IPv6 公网访问的说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/allocate-ipv6-internet-bandwidth-to-a-pod)，在其适用的普通 ECS 节点、Terway 双栈场景里，分到 IPv6 地址与取得公网能力是两个步骤。还要核对 IPv6 网关、`ack-extend-network-controller` 的 `ipv6gw` 控制器、对应授权和具体 Pod 的关联状态。该注解方案不直接适用于 ECI 或 ACS 实例。

```bash
kubectl -n shop get pod orders-0 -o jsonpath='{.metadata.uid}{" "}{.status.podIPs[*].ip}{"\n"}'
kubectl api-resources --api-group=alibabacloud.com
kubectl -n shop get podipv6gws.alibabacloud.com orders-0 \
  -o custom-columns='OWNER:.metadata.ownerReferences[*].uid,IP:.spec.ipv6Address,ONLY-OUT:.spec.egressOnlyRule,GATEWAY:.status.ipv6GatewayID,RULE:.status.ipv6EgressOnlyRuleID'
```

假设 Pod UID 简写为 `a72c`，IPv6 末尾是 `::9`，而查询同名关联对象得到：

```text
OWNER   IP                ONLY-OUT   GATEWAY   RULE
b19f    2001:db8:10::4    true       gw-old    rule-old
```

这是教学用的旧对象样本。先确认持有者 UID 及 IPv6 地址属于哪一代 Pod，再看控制器事件和当前云侧关联；同名 StatefulSet Pod 重建后，旧规则 ID 不足以证明新地址已经配置。如果策略是只出，外部无法主动建立新入站连接并不意外；要验证的是 Pod 发起的出站请求和返回流量。

无此 CRD 时先确认是否采用了这套控制器。迁出后真正需要替代的是源地址到出口的路由、外部可达性和有状态访问控制，而不是复制 `PodIPv6GW` 这个名称。

### 3.10 集群安全组已经放行，为什么只有一个节点池不通

先把“集群”拆成两条连接。控制面与节点维持管理通信是一条，工作负载连数据库是另一条。节点能注册、状态为 Ready，不能代替后者的验证。按[集群安全组说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-security-group-rules-to-enforce-access-control-on-ack-clusters)，选用已有安全组时不能假设 ACK 自动补齐额外规则。推荐配置还区分普通组、企业组和网络插件，不能把 Flannel 的 Pod 网段配置原样套到 Terway。

假设老池能访问 `data/db`，新池超时。比较两个客户端时，固定数据库后端、协议与目的端口，记录：

```bash
kubectl -n apps get pods -l app=api -o wide --show-labels
kubectl -n data get endpointslice -l kubernetes.io/service-name=db -o wide
kubectl -n kube-system get daemonsets -o wide
```

从输出找客户端所在节点、Pod 地址和候选后端，再从网卡清单把时点一致的 IP 对到实际 ENI、vSwitch 和关联安全组。若业务包使用辅助 ENI，只看节点主网卡就可能查错对象。若是同机本地转发，先确认是否经过该 ENI。DaemonSet 名称也不能证明某个端点的规则已经生效。

回到 §3.2 的适用条件：[Terway 策略说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-network-policies)针对普通 ECS 共享 ENI 的标准策略。初始版本早于 1.9.0 的集群，升级组件不会自动切换原有策略实现；初始版本从 1.9.0 起的 `terway-eniip` 路径按 eBPF 核对。还要检查内核、加速模式和已有节点生效条件。不能因为底层出现 eBPF 就推断可以提交任意 Cilium 扩展策略。

### 3.11 改了 Terway 的安全组列表，为什么新旧副本结果不同

[ENI 多安全组配置](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/associate-multiple-security-groups-with-an-eni)改变的是新建 Pod 及其新网卡的关联配置，不会逐个改写存量 Pod 的安全组。**改网卡将关联哪些组**与**修改现有关联组中的规则**是两种变更，后者不能按“只影响新 Pod”理解。

| 时间 | 观察到的对象 | 能推断什么 |
|---|---|---|
| 09:00 | 副本 A 的 ENI 关联甲组 | 甲组参与 A 的判定 |
| 09:10 | 组件配置改为甲、乙两组 | 表示创建期望，尚未证明 A 挂上乙组 |
| 09:20 | 新副本 B 的新 ENI 实际关联甲和乙 | B 要合并两组规则计算，不是任选一组允许即可 |

例如甲允许、乙同优先级拒绝同一来源，B 的新连接就可能失败。先对比[合并排序与子网 ACL](../02-VPC交换机路由安全组与网络ACL.md)，不要靠反复重建业务副本验证。若新副本甚至未拿到 IP，先读 Pod 事件和网卡创建错误：多组必须同类型、同 VPC，设置被保存不代表创建 ENI 一定成功。还要核对配置渠道、组件版本和已有接口的实际绑定。

### 3.12 网络诊断说能通，能证明刚才的连接没有丢包吗

[ACK 网络诊断](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/network-diagnostics)会根据源、目的、端口和协议构建拓扑，结合采集的节点网络栈与云配置模拟路径。模拟的是采集时的条件，不是历史报文回放。工具可能在 ECS 执行采集命令或下发采集 Pod，需要单独授权，不属于前面的只读对象查询。使用前核对支持范围，例如文档要求待诊断 Pod 处于 Running，且不适用虚拟节点。

举例：10:00 超时，经地址转换命中后端 B；10:05 B 已被替换，当前 Service 只指向 A。此时模拟通过，证明不了 B 曾经可达。先用故障时刻的 Pod UID、实际端点、地址族、五元组和节点固定旧路径，再核对[请求和应答的最后可见位置](../../../../networking/kubernetes/security/05-网络策略执行点与跨层丢包定位.md)。如果旧记录不存在，应写明“当前路径未复现，旧后端缺证据”。

## 4. RAM、RBAC、Worker Role 与 RRSA

RAM 控制云资源操作，Kubernetes RBAC 控制集群 API，节点 Worker Role 支持节点相关云能力，应用则应尽可能使用更细粒度的工作负载身份。

RRSA 将 ServiceAccount 与受信任云角色关联，Pod 用 OIDC Token 换取 STS 身份。需要同时配置 OIDC/角色信任、ServiceAccount 范围、注入或 SDK 支持与刷新，不能仅创建一个 SA 就声称完成云权限隔离。见 [ACK 授权](https://www.alibabacloud.com/help/en/ack/ack-managed-and-ack-dedicated/user-guide/authorization-overview/)与 [RRSA](https://www.alibabacloud.com/help/en/ack/ack-managed-and-ack-dedicated/user-guide/use-rrsa-to-authorize-pods-to-access-different-cloud-services)。

还要限制应用取得节点元数据凭证的路径。配置 RRSA 是身份链的一部分，不是忽略节点与网络安全的理由。

### 4.1 能下载集群凭据，为什么流水线不能发布

按请求目标区分[云资源授权](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/create-a-custom-ram-policy)和[集群内 RBAC](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/grant-rbac-permissions-to-ram-users-or-ram-roles)。获取集群连接信息、用该凭据访问 Kubernetes、工作负载调用对象存储是三条独立链路。已有 Kubeconfig 直连 API 时，不一定每次都会重新请求云平台下载凭据。

```bash
kubectl config current-context
kubectl auth whoami
kubectl auth can-i get deployments.apps -n shop
kubectl auth can-i patch deployments.apps -n shop
kubectl auth can-i update deployments.apps --subresource=scale -n shop
```

假设开发者终端返回三个 yes，流水线只有第一项 yes。先核对两端的集群和实际身份，再检查发布程序发出的动作。修改已有工作负载可能使用 patch；只允许更新 scale 不等于允许改镜像。若请求在准入阶段被拒，增加 RAM 权限并不能让校验通过。

反向案例：应用已能创建，但读取 OSS 报云端权限错误。此时沿 ServiceAccount、角色信任与 SDK 实际使用的临时身份排查。将同一架构迁到自建集群时，云角色可以换成目标系统的身份联合机制，Kubernetes 的资源、子资源与动词检查仍然适用。历史操作者见[API 审计与请求追溯](../../../kubernetes/security/cluster/14-API审计与请求追溯.md)。

### 4.2 同一个 Pod，谁负责给它换凭据

先看需要轮换的究竟是什么。程序直接用 SDK 读取 OSS，和程序从本地文件读取数据库密码，走的是两条链。

| 方案 | 谁把什么交给谁 | 典型故障 |
|---|---|---|
| [RRSA](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-rrsa-to-authorize-pods-to-access-different-cloud-services/) | 令牌由 kubelet 投射，支持的凭证提供者读取文件，向 STS 换取角色临时凭证 | 新 Pod 缺少角色参数、SDK 沿用旧令牌、兑换成功但角色无目标前缀权限 |
| [KMS 凭据导入](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/use-csi-secrets-store-provider-alibabacloud-to-import-alibaba-cloud-kms-service-credentials) | 提供者按配置获取外部凭据，可通过挂载文件或配置的 Secret 同步路径交付 | 源版本已变但安装的组件未刷新、目标键映射有误、程序未重读 |

使用 RRSA 时，按集群是否安装和启用 `ack-pod-identity-webhook` 区分准入注入与手工配置。先看已创建的 Pod 是否使用目标 ServiceAccount、是否有正确受众和令牌路径，再查临时会话续期。[首次读取成功、续期却失败的例子](../../../kubernetes/security/identity/06-工作负载身份联邦与临时凭证.md)解释了为什么不能只观察启动日志。

如果数据库凭据由 KMS 管理，先确认当前安装的提供者版本、获取身份、来源对象、轮换能力和具体启用方式。应用直接读挂载文件时，中间可能根本没有原生 Secret；若额外同步成 Secret，则多了一份敏感数据及其访问控制。核心问题是**谁向外部系统取值、谁把新版本送到容器、谁验证新连接**。迁到自建环境时可以替换提供者，不能省略最后一步。

### 4.3 下载了 kubeconfig，为什么仍然没有访问权限

把一次访问拆成三个问题，分别找证据。假设发布程序需要读取 shop 下的 atlas-chat，并由运行中的 Pod 读取模型文件。

| 问题 | 决策位置 | 反例 |
| --- | --- | --- |
| 能否向平台申请这个集群的配置 | ACK 管理接口检查云身份和相应 RAM 权限 | 能列出集群，不一定能取该集群访问配置 |
| 取得配置后，能否读 Deployment | API 入口验证凭据，集群授权器检查主体、组、范围和动作 | 下载成功，仍然可能在目标命名空间收到 Forbidden |
| Pod 能否读对象存储 | 工作负载取得的云身份和资源侧策略 | 发布者能读 Deployment 不等于 Pod 能读 OSS |

[凭据管理入口](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/kubeconfig-operation-guide/)和[授权问题分类](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/faq-about-authorization-management)分别对应不同的故障。先看失败的是获取配置的管理接口，还是配置中 `server` 指向的 Kubernetes API；前者没成功时，在集群里改 Role 没有帮助。两边都能进入后，用同一执行环境的[主体和权限自查](../../../kubernetes/commands/06-kubectl权限指标等待与原始API.md)对照实际操作。

### 4.4 四十分钟的任务能用半小时的临时配置吗

先看采用哪一种入口。下表是对应手册所列的证书型配置规则，不是上游 Kubernetes 的统一默认值，也不能用来推算 exec 登录会话的时长。

| 入口 | 手册列出的条件 | 取证时看什么 |
| --- | --- | --- |
| [控制台连接信息](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/obtain-the-kubeconfig-file-of-a-cluster-and-use-kubectl-to-connect-to-the-cluster) | 临时配置可选 30 分钟至 3 天；长期配置默认 3 年，可在到期前 180 天内获取更新后的配置 | 本次拿到的证书实际到期时间和分发位置 |
| [DescribeClusterUserKubeconfig](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/developer-reference/api-cs-2015-12-15-describeclusteruserkubeconfig) | `TemporaryDurationMinutes` 接口参数范围 15–4320 分钟；不指定时由系统确定较长有效期 | 响应的 `expiration` 是 RFC 3339 格式的 UTC 时间；不要把含配置正文的响应写入日志 |

示例：09:00 UTC 领到的配置在 09:30 UTC 到期，排队 12 分钟、发布 20 分钟、等待验证 8 分钟。09:12 启动时只剩 18 分钟，09:32 的下一次新连接已经晚了。已建立的连接可能暂时维持，不能拿持续输出的日志证明重连会成功。

比较的应是**实际剩余时长**和剩余阶段预计用时、重试及时间偏差余量。可以推迟到需要访问集群时才取凭据，或在明确的阶段边界重新申请、加载并验证。换了文件不代表已经运行的客户端自动切换。若更新后沿用相同主体，`whoami` 无变化也不能证明已完成轮换。

### 4.5 刷新、吊销和清除分别改变什么

以证书型凭据为例。有两台运行器共用了一份旧配置，第一台完成更新，第二台还能读。这是不是吊销失败？先核对管理员执行的究竟是哪项操作。

| 操作 | 预期结果 | 仍要检查 |
| --- | --- | --- |
| 重新获取轮换后的长期配置 | 新证书可用，正常轮换时旧证书在过期前仍可能有效 | 两台运行器和其他副本是否都重新加载 |
| [吊销指定凭据](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/revoke-a-kubeconfig-credential) | 在支持的集群和相应操作场景中，旧凭据失效，系统可分配新配置 | 身份是否仍可重新申请，已有授权是否还在 |
| [清除 KubeConfig](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/clear-kubeconfig/) | 按平台清除语义处理该身份的集群配置及相关 RBAC 绑定 | 检查是否显示残留 RBAC，另查手工绑定、组授权和其他身份 |
| 仅移除某条 RoleBinding | 去掉该绑定贡献的授权 | 不改变证书期限；其他授权可继续生效 |

若是人员离开，不能把删除 RAM 用户当作已分发证书立即失效的证明。先按适用的凭据类型与平台流程处理旧访问、重新获取权限及授权残留，再完成身份清理。避免为了验证而在共享终端重放旧凭据，可核对管理记录、受控验证结果及后续访问审计。自建集群的[客户端证书生命周期](../../../kubernetes/security/cluster/09-Kubeconfig用户认证授权.md)不天然具备 ACK 控制台的吊销语义。

### 4.6 从 RAM 身份进入集群，和 Pod 访问云服务方向相反

以下是已启用 [ack-ram-authenticator 的托管集群](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-ack-ram-authenticator-to-help-the-api-server-in-ack-managed-clusters-complete-webhook-authentication)的一条可选路径，不能假设所有下载的配置都使用它。按组件支持的集群版本、安装状态和映射配置核对。

1. `kubectl` 按 kubeconfig 的 `exec` 配置在客户端运行 `ack-ram-tool`，利用当前云身份生成签名的 STS 请求 URL。它是认证材料，不输出到日志。
2. API Server 把相应的令牌认证交给 Webhook。认证组件经 GetCallerIdentity 确认云身份，再依据 `RAMIdentityMapping` 等有效映射生成集群用户和组。
3. API Server 按映射后的身份执行 Kubernetes 授权。身份可识别不代表能创建 Deployment。
4. 在支持的 SSO 配置中，使用会话信息区分扮演相同角色的操作者。核对[组件版本说明](https://help.aliyun.com/zh/ack/product-overview/ack-ram-authenticator)和已有的审计字段，不把相同角色名当成同一个人，也不要假设所有版本都有相同的 extra 字段。

例如开发机使用预期角色，CI 注入了另一个云身份。工具可能优先使用环境中的凭据，所以**配置文件相同也可能映射成不同主体**。只核对来源类别、预期角色、服务端识别的身份和组，不打印环境变量值。若连插件都没有启动，先回到[exec 的运行条件](../../../kubernetes/security/cluster/10-kubeconfig和token认证.md)。若组件刚发生安装或卸载，还要根据版本记录区分 API 长连接中断与认证拒绝。

对照方向：上面是云身份访问 Kubernetes；RRSA 则用工作负载身份换取访问云服务的凭据。一个方向成功，并不能证明另一个方向的信任关系正常。

### 4.7 业务账号有创建权限，谁还会检查 Pod

在 ACK 排查发布失败，先看**失败请求的目标**。RAM 能否查看平台规则、Kubernetes 用户能否创建工作负载、Pod 内容是否满足策略，是三个独立判断。只有看到实际拒绝消息，才能区分原生 PSA、ValidatingAdmissionPolicy、Gatekeeper 或其他机制。

以 ACK 的[安全策略管理功能](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/configure-and-enforce-ack-pod-security-policies/)为例。按手册列出的形态核对，不要把“ACK 托管集群”和“安全策略组件托管部署”看成同义词。下表是产品适用条件，不是建议使用已停止维护的集群版本。

| 对照项 | 托管版组件 | 非托管版组件 |
| --- | --- | --- |
| 手册标注的适用环境 | 1.30 及以上的 Auto Mode 集群 | 1.16 及以上的 ACK 托管集群、专有集群 |
| 执行位置 | 控制面托管 | 集群数据面，通常在 kube-system |
| 组件线索 | managed-gatekeeper、managed-policy-template-controller | gatekeeper、policy-template-controller 和日志采集组件 |
| 缺日志时先查 | 控制面日志采集及目标日志库 | 集群内采集组件、投递状态及目标日志库 |

按该功能的说明，两种形态不能同时启用，适用于 Linux 节点，平台规则库也不等于开放任意自定义规则的入口。先核对实际集群类型、组件版本和功能开通条件；不能因为看不到工作节点上的 Gatekeeper Pod 就判断没有策略。

### 4.8 规则库有这一项，为什么我的 Pod 仍能创建

以“要求容器根文件系统只读”为例，沿四个环节找证据：

1. **可选规则**：[DescribePolicies](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/developer-reference/api-cs-2015-12-15-describepolicies) 回答可以选择什么。[规则库](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/predefined-security-policies-of-ack)中的 `ACKPSPReadOnlyRootFilesystem` 才是这里关心的规则；名字含 PSP 不代表集群正在使用已经移除的原生 PodSecurityPolicy。
2. **实例配置**：[DescribePolicyInstances](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/developer-reference/api-cs-2015-12-15-describepolicyinstances) 核对目标集群里的实例名称、作用范围、动作和参数。命名空间不匹配，或者只是 warn，不能期望它拒绝 Pod。
3. **实际执行**：[policy-template-controller](https://help.aliyun.com/zh/ack/product-overview/policy-template-controller) 管理基于规则模板部署的实例和治理状态；[Gatekeeper](https://help.aliyun.com/zh/ack/product-overview/gatekeeper) 执行相应策略检查。先看部署状态与适用对象，再查是否产生对应的校验结果。实例存在不证明它已处理这一次 API 请求。
4. **请求结果**：对照控制器事件和准入返回。可查看策略的 RAM 权限，不授予创建 Pod 的 Kubernetes 权限；能创建 Pod 的用户也未必能查平台策略接口。

下面是从两条示意实例记录中挑选的字段，不是提交给 API 的配置。两条记录都针对上述只读根规则。

```text
instance_name     policy_scope   policy_action
readonly-demo     demo           warn
readonly-prod     prod           deny
```

如果其他条件相同，demo 里的违规 Pod 在这条规则下只是告警；prod 里的则被拦截。把 `demo` 命名空间的 PSA 改成 Restricted，并不能让原生标准自动要求只读根文件系统。反过来，平台规则允许的配置也要满足其他适用的验证器。

### 4.9 有十条告警，等于阻止了十次发布吗

用[策略治理详情](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/developer-reference/api-cs-2015-12-15-describepolicygovernanceincluster)区分启用数量、日志查询进度和实际实施动作。假设目标集群返回以下裁剪片段，只保留推演所需字段：

```json
{
  "admit_log": {
    "progress": "Incomplete",
    "logs": [
      {"constraint_name": "readonly-demo", "constraint_action": "warn", "resource_kind": "Pod", "request_uid": "example-a"},
      {"constraint_name": "readonly-prod", "constraint_action": "deny", "resource_kind": "Pod", "request_uid": "example-b"}
    ]
  }
}
```

能确认的是已收到一条告警、一条拦截，两条都针对 Pod。不能断言某个 Deployment 更新请求被拒，也不能根据这两条计算整段时间的失败率。`Incomplete` 表明该次查询结果不完整；还要检查查询时窗、目标日志库、采集状态和后续完整查询。

按集群、时间、对象类型、请求主体和实例名对照事件。策略记录的 `request_uid`、API 审计里的 `auditID` 和持久化资源的 `metadata.uid` 用处不同，不应假设三者相等。一次控制器重试可能产生新请求，两个策略也可能描述同一业务发布。没有完整采集证据时，空列表不足以证明没发生拒绝。

### 4.10 给模型容器加了只读根，为什么开始反复重启

按 [ACK Pod 安全建议](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/pod-security)和[AI 应用加固说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/security-best-practices-for-containerized-ai-applications)检查一份场景：平台要求容器根文件系统只读，推理进程却要在启动时写编译缓存。修完模板后，Pod 已成功创建并绑定节点，日志变成 `Read-only file system: /opt/app/cache`。此时故障已经越过准入阶段。

核对实际进程写入位置，把临时缓存引到可丢弃的挂载路径，给真正必须持久化的数据单独规划卷与访问模式。不要把整个模型目录改成可写，也不要让普通业务容器继承节点代理的宿主权限。若改完变成 `Permission denied`，对照[有效 UID、附加组和目录权限](../../../kubernetes/security/cluster/15-安全上下文与容器进程权限.md)。迁移时保留读写边界与行为验证，见[从平台规则到可移植的校验](./02-从ACK手册到自建集群.md)。

### 4.11 镜像来自允许仓库，还要核对哪些证据

[ACK 的安全能力划分](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/security-system-overview)把交付、部署和运行时控制分开。以同一份推理镜像为例，假设推送者有权限向项目写入一个候选版本，但候选版尚未经过正式发布流程。

| 位置 | 此时能判断什么 | 举例说明仍留下的问题 |
| --- | --- | --- |
| ACR（容器镜像服务）与交付任务 | 摘要、当前风险报告、是否满足已配置的交付条件 | 安全扫描没发现问题，也不能替代对签发者的要求 |
| ACK 策略管理 | 例如 [ACKAllowedRepos](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/predefined-security-policies-of-ack) 用 `repos` 限制匹配范围内允许的镜像来源 | 候选版和正式版可能位于同一个允许的仓库 |
| 验签组件 | 是否认可对指定制品作出签名的证明者 | 已签名的旧构建可能刚被发现有风险 |
| 节点与进程 | 能否拉取内容、运行后是否出现异常 | 准入已通过的应用仍会读取外部卷、配置或模型 |

### 4.12 ACR 扫描已经阻断交付，为什么集群里还有旧版本

按[ACK 软件供应链安全](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/supply-chain-security)中的交付链场景，先画出一次推送的时间线：候选制品入库 → 扫描任务 → 已配置的风险阻断 → 后续分发或部署。假设版本 J 的任务在第三步停止，而生产继续运行 I。此时要查交付记录里有没有向目标集群提交新请求；没有提交，就不应该期待找到拒绝 J 的 Kubernetes 事件。

再考虑另一条路径：维护人员通过独立的发布系统提交同一镜像。原交付链里的一次阻断不会自动给所有入口安装准入规则。如果目标是“无论走哪个入口都检查”，需核对目标集群是否有相应的校验、能查哪些报告、缺报告时如何响应。已有副本的风险治理还需要按运行摘要重新清点，不要把阻断新请求视为存量修复。

### 4.13 自动加签和自动验签，两个命名空间有什么不同

[ACK 的自动验签示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-kritis-validation-hook-to-automatically-verify-the-signatures-of-container-images)使用 ACR、KMS、云安全中心与 kritis-validation-hook。以下按该路径说明职责，使用前核对实例类型、地域、集群支持范围和组件版本，不能假设创建集群就有这条链路。

1. KMS 提供签名用的密钥，云安全中心配置相应的证明者，作为验签时认可的来源。
2. 在 **ACR 命名空间**配置自动加签。这里的命名空间是仓库侧的组织范围，例如 ai。核对某次推送最终产生的摘要和加签状态，历史制品不能只看当前开关。
3. 对**目标集群的 Kubernetes 命名空间**配置并启用验签策略，例如 prod，选择允许的证明者。已创建但未启用的策略不生效。
4. 当匹配的资源请求到达时，组件按策略验证。该示例要求未启用镜像版本不可变时使用 Digest 格式的镜像地址，以免标签改指另一份内容。

因此仓库侧的 ai 可以向 Kubernetes 的 prod 和 test 同时供货，两个环境却可能给出不同决策。反过来，prod 可以运行来自多个仓库的容器；还要逐个看下载模型的初始化容器和自动注入的边车。若整个候选仓库对所有写入自动加签，签名只说明经过该签名路径，必须另外限制谁能向它写入、谁能晋级。

### 4.14 组件报无权读取元数据，应该改谁的权限

[组件介绍](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/introduction-to-kritis-validation-hook)列出的传统集群角色授权示例中，托管版关注 Worker 角色，专有版还要检查 Master 角色；所列操作包括 `cr:ListInstance` 和 `cr:ListMetadataOccurrences`。如果组件用服务账号经 RRSA 取得云身份，应改查实际使用的角色绑定和信任条件，不能把旧式角色示例直接套到新安装上。

例如仓库日志显示推理节点成功拉取过镜像，验证组件调用读取签名元数据的接口却被拒绝。先按时间和请求标识核对调用者、目标实例、动作与授权范围。这个请求既不是开发者的 kubectl 请求，也不是节点下载镜像层的请求。给业务 Pod 添加可推送镜像的账号，既没有对准调用者，还扩大了权限。

### 4.15 同一次发布，为什么一个集群拒绝模板，另一个到创建 Pod 才失败

先核对实际安装的组件版本与生效的 Webhook 匹配规则。[kritis-validation-hook 变更记录](https://help.aliyun.com/zh/ack/product-overview/kritis-validation-hook)中，v0.10.0.0 系列记录了对临时容器以及 Deployment、DaemonSet、ReplicaSet 创建和更新的检查；v0.11.0.0 系列记录了对 StatefulSet、Job、CronJob、ReplicationController 的扩展和 RRSA 配置支持。这些是理解历史差异的例子，不是推荐安装版本。

对有查看权限的集群，可以先列出验证入口，再读取选中对象的范围。以下是查询，不修改配置。

```bash
kubectl get validatingwebhookconfigurations
kubectl get validatingwebhookconfiguration "$HOOK" -o json |
  jq '.webhooks[] | {name, rules, namespaceSelector, objectSelector,
                      matchConditions, failurePolicy, timeoutSeconds}'
```

看 `operations`、资源与子资源、选择器，再和请求中真实的对象与动作相对照。命中 Webhook 也不代表命中内部策略。若提交 Deployment 时已拒绝，记录请求响应；若模板已保存而后续 Pod 创建失败，转查对应的 ReplicaSet 事件和控制器身份。对比[原生 CEL 与额外验证组件](../../../kubernetes/security/cluster/16-镜像签名验证与供应链准入.md)，不要只凭一个 namespace 下的成功案例推断全局覆盖。

### 4.16 勾选了 Secret 落盘加密，为什么还要给应用配身份

[ACK 数据保护说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/data-encryption-and-secret-management)里的加密、授权和敏感数据分发对应不同的读写路径。沿同一个订单库密码看三个问题：

| 目标 | 从哪到哪 | 核对谁的权限 |
|---|---|---|
| 保护存储中的 Kubernetes Secret | API Server 经加密提供者保护数据后写入 etcd | 控制面使用的服务角色与密钥权限 |
| 从外部凭据管家取到数据库密码 | 应用、同步控制器或节点 Provider 访问外部服务 | 真正调用取值接口的主体对指定对象的权限 |
| 用密码查询订单 | 应用连接池经网络或代理登录数据库 | 数据库登录、库表权限与会话状态 |

启用第一项，不会自动得到第二项的权限。反过来，有权通过 Kubernetes API 读取 Secret 的身份，仍可拿到可用内容；不能把落盘加密当成对 API 读者的脱敏。原生 Secret 不是唯一交付路径，直接挂载时可能没有这份 API 对象。

### 4.17 升级集群和轮换外层密钥后，怎么确认存量数据

按 [ACK Pro 落盘加密手册](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/use-kms-to-encrypt-kubernetes-secrets-2/)，控制面插件需要访问 KMS，密钥与集群地域须匹配。该手册说明从 Kubernetes 1.31 开始优先使用 KMS v2，并保留存量接口升级说明；**不能仅凭当前集群版本倒推历史集群已完成转换**。

1. **确认控制面依赖。** 对照加密开关、密钥引用、服务角色、网络出口和操作审计。业务 Pod 能访问 KMS 不能证明控制面通；应用的 RAM 角色也不是修复控制面插件的地方。
2. **区分三次变更。** 插件接口从 v1 迁到 v2、保护 Secret 的外层密钥轮转、业务数据库改密码各自有时间线。外层密钥轮转后存量对象可能仍使用旧版本，核对提供方支持的重写方式、失败数和验证范围。一次新建成功不能代表全量存量。
3. **保留恢复能力。** 不要通过禁用或删除当前密钥来做可用性测试。旧数据和旧备份仍可能依赖历史材料。不要把手册里的全量重写命令当作只读巡检；它会访问大量敏感对象并产生写流量，需评估权限、限流、并发修改和审计暴露。

自建环境对应[KMS v2 的读写兼容和存量重写](../../../../storage/kubernetes/volumes/02-配置与密文管理.md)。托管环境没有 etcd 管理权限时，应说明哪些结论来自配置和审计、哪些仍需平台确认，不要将能读取 Secret 写成已验证底层密文。

### 4.18 边缘节点离线，为什么已有服务能跑，新副本却起不来

[ACK Edge Pro 的落盘加密](https://help.aliyun.com/zh/ack/ack-edge/security-and-compliance/use-kms-to-encrypt-kubernetes-secrets-1)同样保护集群保存的 Secret，不承诺边缘节点离线时能取得任意新凭据。把现象拆成三条独立证据：

- 云端授权客户端能否读写受保护的测试对象？这首先检查控制面到存储与密钥服务的路径。
- 边缘旧进程是在复用连接、读取已有文件，还是刚完成一次远端取值？按实际时间区分，不能由业务请求成功推断外部路径畅通。
- 替换后的 Pod 使用原生投射卷还是 CSI？前者查节点需要的对象是否可获得、缓存策略和新鲜度；后者查本节点的插件、身份以及到提供者端点的连通性。镜像拉取失败则另查仓库凭据，不要混入数据库取值问题。

迁移验收要分别记录“已有进程继续运行”“新进程首次取值”和“恢复连接后收敛到新版本”。离线保留旧副本的最大时长要由应用和权限策略明确，不能从落盘加密开关推算。

## 5. 云盘、NAS、OSS 与 CSI

云盘、共享文件存储与对象存储具有不同的数据语义。PVC/PV/CSI 管理卷与挂载生命周期，不会把 OSS 挂载自动变成具备数据库所需语义的块设备。

记录 StorageClass、可用区拓扑、访问模式、回收策略、扩容、快照和实际后端。Pod 删除、PVC 删除、云盘释放和业务数据清理不是同一动作。重要状态要有应用级恢复与独立备份，不能只相信调度器会把 Pod 再拉起来。

### 5.1 同一个 /models，迁到另一种后端能否直接替换

先把应用发出的操作列出来。卷挂载和打开一个文件成功，只证明这两步成立，不证明锁、覆盖写入、并发可见性或故障恢复符合预期。

| 访问模式 | 典型实现路径 | 更换后端要重新确认 |
|---|---|---|
| 单实例数据库写日志 | 云盘经 CSI 附加并挂载文件系统，或暴露块设备 | 旧写入者是否已被隔离，目标可用区能否接管，刷盘与故障恢复是否满足数据库要求 |
| 多台机器共享训练目录 | NAS 或其他共享文件系统，多个节点通过网络访问 | 服务端身份映射、文件锁、元数据压力、小文件吞吐和客户端缓存 |
| 分发不可变模型分片 | 对象 SDK 或 OSS 挂载客户端把文件操作映射到对象请求 | 目录如何列举、覆盖与重命名是否原子、预读缓存、更新可见性和请求失败重试 |

**问题：** 发布器写入临时目录，完成后改名为 current，十个推理副本立即打开该目录。为什么换后端后有人读到混合版本？

**答案：** 先核实客户端是否把目录改名拆成多次对象操作，以及各副本缓存了什么。不能由“单个对象可读”推导整个目录具有事务。可以改为按版本前缀发布不可变分片，最后发布带摘要的清单；消费者固定一次读取的清单，完整校验后再切换。多个发布者仍需条件更新或单写者约束，旧版本在读者退出前不能被回收。

### 5.2 老节点能挂，新节点全失败，先查哪里

[ACK 的 CSI 组件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/install-and-upgrade-the-csi-plug-in)把控制侧能力组织在 `csi-provisioner` 中，节点侧通常由 `csi-plugin` 以 DaemonSet 部署。不能用控制组件的一个版本号代表所有节点。下面按常见组件名查询，实际名称以集群为准。

```bash
kubectl -n kube-system get deployment csi-provisioner -o wide
kubectl -n kube-system get daemonset csi-plugin -o wide
kubectl -n kube-system get pods -o wide --field-selector spec.nodeName=worker-b
kubectl -n kube-system get pod csi-plugin-example -o custom-columns='SPEC:.spec.containers[*].image,RUNNING:.status.containerStatuses[*].imageID'
kubectl get csinode worker-b -o jsonpath='{.spec.drivers[*].name}'
```

把示例节点和插件 Pod 名换成真实值。控制器可用、旧节点正常，不代表新节点已经拉到镜像并向 kubelet 注册。若新节点没有插件 Pod，查选择器、污点容忍和调度事件；若有 Pod 但没有注册，查启动日志、节点信息获取和注册套接字；若已注册，按 [CSI 三段交付](../../../../storage/kubernetes/interfaces/04-容器存储接口-CSI.md)对照附加和节点挂载。升级期间还要比较实际运行镜像与期望模板，不能只看组件面板。

### 5.3 控制台的云盘已变大，应用还报空间不足

以原来 100Gi、目标 200Gi 的文件系统卷为例：

| 观测 | 下一步 |
|---|---|
| PVC 请求已变，云盘还是 100Gi | 查 StorageClass 是否允许、卷类型是否支持、控制器事件和后端任务 |
| 云盘 200Gi，PV 或 PVC 状态没跟上 | 看扩容是否从 PVC 发起、是否绕过控制链、驱动是否报告成功；不要重复扩盘或直接改 PV 数字 |
| PVC 等待文件系统扩展 | 查真实读写挂载、节点插件、文件系统与在线扩容能力 |
| 应用挂载点已变大仍写不进 | 核对写入的实际路径是否落在容器根盘，另查 inode、用户配额和只读挂载 |

[在线与离线扩容](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/expand-a-disk-volume/)的区别落在业务是否能保持挂载和读写。若[事件提示等待 Pod 完成扩容](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/faq-about-disk-volumes)，先确认节点端是否需要一个使用该卷的 Pod、是否支持在线完成，再安排受控切换。不要把删除 PVC 当刷新操作。[失败请求与已扩后端的区别](../../../../storage/kubernetes/volumes/07-持久化卷.md)同样适用于其他 CSI 存储。

### 5.4 同样是迁可用区，云盘与 NAS 为什么做法不同

假设训练任务在 A 区有一块保存检查点的盘，还有一个保存训练集的共享目录。计划让 B 区接替，修改节点选择器后，两个卷能一起跟过去吗？

**先看云盘。** 对这里的单区盘，原盘不能直接漂移到 B。按 [ACK 有状态应用跨区迁移](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/migrate-stateful-applications-that-use-disk-volumes-across-zones) 的思路，先验证目标节点、配额、拓扑和组件支持，再协调业务停写并隔离原写者，制作时间点快照，在目标区用它建新盘，更新绑定和调度关系，验证检查点后才开放写入。自动化由 storage-operator 等组件承担，仍可能有业务中断。自建时若存储端不支持跨区快照，要另选数据复制或备份恢复方式。

手工沿 [ACK 云盘快照](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-volume-snapshots-created-from-disks) 排查时，注意 `csdr-disk-snapshot` 由备份中心管理，不要拿它做手工快照类。沿[快照内容与新卷](../../../../storage/kubernetes/volumes/11-卷快照与一致性恢复.md)核对源盘、快照句柄、目标新盘和应用版本。目标开始写入以后，原盘已不包含这些新写入，简单切回会丢数据。

**再看 NAS。** 如果 B 能访问同一文件系统，可以重新建立访问路径，不一定需要搬字节。按 [NAS 静态卷](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/mount-statically-provisioned-nas-volumes/)的参数，比较两端 PV 指向的挂载点和子目录，并确认目标网络、访问规则、协议版本及用户映射。下面只看与路径相关的字段：

```bash
kubectl get pv pv-nas -o custom-columns='DRIVER:.spec.csi.driver,SERVER:.spec.csi.volumeAttributes.server,PATH:.spec.csi.volumeAttributes.path'
```

**反例：** 两边容器都显示 `/datasets`，源 PV 指向 `/team-a/train`，目标却指向 `/team-a`。挂载全部成功，读到的仍不是同一层目录。应从同一份只读样本的相对路径、大小和摘要核验，而不是只比较挂载点名称。若换成了另一套文件系统，还要单独安排全量复制、最后增量和停写校验；新建 PV 不会复制数据。

## 6. HPA、节点扩容和入口衔接

HPA 增加副本，节点扩容增加可调度资源，但地址、配额、库存、镜像拉取和应用预热都可能让容量迟迟不到位。CPU Request 和 Limit 的影响仍遵循 Kubernetes 资源模型，见 [HPA](../../../kubernetes/controllers/09-HPA.md)与 [VPA](../../../kubernetes/controllers/11-VPA推荐更新模式与HPA协作.md)。

Service/Ingress 对应的云入口应由受控配置与控制器协调。手动修改云端后端组可能被重新协调，排查要同时看控制器事件、云资源和 EndpointSlice，而不只看任意一层。

### 6.1 面板上有 QPS，为什么 HPA 显示 unknown

以 [ACK 的 Prometheus 伸缩示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/horizontal-pod-scaling-based-on-prometheus-service-metrics-1)为例。Prometheus 存时间序列，`ack-alibaba-cloud-metrics-adapter` 按规则将它们映射到 Kubernetes 指标 API；[HPA](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/horizontal-pod-autoscaling)查询的是这些 API，而不是 Grafana 面板。下面假定集群公布了 v1beta1 且配置了示例指标名，实际先做发现：

```bash
kubectl get apiservice | grep metrics.k8s.io
kubectl -n shop get hpa orders -o json |
  jq '{target:.spec.scaleTargetRef,spec:.spec.metrics,values:.status.currentMetrics,conditions:.status.conditions}'
kubectl get --raw='/apis/custom.metrics.k8s.io/v1beta1' | jq '.resources[].name'
kubectl get --raw='/apis/external.metrics.k8s.io/v1beta1' | jq '.resources[].name'
```

假设源计数器是 `http_requests_total`，同一应用在两个命名空间都有副本。面板用下面的 PromQL 计算每个 Pod 最近两分钟的平均请求率，前提是采集时有正确的命名空间和 Pod 标签：

```promql
sum by (namespace, pod) (
  rate(http_requests_total{namespace="shop",job="orders"}[2m])
)
```

| HPA 想要什么 | 聚合接口中应看到什么 | 最容易遗漏的条件 |
|---|---|---|
| `Pods`，每个 Pod 的请求率 | `custom.metrics.k8s.io` 返回与工作负载选择器对应的对象和值 | 提前按全局求和导致 pod 标签丢失 |
| `External`，整条队列的积压量 | `external.metrics.k8s.io` 返回匹配该队列的序列 | 选择器没有限定目标，混入另一个环境 |
| `Resource`，CPU 使用率 | `metrics.k8s.io` 有样本，容器有 CPU Request | 面板有 QPS 不能证明 CPU 采集正常 |

例如 Adapter 将请求率发布为 `orders_rps` 时，再按对象查实际值。星号可能返回整个命名空间中匹配的 Pod，只比较属于目标工作负载的部分。

```bash
kubectl get --raw='/apis/custom.metrics.k8s.io/v1beta1/namespaces/shop/pods/*/orders_rps' |
  jq '.items[] | {pod:.describedObject.name,value,timestamp,windowSeconds}'
```

发现列表中没有名称先查适配器的规则与发现周期；有名称却无数据再查对象映射、标签、窗口与访问身份。不要为 CPU 和队列分别建两套 HPA 竞争同一个 scale；同一 HPA 多指标决策时还需判断[缺样本和查询失败](../../../kubernetes/controllers/09-HPA.md)。

### 6.2 原地调整已开启，还会重建 Pod 吗

[ACK VPA 说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/vertical-pod-autoscaling)将 `InPlaceOrRecreate` 支持标注到 ACK VPA 1.6.0 及以上，不能只按 Kubernetes 版本判断。模式名称的后半段意味着原地调整不可行时仍可能驱逐重建。检查实际插件版本、CRD 接受的值、更新器状态和 Pod UID；同 UID 也要比较容器 ID 与重启次数。

假设三份模型副本各预热四分钟，且只允许一份暂时不可用。第一份回退重建期间，即使推荐器已经为三份都算出了新值，也不能把三份都当成新规格计入容量。参见[VPA 与中断预算推演](../../../kubernetes/controllers/11-VPA推荐更新模式与HPA协作.md)。

#### 6.2.1 推荐相同，怎么还原两个副本各自发生了什么

回到 §2.3.1。假设 ACK 集群与插件版本支持这一模式，VPA 指向 `Deployment/worker`，只管理 `app` 的 CPU 请求（`RequestsOnly`），更新器已对两个存量 Pod 发起原地调整。下面是同一轮调整中途的示意快照，ID 均为缩写。没有发布新模板。

| 对照项 | worker-old 上的副本 | worker-new 上的副本 |
|---|---|---|
| VPA target / 模板请求 | 2 / 500m | 2 / 500m |
| Pod UID、容器 ID 对比调整前 | U1、C1 均未变 | U2、C2 均未变 |
| Pod 当前请求 / 节点已分配 / 运行容器请求 | 2 / 500m / 500m | 2 / 2 / 2 |
| 调整条件 | `PodResizePending: Deferred` | 没有未完成的调整，代际已追上 |
| 容器的 `cpu.max`，假设周期 100ms | `300000 100000` | `300000 100000` |

**最后一行完全一样，为什么右边算调整成功？** 这次只改请求，没有改 3 核上限。右边改变的是分配预算和竞争时的 CPU 权重。用同一容器 cgroup 的 `cpu.weight` 前后值辅助验证，不要把权重当成核数。若业务没有竞争、流量也没变，用量和延迟都可能没变。对比[请求与上限一起改的例子](../../../kubernetes/pods-workloads/12-原地调整资源与生效验证.md)，那时才预期看到带宽上限变化。

在有只读权限的管理终端，对照实际命名空间、VPA 名称和标签查询。建议在变更前、中、后各取一份，记录时间；多次请求不是原子快照。

```bash
kubectl -n demo get vpa worker -o json | jq '{
  target:.spec.targetRef, mode:.spec.updatePolicy.updateMode,
  policy:.spec.resourcePolicy, advice:.status.recommendation.containerRecommendations}'
kubectl -n demo get deploy worker -o json | jq '
  .spec.template.spec.containers[] | select(.name=="app") | .resources'
kubectl -n demo get pods -l app=worker -o json | jq '.items[] | {
  name:.metadata.name, uid:.metadata.uid, owner:.metadata.ownerReferences,
  node:.spec.nodeName, generation:.metadata.generation, seen:.status.observedGeneration,
  desired:[.spec.containers[] | select(.name=="app") | .resources],
  actual:[.status.containerStatuses[]? | select(.name=="app") |
    {containerID,restartCount,allocatedResources,resources}],
  resize:[.status.conditions[]? | select(.type|startswith("PodResize"))]}'
```

若随后 U1 消失、U3 在别处以 2 CPU 启动，先查旧 UID 的事件、驱逐请求、更新器日志和 ReplicaSet。可能是 VPA 回退后新 Pod 在准入时获得推荐，也可能是节点维护导致重建，恰好在准入时注入了同一推荐。仅凭 `Deferred` 不能预言更新时间或认定已经驱逐；若只是 C1 换了，则先查容器退出原因和 `resizePolicy`。

#### 6.2.2 换成自建集群，哪些结论仍然成立

请求差额、模板与实例的区别、UID 和容器 ID、节点确认与运行时配置的证据链都可以沿用。需要重新核对的是**发行版本、组件和策略**：

- ACK VPA 1.6.0 起要求 ACK 1.33 及以上，不再提供 `autoscaling.k8s.io/v1beta2`，应使用 `autoscaling.k8s.io/v1`；在这组版本里 `Auto` 等同 `Recreate`。集群达到最低版本不等于所有节点和容器都支持原地调整。
- 自建时分别查 VPA 的 CRD、推荐器、准入 Webhook、更新器的实际版本和启动选项，再核对各节点的 kubelet、运行时及 CPU 策略。若想知道更新器为何没有动作，还要看副本门槛、中断预算和事件。不能照搬 ACK 的节点池滚动规则、插件版本号或调度扩展前提。

### 6.3 ALB 规则改了，为什么域名仍访问旧版本

先区分本次变更是被拒绝、已保存但未同步，还是已同步却没有流量切入。

- **写入时报错**：例如 `listen-ports` 注解内的 JSON 格式不对，匹配的 [ALB 验证 Webhook](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/alb-ingress-controller-webhook-verification-scheme) 可能直接拒绝请求，原有路由继续存在。若是 Webhook 超时，则看该规则的 `failurePolicy`，不能当作明确的配置拒绝。
- **对象已更新**：从 IngressClass 找负责的实现及 AlbConfig；若是 Gateway API，检查 GatewayClass、监听器和 HTTPRoute 的状态。API 接收对象不等于控制器已支持所有字段。
- **监听器已更新**：核对 DNS、TLS 证书、Host、路径及后端组。对新旧地址分别发送带正确域名的请求，方法见[迁移到 Gateway API](../../../../networking/kubernetes/service-routing/07-迁移到Gateway-API.md)。

按 [ACK 的 ALB Gateway 接入指南](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-the-gateway-api-to-expose-services-through-alb)，先核对集群类型、控制器版本、Gateway API 资源版本与可用区网络。该指南列出了 ALB Ingress Controller 2.17 及以上与 Gateway API 1.1.0 及以上等前提；不能从“已装 CRD”推出控制器能接管。

### 6.4 必须更换 GatewayClass 时，能否只改一行

按 [ALB Gateway 配置说明](https://help.aliyun.com/zh/ack/gateway-api-advanced-usage)，`alb` 与 `alb-extensible` 对应不同入口能力，不能在现有 Gateway 上直接改类完成切换。保留旧入口，创建新入口并确认新类受支持，再决定是否允许同一条路由挂到两个 parent。要分别检查两个 parent 的状态、证书、后端和请求结果，最后切流。若新入口仅支持基础规则，原来依赖的扩展认证或路由策略就需要另行实现。

迁移时按三个问题复核：哪个控制器认领对象，谁负责把配置下发到代理，如何验证请求走到了目标后端？两个类名只在对应实现中有意义。

### 6.5 同一个域名有三份证书，更新哪一份才会生效

以 `api.example.com` 为例，先沿 DNS、可能存在的 CDN 或 WAF 到达首个 HTTPS 监听。若 TLS 终止在 ALB，客户端看到的是监听器按 SNI 选出的证书，不是后端 Pod 文件系统里的那张。核对 [ALB Ingress 证书来源](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-an-alb-ingress-to-configure-certificates-for-an-https-listener/)：

| 入口配置 | 谁持有源材料 | 发布新版后核对什么 |
|---|---|---|
| 自动发现 | 证书服务中与域名匹配的证书 | 匹配范围、当前关联和触发控制器重新协调的条件；不能只看证书已经上传 |
| AlbConfig 指定 | 监听器明确引用的证书 ID | 新旧 ID 或部署任务、监听绑定与控制器期望是否一致 |
| Ingress 引用 Secret | 与 Ingress 同命名空间的 TLS Secret | 实际写入者、键名、叶证书与中间链、入口同步结果 |

按该手册的同域名“自动发现 + Secret”组合，Secret 优先。假设云证书中心已续到 L42，但 `app/api-tls` 仍为 L41，入口给出 L41 可能恰恰符合配置。若还有显式监听绑定，先核对该组合的选择规则，不要推广成“所有网关都挑最新证书”。

### 6.6 刚启用 HTTPS，控制器为何连其他规则都没发布

从同一入口的第一条协调失败开始看。按 [ALB Ingress 异常说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/troubleshooting-alb-ingress-exceptions)，下列报错发生在控制器准备监听配置时，还没到应用握手：

| 观察 | 第一步 | 不应据此得出的结论 |
|---|---|---|
| `none certificate found for host` | 确认是否使用自动发现、TLS 主机名是否匹配可用证书 | 后端 Pod 的证书过期 |
| `Secret "api-tls" not found` | 按 Ingress 所在命名空间核对引用、签发时刻与首次创建先后 | 有一份同名 Secret 就足够 |
| 指定证书时报无效参数 | 核对引用对象要求的证书标识、实际部署范围和监听器 | 更换业务镜像即可恢复 |

```bash
kubectl -n app get ingress api -o jsonpath='{.spec.ingressClassName}{"\n"}{range .spec.tls[*]}{.hosts}{" -> "}{.secretName}{"\n"}{end}'
kubectl -n app get events --field-selector involvedObject.name=api --sort-by=.metadata.creationTimestamp
kubectl get ingressclass
kubectl api-resources --api-group=alibabacloud.com
```

按实际 IngressClass 找到对应的 AlbConfig，再对照它的监听、状态和控制器事件。若多个域名共用同一个实例，一次配置同步被阻断可能影响其他变更；已发布的旧规则仍在转发，并不代表新配置已成功。

### 6.7 开了入口双向认证，后端还能直接认出原始客户端吗

[ALB 双向认证示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/deploy-https-mutual-authentication-through-alb-ingress)在 HTTPS 监听器上开启 `caEnabled`，用 `caCertificates` 引用用于验证客户端的 CA。它与 ALB 出示给浏览器的服务端证书不是一个配置。核对同一监听器上的其他域名和客户端，避免把监听级变化误认为只影响一条路径。

假设终止点就是 ALB：客户端和 ALB 完成 mTLS，ALB 再向库存服务建立新连接。后端此时的传输层对端是 ALB，不会自动收到第一段握手的客户端私钥或独立的身份证明。后端若要按最终调用方授权，必须另行确认身份传递机制、可信入口与直连隔离，不能直接信任外部任意请求头。对比[两端证书和信任方向](../../../../networking/security/tls-pki/03-architecture-automation/13-mTLS客户端证书服务身份与SPIFFE.md)。

### 6.8 从 HTTP 改为 HTTPS 回源，已经验证后端身份了吗

[ALB 配置字典](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/alb-ingress-configuration-dictionary/)中的 `alb.ingress.kubernetes.io/backend-protocol` 选择后端服务器组协议。它回答“说什么协议”，单凭这个字段不能证明实现已经按指定 CA 和名称验证后端，更不能证明启用了后端 mTLS。按实际产品版本核对验证能力和限制，不能把社区 Gateway 的字段反推为云入口的内部实现。

例如入口握手成功、访问却失败：先查服务器组实际协议和端口，再对照 Service 的 `targetPort`、后端进程是否监听 TLS、健康检查的协议与路径，最后查看该实现暴露的回源握手记录。健康检查走独立 HTTP 端口时，检查通过并不证明 HTTPS 业务端口正常。自建场景可用[BackendTLSPolicy 的示例](../../../../networking/security/tls-pki/03-architecture-automation/15-Kubernetes-Secret-Ingress-Gateway与证书轮换.md)逐项核对。

### 6.9 为什么修改 AlbConfig 后仍然只有 IPv4 入口

[AlbConfig 实例配置](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-albconfigs-to-configure-alb-instances/)将 `spec.config.addressIpVersion: DualStack` 用于创建双栈 ALB。手册明确这个参数在创建时解析，事后修改声明不会把既有实例自动转换成双栈。排查先核对实例实际地址类型、关联的交换机、对外域名记录和入口监听，再看提交的清单。不要以 YAML 中出现了新值作为生效证据。

若原实例不满足目标，先确认当前平台支持的变更路径；确需新入口时，分别检查新入口的域名、证书、监听器、后端健康与新旧连接，再规划切流。只把 AAAA 发布出去而未验证 IPv6 入口，会让一部分客户端先尝试一条不可用的路径。

### 6.10 ALB 已是双栈，为什么后端只有 IPv4

按 [ALB Ingress 高级配置](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/advanced-alb-ingress-configurations/)，能用 IPv6 连接到前端与服务器组挂载 IPv6 是两项能力。后者需要实际的双栈 Service、可用的两族后端，以及适用控制器版本下 Ingress 的 `alb.ingress.kubernetes.io/enable-ipv6: "true"` 等配置。不要只看对象的请求策略，应核对实际地址和后端注册结果。

```bash
kubectl -n shop get svc orders -o jsonpath='{.spec.ipFamilies}{" "}{.spec.clusterIPs}{"\n"}'
kubectl -n shop get endpointslices -l kubernetes.io/service-name=orders -o custom-columns='FAMILY:.addressType,ENDPOINTS:.endpoints[*].addresses'
kubectl -n shop get ingress orders -o jsonpath='{.metadata.annotations.alb\.ingress\.kubernetes\.io/enable-ipv6}{"\n"}'
```

假设前两条显示两族地址，第三条为空，而服务器组只有 IPv4。此时检查注解支持、默认行为和控制器事件比调整 Pod 的 DNS 优先级更直接。若服务器组两族都已挂载，继续按地址族核对真实探针、端口和健康结果。

### 6.11 NLB 的 DualStack 到底指哪一段

[NLB 注解说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-nlb-instances-by-using-annotations)中，下列后缀共用前缀 `service.beta.kubernetes.io/alibaba-cloud-loadbalancer-`。这是云控制器的设置，不是 Kubernetes `ipFamilyPolicy` 的别名。

| 注解后缀 | 管的是哪一段 | 例子与限制 |
|---|---|---|
| `ip-version` | NLB 入口地址族 | `DualStack` 要核对使用的交换机是否都开启 IPv6 |
| `ipv6-address-type` | IPv6 的公网或私网属性 | 手册默认 `intranet`；不能由 IPv4 公网可达推断 IPv6 也开放公网 |
| `backend-ip-version` | 后端注册的地址族 | 默认 `ipv4`，双栈后端要求 CCM v2.14.0 及以上，需核对实际支持 |

若 40 个就绪 Pod 各注册一个 IPv4 和一个 IPv6 地址，按双栈服务器组的计数方式会占用 80 个后端条目，并不代表多出了 40 份算力。在平台限额或健康异常时，按地址族、Pod UID 和实际端口核对，不能只比较 Pod 数量。

### 6.12 为什么访问同一个 CLB 地址，只有集群外的请求带前缀

假设公网客户端经 CLB 四层监听到达网关，监听为后端连接添加 PROXY 前缀，网关先读前缀再处理 TLS。某个 Pod 直接访问相同的外部 IP，却在握手前失败。

[ACK 的 LoadBalancer Service 注意事项](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/considerations-for-configuring-a-loadbalancer-type-service-1)指出，部分集群和网络插件组合会在节点上截获发往该 Service 外部 IP 的流量，直接送给端点。两种可能路径如下：

```text
集群外 → CLB 监听 → 带 PROXY 前缀的后端连接 → 网关
集群内 → 节点匹配 Service 外部 IP → 端点收到普通 TLS 字节
```

检查外部监听是否有该时段的连接记录、网关报错发生在读前缀还是 TLS 阶段，再对照 Service 地址和节点转发。没有 CLB 记录只是一条线索，要排除采样及记录范围。若依赖的是七层监听终止 TLS 或补 XFF，未经过监听同样可能改变结果。

内部业务调用应有明确的集群内服务名和协议。**只换成 ClusterIP 不能让普通 TLS 自动带上前缀**。需要内外两种协议时，分别设计匹配的受控监听和目标端口；验证外部入口能力则要选实际经过该监听的观测点。详见[不同负载均衡监听的来源机制](../load-balancing/01-SLB产品族ALB-NLB-CLB与请求路径.md)。

### 6.13 ALB 已经有 XFF，为什么应用仍取错来源

限定为 **ACK ALB Gateway API 实现**。[ALB Gateway 配置词典](https://help.aliyun.com/zh/ack/gateway-api-configuration-dictionary)中的 `AlbInstance` 位于引用它的 Gateway 所在命名空间，`spec.listeners` 按协议和端口匹配 Gateway 的监听。下面的字段属于匹配项的 `xForwardedForConfig`，不是标准 HTTPRoute 字段，也不能按同一路径直接填到 AlbConfig。

假设 ALB 的直接对端是受控边缘代理 `192.0.2.10`，它已清洗并写入 `X-Forwarded-For: 198.51.100.23`。单看 `xForwardedForProcessingMode` 如何处理该字段：

| 值 | 向后端传递的 XFF（示意） | 含义 |
|---|---|---|
| `append` | `198.51.100.23, 192.0.2.10` | 在已有值后追加本跳来访者 |
| `preserve` | `198.51.100.23` | 保持原值，不能据此断定已经核验 |
| `remove` | 无该字段 | 下游不能再靠这个字段找来源 |

该模式优先于 `xForwardedForEnabled`。按词典，新建监听默认追加，已有监听保留原配置。因而比较两个网关时，要看实际监听而不只看模板省略了哪些字段。

再问第二个问题：**ALB 自己如何从字段中认定客户端？** 这是 `xForwardedForClientSourceIpsEnabled` 及配套 `xForwardedForClientSourceIpsTrusted` 的职责。只登记受控代理范围；下游还有自己的信任表。ALB 的取值、写给后端的头和应用解析的值要分别核验。对照[标准 HTTPRoute 过滤器](../../../../networking/kubernetes/service-routing/05-Gateway-API.md)与[Nginx 解析结果](../../../../networking/load-balancing-proxy/nginx/04-production/09-Nginx限流限连鉴权WAF与安全加固.md)。

### 6.14 容器就绪、后端挂载、监听健康是同一时刻吗

假设新 Pod 的探针 10:00:01 成功，云端到 10:00:08 才把它加入后端组。若滚动更新只认容器就绪，旧副本可能过早退出。对直接注册 Pod 的适用路径，可用 [ACK 的 Service Readiness Gate](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-a-readiness-gate-to-ensure-smooth-pod-updates) 将挂载结果加入 Pod 就绪条件。

```bash
kubectl -n demo get pod chat-0 -o json |
  jq '{gates:.spec.readinessGates,
       conditions:[.status.conditions[] | {type,status,reason,lastTransitionTime}]}'
```

若 `ContainersReady=True`，但声明的 `service.readiness.alibabacloud.com/chat` 缺失或不为 True，先查名为 `chat` 的 LoadBalancer Service 是否存在、是否选中这个 Pod，以及 CCM 的注册事件。如果声明了多个门，逐个查。挂载成功也不能证明外部监听已完成健康检查，更不能证明真实请求路径正确。

该文档列出的托管集群前提包括 Terway、集群版本至少 1.24、CCM 至少 v2.10.0；自动注入还要求 CCM 至少 v2.12.4、启用对应 Webhook 并满足命名空间注入条件。以上是该能力的门槛，不是推荐安装的版本。以实际 Pod 是否带门为准，不能从命名空间标签推断已有 Pod 已被补写。另见[节点型入口的健康检查](../../../../networking/kubernetes/service-routing/08-LoadBalancer与MetalLB地址通告.md)。

### 6.15 同一台 ALB 的两个域名，为什么长流也跟着短接口超时

这里限定为 **ALB Ingress 通过 AlbConfig 管理监听**，不是 Nginx 注解或 Gateway API 的通用默认值。假设 `chat.example.com` 的流式模型请求和 `api.example.com` 的短查询共用 HTTPS 443。域名分成两条规则，不表示两者各有一套监听参数。

| 配置 | 作用范围 | 读数方法 |
|---|---|---|
| `idleTimeout` | 监听的连接空闲时限 | [字段词典](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/alb-ingress-configuration-dictionary/)列出的默认值为 15 秒，0 表示使用默认值，不是无限等待 |
| `requestTimeout` | 监听的请求等待设置 | [监听配置说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-the-alb-listener-through-the-albconfig)列出的默认值为 60 秒，并建议 AI 流式场景按完整响应时长评估 |
| `alb.ingress.kubernetes.io/connection-drain-timeout` | 启用连接优雅中断后的后端排空窗口 | 与后端移除等事件相关，不是从每个业务请求开始计时 |

```bash
kubectl get albconfig edge -o json |
  jq '.spec.listeners[] | {port,protocol,idleTimeout,requestTimeout}'
kubectl -n demo get ingress chat -o json |
  jq '{class:.spec.ingressClassName,hosts:[.spec.rules[].host],
       drain:.metadata.annotations["alb.ingress.kubernetes.io/connection-drain-enabled"],
       seconds:.metadata.annotations["alb.ingress.kubernetes.io/connection-drain-timeout"]}'
```

这里假定已核实 `edge` 是该入口引用的 AlbConfig。输出为 null 时，继续查默认值、控制器协调结果和实际监听，不能推断为关闭。若一条路由要维持数分钟、另一条必须快速失败，可评估分离监听或在支持逐路由预算的代理上分别限制；同步核对 WAF、客户端以及上游超时。

### 6.16 都写了 30 秒，旧 Pod 就能完整输出 30 秒吗

把 [ACK 滚动更新示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/achieve-zero-downtime-rolling-deployments)中的保护分成两边：就绪门是等**新后端**完成挂载，排空是给**旧后端**留时间。前者不会把旧连接移交给新实例。下表只比较对应产品的字段，不能跨控制器照抄。

| 入口 | 开启与时长 | 与普通空闲连接的区别 |
|---|---|---|
| ALB Ingress | `alb.ingress.kubernetes.io/connection-drain-enabled: "true"`，同前缀下 `connection-drain-timeout` 以秒计 | [ALB 后端排空](https://help.aliyun.com/zh/slb/application-load-balancer/smooth-transition-of-alb-request-by-connection-graceful-interrupt)要核对实例版本和后端类型；移除与健康异常可能共用同一时限 |
| NLB Service | `service.beta.kubernetes.io/alibaba-cloud-loadbalancer-connection-drain: "on"`，同前缀下 `connection-drain-timeout` 以秒计 | [NLB 注解说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-nlb-instances-by-using-annotations)将监听 `idle-timeout` 单列。启用排空后，排空时长 0 表示立即中断，并非无限 |

例如第 0 秒 Pod 开始终止，宽限期 30 秒；第 4 秒负载均衡开始计 30 秒排空；第 10 秒 `preStop` 结束，应用收到停止信号，并允许最多再工作 12 秒。即使客户端愿意一直等，三个到期点仍是第 30、34、22 秒。最早可能在第 22 秒结束。把三个参数相加，或者认为一定能再输出 30 秒，都会高估时间。

核对顺序：取实际 Pod 的就绪门和终止记录 → 取后端注册、摘除或健康异常时点 → 查应用停止接流和最终退出时点 → 对齐最后一条完整事件。再与[同一请求在各跳的时间线](../../../../networking/kubernetes/service-routing/14-长连接与流式请求的超时摘流和重试.md)比较，区分上游主动退出、监听超时与下游先取消。

### 6.17 一行访问日志为什么有两个上游状态

针对已运行的 ACK Nginx Ingress，先核对哪个控制器在承接这条路由。按[访问日志分析与监控](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/analyze-and-monitor-the-access-log-of-nginx-ingress)里的路径，控制器输出访问日志，采集配置选择容器并解析到 SLS，报表再查询结构化字段。ALB、自建网关和其他控制器不必使用同一格式。以下是另一个允许重试的只读请求，展示抽取后的部分字段：

```text
req_id=r91 status=200 request_time=0.460
upstream_addr="10.2.0.4:8000, 10.2.0.9:8000"
upstream_status="503, 200"
upstream_response_time="0.020, 0.410"
```

按 [NGINX 上游变量](https://nginx.org/en/docs/http/ngx_http_upstream_module.html)的顺序读，第一台耗时 20 ms 返回 503，第二台耗时 410 ms 返回 200，入口最终记 200。不能把两个上游状态统计成两个用户请求，也不能只留最后一个值，否则报表看不到第一次失败。[请求总耗时](https://nginx.org/en/docs/http/ngx_http_core_module.html)包括其他阶段，剩余 30 ms 不能直接命名为网络延迟。

解析要先保留原始字段、尝试的顺序和缺值占位。若内部重定向跨上游组，还要保留组边界；按冒号一刀切会把端口甚至 IPv6 地址拆碎。字段元素数对不上时先标为解析异常。上游地址也可能只指向另一层代理，不等于模型 Pod。继续沿[受理记录与容器身份](../../../../sre/observability/kubernetes/13-从入口请求到容器实例与推理任务的日志追踪.md)核对。

### 6.18 控制器升级后看板归零，是不是流量断了

先参考 [ACK Nginx Ingress 异常排查](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/troubleshooting-nginx-ingress-exceptions)，检查对应控制器的访问日志和错误日志，再按同一个脱敏样本找出第一处差异：

| 观察结果 | 下一步检查 |
| --- | --- |
| 客户端有响应，目标控制器没有访问记录 | DNS、外层监听、IngressClass、实际副本、访问日志开关和请求是否已经结束 |
| 标准输出有原文，目标库没有 | 新副本是否被采集规则选中、是否切换目标、解析失败是否丢弃、发送是否积压 |
| 原文能搜到，但 `upstream_status` 为空 | 将升级前后各一行与有效的 `processor_regex` 和字段顺序对照，含多上游和缺值样本 |
| 字段可查，面板仍为零 | 固定时间范围，核对索引类型、仪表板数据源及旧控制器名称过滤条件 |

[官方示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/analyze-and-monitor-the-access-log-of-nginx-ingress)假设特定日志格式。改了输出格式，旧解析规则不一定能继续使用。滚动期间两个版本可能同时存在，分版本比对采集命中数、解析成功率和重复事件，不要让两份规则无条件采集相同副本。继续检查[采集延迟与重复](../sls/02-LoongCollector采集解析加工与可靠性.md)。

## 7. 升级前先确认依赖

确认目标正式版本与支持路径，检查 API 弃用、Webhook、CNI/CSI、DNS、Ingress、设备插件和应用兼容。再检查节点可替换性、PDB、Pod 拓扑、预热和状态恢复。

控制面升级、节点镜像升级和应用发布是不同事件，不能无准备地一次叠加。回退能力依产品支持和数据/版本状态判断，不承诺任何升级都能直接降级。

### 7.1 控制面证书已更新，旧客户端为什么仍然失败

先确认集群类型。[专有集群的更新范围](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/renew-cluster-certificates)涉及多种组件和节点证书，更新可能伴随控制面组件短暂重启；[证书更新指南](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/renew-expiring-kubernetes-cluster-certificates)说明托管集群的 Master 节点证书由平台自动更新。后者不表示个人 Kubeconfig、工作节点客户端证书或业务 Ingress 证书也随之更新。

假设运维机 A、B 访问同一入口，A 正常，B 报凭据过期。先对比两边实际使用的地址、时钟、CA 与凭据来源。若 B 使用内嵌的旧客户端证书，更新服务端证书不会改写 B 的文件。反过来，若两台机器仅在命中同一后端时失败，应检查入口终止 TLS 的位置与该后端证书。自建集群可按[kubeadm 的逐节点核对方法](../../../kubernetes/commands/09-kubeadm命令详解.md)理解，不要在托管环境中套用控制面文件路径。

### 7.2 注解已保存，控制器是否理解它

以 NLB 的 HTTP 健康检查为例。[CCM 变更记录](https://help.aliyun.com/zh/ack/product-overview/cloud-controller-manager)在 v2.15.0 列出了通过 `service.beta.kubernetes.io/alibaba-cloud-loadbalancer-health-check-http-version` 选择 HTTP 版本的能力。这是组件版本的例子，不是所有集群的最低版本要求。仅查 Kubernetes 版本无法判断旧组件是否实现该选项。

1. **认领者**：确认 `spec.loadBalancerClass`、实际负责的控制器及其构建版本。托管组件不可见时看平台组件记录。
2. **输入**：比较升级前后的注解、端口名与编号、后端类型、默认行为。注解即使无人识别，也可能保存在对象上。
3. **输出**：对照 Service 事件、监听器和后端组的实际检查协议、端口与 HTTP 版本。控制器已同步和业务可用还差一次真实请求。
4. **兼容性**：同时验证存量 Service 再次协调和新建 Service 的默认值。若旧版不认识新注解，仅回退镜像不能保证外部监听器恢复原配置。

迁到自建机房时，保留[入口与后端的验收方法](../../../../networking/kubernetes/service-routing/08-LoadBalancer与MetalLB地址通告.md)，重新确认由谁配置健康检查。相同的注解不会给其他控制器自动增加能力。

### 7.3 控制面升级完成，为什么插件版本没变

按照 [ACK 的升级范围](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/upgrade-clusters/)，控制面及部分核心组件的升级，不等于所有已装插件一起升级。[组件管理](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/component-overview)里的“系统 / 可选”主要反映安装类别；谁负责版本升级、哪些配置允许自定义，仍需按组件与集群形态确认。

以 metrics-server 为例，平台说存在新版，节点上却仍有旧镜像。此时需要把“可选”“已安装”“正在运行”拆成三份记录。下表中的接口名用于阅读平台返回结果，不需要在学习时调用线上 API。

| 想回答的问题 | ACK 查什么 | 自建环境查什么 |
|---|---|---|
| 目标环境能装吗 | [ListAddons](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/developer-reference/api-cs-2015-12-15-listaddons) 按集群或目标地域、类型、规格、版本等条件查可用清单 | 发行说明、支持的 Kubernetes 版本、节点架构、安装依赖 |
| 当前装的是什么 | [ListClusterAddonInstances](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/developer-reference/api-cs-2015-12-15-listclusteraddoninstances) 的 `name`、`version`、`state`；按[实例接口](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/developer-reference/api-cs-2015-12-15-overview)核对实际参数 | 包管理记录、Git 中的声明、安装者与配置来源 |
| 从当前版本允许怎么变 | [DescribeAddon](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/developer-reference/api-cs-2015-12-15-describeaddon) 的 `supported_actions`、`newer_versions`、最低集群版本和 `config_schema` | Chart 版本、依赖清单、参数 Schema、组件发行说明 |
| 哪些实例已替换 | 平台任务阶段，加上集群中可见的工作负载和 Pod | 模板镜像、运行中的镜像 ID、就绪端点和事件 |

**例子：** 目标集群 1.34，候选版本 R 的最低集群版本假设为 1.35。R 即使在其他集群已经运行，也不能由此推断本集群可直接升级。反过来，最低版本满足也只是必要条件，还要检查节点架构、组件间依赖与支持的变更路径。这里的版本号仅用于说明判断方式。

[Metrics Server 的发布记录](https://help.aliyun.com/zh/ack/product-overview/metrics-server)描述的是 ACK 提供的构建。不要只按上游同名版本推断云上参数。先查该版本的实际采集行为，再看聚合 API、样本时间和使用资源指标的 HPA 是否正常。

### 7.4 改了配置，为什么新副本仍按旧参数运行

[组件参数修改](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/developer-reference/api-cs-2015-12-15-modifyclusteraddon)中的 `config` 是 JSON 编码的字符串；`config_schema` 描述可以怎样填，并不是已生效的值。例如某版 Schema 允许设置 `CpuRequest`，希望从 200m 改成 800m。先分清它是调度请求量，不是 CPU 利用率，也不是上限。

假设平台中提交了 800m，模板也写了 800m，当前 Ready 的两个 Pod 却都是 200m。与其认为修改被忽略，不如查新副本是否已创建、能否调度。若候选节点按请求量计算只剩 500m，调度器不能因为当下 CPU 使用率低就接受 800m。

以下假设该组件以 Deployment 运行且用户有读取权限。先从实际安装记录确认命名空间、名字、容器和选择器；不可见的托管进程应看平台提供的配置与状态。

```bash
kubectl -n kube-system get deploy metrics-server -o json |
  jq '{selector:.spec.selector,containers:[.spec.template.spec.containers[] |
       {name,image,cpu:.resources.requests.cpu}],status:.status.conditions}'
kubectl -n kube-system get pods -l k8s-app=metrics-server -o json |
  jq '.items[] | {pod:.metadata.name,node:.spec.nodeName,
       requested:[.spec.containers[]|{name,cpu:.resources.requests.cpu}],
       running:[.status.containerStatuses[]? | {name,ready,imageID}]}'
```

没有结果时先检查选择器，别把错标签当作组件缺失。有新 Pod 但未调度时看它的事件；模板没有变化则回到参数作用范围、任务反馈和配置来源。直接改受管 Deployment 还可能被下一轮同步覆盖。

### 7.5 有了任务 ID，为什么不能马上再发一次升级

[组件升级接口](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/developer-reference/api-cs-2015-12-15-upgradeclusteraddons)区分当前 `version` 和目标 `next_version`。即使接口列出了覆盖或金丝雀策略，也要核实具体组件支持哪一种，不能推断一定有按业务流量分批的能力。请求响应中的 `request_id` 用于追踪本次请求，`task_id` 用于追踪任务。收到响应不证明新版本已接管。

假设客户端等待超时，部署面板上同时出现新旧镜像：

1. **先对任务。** 有任务 ID 时用[任务详情](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/developer-reference/api-cs-2015-12-15-describetaskinfo)查看 `state`、`current_stage`、各阶段时间与消息。只有请求标识时，先关联操作记录、目标集群和组件状态。读不到结果不等于请求没被接受。
2. **再对执行对象。** 看新模板是否下发、更新是否卡在调度或就绪；DaemonSet 要按节点池核对，不能套用 Deployment 的副本判断。
3. **最后对功能。** 对照升级前同一工作负载，查指标发现、具体命名空间的最新样本和 HPA 条件。若指标已恢复但 HPA 仍异常，核对指标类型、容器资源请求及扩缩策略。参见[聚合 API 的两层验证](../../../kubernetes/extensions/01-api-operators/03-APIService.md)。

若原任务仍在进行，第二次提交不仅不能解释旧结果，还可能引入冲突。若任务失败，确认已经变更了哪些对象以及是否支持回退；同一请求中的多个组件不应假设一定作为一个事务提交或撤回。

### 7.6 升级检查通过，为什么一个业务仍可能失败

[集群检查](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/work-with-cluster-check/)与[各组件的检查项](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/cluster-check-items-and-suggestions-on-how-to-fix-cluster-issues)范围不同。例如 csi-plugin 可能要核实节点 Ready 和驱动属性，csi-provisioner 则还要看控制器形态及 StorageClass。前者正常，不能替代后者。即使二者都正常，也不能证明某个业务的卷已能在新节点上挂载。

以 [ACK CSI 升级说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/install-and-upgrade-the-csi-plug-in)涵盖的组件组合为例，核实适用版本与前置条件后，依赖顺序是 `storage-operator → csi-provisioner → csi-plugin`。这是指定实现的依赖关系，不是所有 CSI 的通用升级命令。

| 现象 | 下一步验证 |
|---|---|
| 老 Pod 的盘仍能读，新 PVC 一直 Pending | 看绑定模式、可调度消费者、拓扑、供给控制器及卷创建事件 |
| PVC 已绑定，换到新节点出现 FailedMount | 看节点驱动注册、挂载事件、后端访问和节点差异 |
| 原有卷和新卷都能挂载 | 继续确认预期挂载选项、权限和应用能否读到预期数据 |

另一个例子来自 [ACK 1.37 的版本说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/kubernetes-1-37-release-notes)：显式设置 `eventRecordQPS: 0` 的旧环境要复核语义，升级后 0 表示不限速。该说明同时列出 ACK 节点池自定义入口的取值范围不含 0。先查真实节点配置来源，不能把可能受影响的特例套用到所有节点池。通用的 API 调用排查见[生产升级检查](../../../kubernetes/operations/cluster/07-Kubernetes生产集群升级前检查与故障回退.md)。

### 7.7 同一个发布脚本，四个入口别混在一起

脚本先取得集群连接配置，向 API 提交 Deployment，Pod 启动后再读对象存储。看起来像“一次发布”，但主体在变化。只做检查时，在管理机看 `kubectl config current-context`、`kubectl auth can-i create deployments.apps -n shop` 与 `kubectl get events -n shop --sort-by=.metadata.creationTimestamp`，不要打印原始 kubeconfig 或临时令牌。

| 最后一个成功动作 | 第一个失败证据 | 下一步 |
|---|---|---|
| 登录云账号 | 获取集群连接配置的云 API 返回权限错误 | 看云身份、资源范围和操作记录；还没有请求集群 |
| 已取得配置 | API 地址超时或证书名称不匹配 | 在脚本所在网络核对端点、解析、路由、访问控制和证书，别先加 RBAC |
| TLS 成功 | 401 或当前身份不符合预期 | 对照凭据有效期、时钟、认证方式和实际用户 |
| 身份正确 | 403 或策略拒绝 | 查命名空间、动作、绑定，再按 [审计记录](../../../kubernetes/security/cluster/14-API审计与请求追溯.md) 区分授权与准入 |
| Deployment 已创建 | Pod 内访问对象存储被拒 | 看 [工作负载身份](../../../kubernetes/security/identity/06-工作负载身份联邦与临时凭证.md)、信任的受众与主体、凭证刷新、云资源策略 |

若第一次读成功，整整一个凭据周期以后失败，比较旧连接、新请求和 SDK 重新取证时间。读回配置文件的新时间戳不代表常驻进程已经刷新。迁到自建集群后，云 API 取配置可能变成组织签发凭据，但请求前的网络、请求本身的鉴权和 Pod 访问外部资源仍要分别验。

## 8. 自检与解答

**问题：托管控制面是否免除了应用备份和节点维护？**

没有。责任取决于集群形态，业务数据、工作负载和相应节点/组件仍需按边界维护。

**问题：HPA 建议扩容，为什么 Pod 仍 Pending？**

可能缺 CPU/内存、GPU、地址、配额或符合调度约束的节点，也可能节点扩容与准备尚未完成。期望副本不是实际就绪容量。

**问题：云 RAM 已授权，为什么 `kubectl` 仍被拒绝？**

云身份与集群内 RBAC 是不同授权层，还需确认访问集群身份映射、凭证和具体资源/动词权限。
