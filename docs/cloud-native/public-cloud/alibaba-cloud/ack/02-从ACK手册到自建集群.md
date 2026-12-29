---
title: "从 ACK 手册到自建集群：哪些能力需要重新实现"
sidebar_label: "02. 从 ACK 手册到自建集群"
sidebar_position: 2
description: "按 ACK 操作指南拆分可复用的 Kubernetes 对象、开源控制器和依赖具体基础设施的行为。"
tags: [ACK, Kubernetes, 架构, 迁移]
---

# 从 ACK 手册到自建集群：哪些能力需要重新实现

设想把一个在线推理服务从托管集群迁到自建机房。所有 YAML 都能提交，仍有四个问题：谁提供新机器？外部流量怎么进来？谁有权拿到模型？原来的数据能否读出来？跟着这些问题读[ACK 操作指南](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/)，每次都找出 **API 对象、执行它的控制器、控制器依赖的设施、最终可验证的结果**。

第一次读[容器服务文档](https://help.aliyun.com/zh/ack/)，可以先按下表选一个场景。左列用来核对产品边界，中列是本站的原理文章。**对照的是要解决的问题，不是断言托管产品内部使用某个开源项目。**

| 文档分支 | 在本站从哪里开始 | 离开这朵云也应该能解释 |
|---|---|---|
| [托管与专有集群](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/) | [多副本控制面](../../../kubernetes/architecture/07-多副本控制面与混合版本升级.md) | 谁接收 API 请求，谁接任控制器，升级时谁兜底 |
| [ACK Edge](https://help.aliyun.com/zh/ack/ack-edge/) | [OpenYurt 与节点自治](../../../serverless-edge/edge/04-OpenYurt.md) | 中心断联后，旧进程存活、重启恢复与禁止双写为什么是三个问题 |
| [灵骏集群](https://help.aliyun.com/zh/ack/ack-lingjun-managed-clusters/) | [训练网络与 RDMA](../../../../networking/ai-fabric/production/01-Kubernetes-AI多网络架构.md) | 申请到了设备，如何证明集合通信真的走了目标端口 |
| [云原生 AI 套件](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/) | [成组调度](../../../kubernetes/scheduling/14-从Workload到组合PodGroup.md)和[数据缓存](../../../../storage/training-data-plane/05-JuiceFS-Alluxio-Fluid与分布式数据缓存.md) | 空闲卡够了为何仍然排队，开跑后哪一个进程在等数据 |
| [ACK One](https://help.aliyun.com/zh/ack/distributed-cloud-container-platform-for-kubernetes/) | [Karmada 跨集群放置](../../../kubernetes/multi-cluster/03-Karmada.md) | 副本分发、就绪、流量权重、数据接替分别由谁保证 |
| [Argo 工作流集群](https://help.aliyun.com/zh/ack/ack-argo-workflow-cluster/product-overview/) | [工作流并行容量](../../../../automation/workflows/argo-workflows/07-资源调度GPU与并行容量.md)与[归档排障](../../../../automation/workflows/argo-workflows/08-Archive指标日志与故障排查.md) | 并发受谁限制，任务回收后去哪里查日志 |
| [ACK Serverless](https://help.aliyun.com/zh/ack/serverless-kubernetes/) | [虚拟节点与外部实例](../../../serverless-edge/serverless/07-Virtual-Kubelet与虚拟节点.md) | 绑定到节点后，谁创建实例、分配地址和回报就绪状态 |

## 1. 按能力找文章

| 手册主题 | 先读通用实现 | 换环境时重新验证 |
|---|---|---|
| 集群、组件、节点池 | [纳管](../../../kubernetes/operations/cluster/05-多环境集群新增节点纳管与验收.md)与[升级](../../../kubernetes/operations/cluster/07-Kubernetes生产集群升级前检查与故障回退.md) | 控制面由谁维护，节点镜像和插件谁升级 |
| ACK Agent Substrate（技术预览） | [智能体沙箱与预热池](./03-智能体沙箱与预热池.md) | 执行容量、会话身份和快照由谁维护，挂起后外部数据会回滚吗 |
| 混合云与边缘节点 | [注册、业务连通和断网自治](./04-混合云节点注册与业务连通.md) | 日志路径和业务路径是否分别可达？断网后站点仍能依靠哪些状态？ |
| 节点池替换 | [节点池替换与容量](./05-节点池替换容量与故障分支.md) | 为什么机数足够却迁不走旧副本？ |
| 版本与依赖 | [组件版本与能力边界](./06-从组件版本到集群能力边界.md) | 迁移前怎样核对组件、镜像、Windows 和图形链路？ |
| 工作负载和弹性伸缩 | [HPA 与 VPA](../../../kubernetes/controllers/11-VPA推荐更新模式与HPA协作.md)和[节点池与自动扩缩容](../../../kubernetes/operations/cluster/09-节点池与自动扩缩容.md) | 新增副本时谁能供应真正满足模板的机器 |
| 网络 | [地址分配](../../../../networking/kubernetes/cni/05-Pod地址分配与IPAM容量.md)与[外部入口](../../../../networking/kubernetes/service-routing/08-LoadBalancer与MetalLB地址通告.md) | 地址池、路由、通告、负载均衡和真实后端 |
| 存储 | [CSI 调用链](../../../../storage/ai-workloads/05-Kubernetes-CSI挂载链路与故障排查.md)与[OSS 挂载](../oss/03-ACK-OSS-CSI与ossfs挂载链路.md) | 数据语义、拓扑和挂载端身份 |
| 恢复 | [云盘与 NAS 迁移](./01-ACK控制面节点池网络存储身份与升级.md)与[卷快照](../../../../storage/kubernetes/volumes/11-卷快照与一致性恢复.md) | 重新挂载还是复制数据，怎样验证恢复点 |
| 安全策略 | [Pod 安全与声明式准入](../../../kubernetes/security/cluster/13-Pod安全准入与CEL校验.md)、[容器进程权限](../../../kubernetes/security/cluster/15-安全上下文与容器进程权限.md) | 标准级别、额外规则和实际写路径是否分别满足 |
| 授权 | [工作负载身份联邦](../../../kubernetes/security/identity/06-工作负载身份联邦与临时凭证.md) | 新签发方的信任与凭证轮换 |
| 备份中心 | [应用跨集群恢复](../../../kubernetes/operations/cluster/10-应用备份与跨集群恢复.md) | 脱离源后端能否还原一致数据 |
| 调度与混部 | [队列](../../../kubernetes/extensions/03-scheduling/15-ElasticQuota与Koordinator和ACK任务队列.md)与[节点回收](../../../kubernetes/extensions/03-scheduling/16-Koordinator混部与资源回收.md) | 谁准入、谁选节点、谁处理运行时干扰 |
| GPU | [设备注册](../../../kubernetes/ai-native/12-设备插件.md)、[显存计量](../../../../gpu/cluster/sharing/12-ACK共享GPU与cGPU显存计量和选卡.md)与[HAMi](../../../kubernetes/ai-native/11-HAMi.md) | 申请单位、隔离边界和设备故障影响 |
| 可观测与诊断 | [指标关联](../../../../sre/observability/kubernetes/10-Kubernetes监控指标分层与接入清单.md)与[日志](../../../../projects/ai-cluster-internals/15-从容器日志到SLS与ELK.md) | 告警能否定位到同一实例与请求 |
| Knative、批量编排 | [Serving](../../../serverless-edge/serverless/03-Knative-Serving.md)、[CronJob](../../../kubernetes/controllers/07-CronJob.md) 与 [Argo Workflows](../../../../automation/workflows/argo-workflows/00-ArgoWorkflows从零到精通学习路线.md) | 控制器、队列、重试和幂等条件 |
| 服务网格、沙箱 | [跨空间调用](../../../service-mesh/istio/04-production/15-跨命名空间请求逐跳排障.md)、[服务身份](../../../kubernetes/security/identity/04-SPIFFE.md)与[容器隔离](../../../../sre/security/06-seccomp-AppArmor容器沙箱与设备访问控制.md) | 信任域、运行时能力和设备访问 |

### 1.1 迁完集群，原来自动发生的事还会发生吗

一台节点失联时，先沿下面四个问题核对新环境。它们可以分别失败，单看 `kubectl get nodes` 无法判断迁移结果。

| 需要验证的动作 | 托管环境里查什么 | 自建环境里追到哪里 |
|---|---|---|
| 故障机被安全替换 | [节点池规则与修复事件](./01-ACK控制面节点池网络存储身份与升级.md) | [机器修复与容量补充](../../../kubernetes/operations/cluster/09-节点池与自动扩缩容.md)，谁能隔离旧机器 |
| 替补节点拿到新身份 | 控制面与节点分别由谁续证 | [节点引导与服务端证书审批](../../../kubernetes/security/cluster/07-TLS-Bootstrap.md)，是否还在使用旧凭据 |
| 新副本得到地址 | [Terway 缓存与固定地址](../../../../networking/kubernetes/cni/05-Pod地址分配与IPAM容量.md) | [旧沙箱释放记录](../../../../networking/kubernetes/interfaces/03-容器网络接口-CNI.md)，地址还在谁手里 |
| 入口把流量送到新副本 | 后端组注册和健康检查阈值 | [节点端口、代理与通告](../../../../networking/kubernetes/service-routing/08-LoadBalancer与MetalLB地址通告.md)，旧请求何时结束 |
| 指标能用于扩缩容 | [适配器映射与伸缩插件](./01-ACK控制面节点池网络存储身份与升级.md) | [HPA 目标类型](../../../kubernetes/controllers/09-HPA.md)，总量和每副本负载是否混用 |
| 发布请求有据可查 | 云侧操作记录与集群审计日志 | [API 审计](../../../kubernetes/security/cluster/14-API审计与请求追溯.md)，按身份、子资源与响应查谁实际改动了对象 |

## 2. 用一次迁移检验理解

假设机器已入群、挂载成功、容器能运行，但外部请求超时，应该先改哪份配置？先从调用方逐层验证外部地址、实际后端与同一请求的引擎日志。若地址根本未分配，先找认领该 Service 的控制器；若引擎已开始处理，转到排队与流式响应。两个故障都可能显示同一个“服务不可用”。

### 2.1 换环境之前，给每项依赖找一个验收方法

| 手册中的能力 | 在自建集群需要回答的问题 | 最有区分度的证据 |
|---|---|---|
| 备份中心 | [文件如何跨后端到达](../../../kubernetes/operations/cluster/10-应用备份与跨集群恢复.md)，卷转换后还能否跨节点共享 | 同一业务序号下，记录与文件摘要能否对上 |
| 边缘节点升级 | [站点失联时](../../../serverless-edge/edge/04-OpenYurt.md)，谁知道真实运行时版本、谁决定暂停下一批 | 本地新沙箱能否建立、中心记录与站点任务是否一致 |
| 虚拟节点 | [实例地址与卷拓扑](../../../serverless-edge/serverless/07-Virtual-Kubelet与虚拟节点.md)由谁协调，原有节点代理如何替换 | 候选区的交集、挂载结果、冷启动时间与日志是否完整 |
| 负载均衡 | [服务地址与端点](../../../../networking/kubernetes/service-routing/02-Service.md)由谁维护，流量直达 Pod 还是经节点转发 | 从调用端确认路径、健康检查端口与服务实际版本 |

例如换掉虚拟节点，用一组真实节点承接临时任务，并不要求再实现一套虚拟节点接口。若常驻容量能满足启动时间和并发目标，可以只保留标准 Job 与真实节点池；同时重算镜像预热、设备余量和日志采集成本。

## 3. 从同一份 YAML 预测迁移故障

把 `demo/atlas-chat` 从托管集群迁到机房，副本数未变，源集群却有数据准备控制器、沙箱运行时、动态存储和云负载均衡。按下表自上而下读，先遮住第三列，尝试解释每种现象。这里讨论能力验证，不假定所有 ACK 集群都安装这些组件。

| 在目标集群看到的现象 | 先确认谁负责 | 如何判断下一步 |
|---|---|---|
| 新 ReplicaSet 存在，但创建 Pod 被拒 | 目标命名空间的[准入策略](../../../kubernetes/security/cluster/13-Pod安全准入与CEL校验.md) | 对比安全标准、策略绑定和默认注入后的模板，不照搬源端权限 |
| 训练任务挂起，节点空闲 | [调度门](../../../kubernetes/scheduling/12-调度门控与Pending分层.md)的拥有者 | 如果目标只有门名，没有对应控制器，补齐依赖或重做准入设计 |
| 业务请求没变，副本少了一份 | [运行时与沙箱](../../../kubernetes/scheduling/13-RuntimeClass与Pod额外开销.md) | 对比实际 Pod 的 overhead、节点筛选和节点 CRI 配置 |
| PVC 一直 Pending | [容量与拓扑](../../../../storage/kubernetes/volumes/10-存储容量调度与卷健康.md) | 先确认绑定模式，再看设备、卷槽位和存储能否同时满足 |
| 容器有地址，服务创建失败 | [服务地址分配器](../../../../networking/kubernetes/service-routing/10-ClusterIP分配与ServiceCIDR.md) | 确认是否错误地保留了源端固定 VIP，区分地址段不匹配与耗尽 |
| 副本全部 Ready，维护后延迟升高 | [流量与剩余容量](../../../../projects/ai-cluster-internals/18-双卡模型的维护与接替评估.md) | 检查实际命中的独立机器、每个后端的可持续吞吐和分流比例 |

**问题：** 目标集群也能创建相同名称的 RuntimeClass、StorageClass 和 Service，能说明迁移成功吗？

**答案：** 名称只是引用。要让真实流量成立，节点上要有可工作的 handler，实际卷要能读到相同版本的模型，入口还要选到能返回结果的端点。分别保留运行时事件、分片校验结果、网关上游和同一次推理的响应，才能把三层证据串起来。

### 3.1 第一批副本为什么都成功，第二批却拉不到镜像

假设源集群把模型配置放在 Secret、权重放在共享卷，业务镜像使用私有仓库。迁移后的第一批副本命中一台预热节点，第二批落在新节点。对照下列简化事件：

```text
worker-a  api-1   Running            imageID=...@sha256:aaa...
worker-b  api-2   ImagePullBackOff   pull access denied
worker-b  api-3   FailedMount        volume "weights" ...
```

这些是不同 Pod 的观察，不是同一容器按顺序产生的错误。Deployment 只描述希望得到的副本，不承诺每个节点都已取得镜像与数据。先比对实际 Pod 的 ServiceAccount、`imagePullSecrets` 引用、拉取策略和事件，再查节点运行时到仓库的域名、证书和授权。镜像已缓存时，首批成功不能排除新节点凭证问题；是否重新验证还与策略和运行时配置有关。

挂载错误则从 PVC、CSI 节点组件、存储端身份查起。应用运行之后再核对 SDK 所用的临时身份和模型摘要。镜像拉取、挂载客户端和应用访问外部服务可能使用三套不同的凭据，把业务 ServiceAccount 的 RBAC 放宽并不能解决所有问题。

迁移验收应至少覆盖一台没有历史缓存的新节点。对比真实镜像摘要、模型版本、启动至就绪耗时和一次完整请求。若目标是 CronJob，还要核对调度时区与源端是否仍在执行，避免恢复时双方同时写入。

### 3.2 配置项和保密字典都迁好了，为什么有些副本仍连不上

[ACK 配置项](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/manage-configmaps/)对应 ConfigMap，[保密字典](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/manage-secrets)对应 Secret。假设两者都更新了，旧副本还能处理请求，新副本建连却失败。先按 Pod UID 和创建时间分组，分别回答三个问题：

1. **引用是否相同？** 比较命名空间、对象名、所需键和实际挂载位置。对 Secret 只核对键名与分发状态；控制台是否代做编码要看录入方式，不能把已编码值再当原文提交。
2. **程序何时拿到它？** 环境变量取创建容器时的值，整卷挂载还要等节点发布和进程重新加载。看[同一个配置的三份状态](../../../../storage/kubernetes/volumes/05-ConfigMap热更新.md)，不要用一份 API 结果替所有副本作证。
3. **后端是否还接受它？** 用新连接成功率而不是已有连接的请求数验证[密码轮换](../../../../storage/kubernetes/volumes/04-Secret.md)。原来由 KMS 提供的内容若只复制了一次，首次启动正常也不代表以后还会有人负责刷新。

迁到自建集群后，把制作配置的来源、下发到卷的控制器和执行重载的进程分别写清。若停用原提供者，要能指出下次轮换由谁执行，而非只保存迁移当天的值。

### 3.3 为什么原集群能访问内部仓库，新集群只能访问公网域名

迁移后 `kubernetes.default.svc` 和常用外部名字都能解析，只有企业内部的 `registry.corp.example.` 失败。此时先查谁负责 `corp.example` 这段域，而不是直接复制旧 DNS Service 的 IP。后者只在原集群有意义。

| 在源环境核对 | 到目标环境如何验收 |
|---|---|
| [CoreDNS 配置](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-coredns)里是否有独立区域、转发服务器和配置导入 | 从目标解析器所在网络确认企业上游可达，核对实际加载的规则和回答，不只检查 ConfigMap |
| [节点缓存](./01-ACK控制面节点池网络存储身份与升级.md)是否另有转发路径 | 对照新旧 Pod 的第一跳和中心副本，避免只改了中心配置，客户端查询却没经过它 |
| [DNS 最佳实践](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/dns-best-practice)里的搜索域和 ndots 调整 | 先用绝对域名固定问题，再用应用实际填写的名字复查；验证同名服务不会被错误匹配 |

还有一个容易混淆的入口：**镜像拉取一般由节点上的容器运行时发起**。若失败事件是 ImagePullBackOff，且详细原因是仓库名称解析失败，应检查节点和运行时的解析路径。给尚未启动的业务容器补 `hostAliases`，并不能修复运行时拉取镜像时的查询。

### 3.4 三个副本能解析，扩到几十个才间歇失败

假设无头服务的可发布地址随副本一起增长。与普通 ClusterIP 服务相比，DNS 回答可能明显变大。对照 [ACK DNS 常见问题](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/dns-faq)，不要先把某个环境的缓冲配置认作 DNS 协议的固定上限。

```bash
dig db-peer.data.svc.cluster.local. A +ignore +time=2 +tries=1
dig db-peer.data.svc.cluster.local. A +tcp +time=2 +tries=1
```

要比较同一查询服务器，必要时显式指定经确认的第一跳。若 UDP 返回里有 `tc`，而 TCP 能拿到完整答案，说明发生了截断，下一步查实际客户端是否回退到 TCP。若 TCP 也超时，核对两端策略和监听；若 UDP 没收到任何应答，不能声称已观察到截断。更完整的对照见[节点缓存与解析故障](../../../../networking/kubernetes/service-routing/11-CoreDNS与节点本地缓存.md)。

### 3.5 迁移时提示资源已存在，应该由谁接管

设一个指标组件原来手工装过，现在准备交给平台管理。命名空间中没有同名 Pod，安装却报 `ResourceExists`。原因可能是两套安装器创建了相同的集群级对象。比如 Service 可分属不同命名空间，但同一个集群内 `v1beta1.metrics.k8s.io` 只有一个同名 APIService。

先按错误消息找到具体资源，不要把资源名相同当成归属证明。下面假定冲突对象正好是这个 APIService：

```bash
kubectl get apiservice v1beta1.metrics.k8s.io --show-managed-fields -o json |
  jq '{backend:.spec.service,managedBy:.metadata.labels["app.kubernetes.io/managed-by"],
       release:.metadata.annotations["meta.helm.sh/release-name"],
       namespace:.metadata.annotations["meta.helm.sh/release-namespace"],
       managers:[.metadata.managedFields[]?.manager] | unique}'
helm list -A
```

标签和注解提供安装线索，`managedFields` 说明字段管理情况，不能单独证明哪个系统仍在持续同步。结合后端 Service、Helm 实际发行记录、GitOps 声明和[平台上的已装组件](./01-ACK控制面节点池网络存储身份与升级.md)核对。这里使用 Helm 4，列表默认包含各状态，大集群仍需检查分页。查不到 Helm 记录还可能是上下文、权限、存储方式不同，或只用了 Helm 渲染模板。

| [ACK 报错](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/support/component-troubleshooting) | 到自建环境先判断什么 |
|---|---|
| `ResourceExists` | 旧对象归属及使用者，是否与目标安装器冲突 |
| `ReleaseNameInUse` | 该命名空间的 Release 历史、挂起的操作和实际资源；不能只查 Pod |
| `WaitForAddonReadyTimeout` | 已创建了什么，阻塞在调度、镜像、探针还是依赖服务 |
| `FailedCallingWebhook` | 报错中的具体调用、后端和信任链，是否要求尚未启动的服务先批准自己的发布 |

迁移时先确认是否支持原地接管。不支持时要为旧入口保留恢复方案，验证替代后端、切换登记并确认只有一个期望配置来源。直接改 Helm 归属注解不等于旧管理者停止写入。

### 3.6 卸载的是组件、业务实例，还是云资源

换成管理外部数据库的 Operator。假设用户要保留数据，只更换控制器。先把以下问题逐个回答：

1. **保留什么？** 分开列出 CRD、业务 CR、子资源、外部资产及可恢复的备份。业务 CR 与真实数据库不是同一份数据；删除 CRD 会删除该类型的 CR。
2. **谁还依赖旧进程？** 检查是否兼任版本转换、准入服务或终结器的执行者。若旧数据需要它转换，停止它可能连读取都受影响。若有正在删除的实例，要先确认清理责任交接。
3. **谁有权清理？** [ACK 卸载接口](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/developer-reference/api-cs-2015-12-15-uninstallclusteraddons)中的 `cleanup_cloud_resources` 表示是否清理相关云资源。要按具体组件确认资源范围和保留策略。它不是 Kubernetes 通用字段，也不能代替应用备份或 CR 的删除策略。
4. **切换后怎么验证？** 新进程应识别原对象 UID 和外部实例标识，能读取历史对象、正确上报状态、不重复创建。用隔离样本验证后续变更和删除，再按产品支持的流程退役原管理者。

若目的变为彻底退役，清理顺序就不同：先按保留约定让仍在工作的控制器完成业务实例清理，再核实[终结器与外部资源](../../../kubernetes/extensions/01-api-operators/05-控制器与Operator模式.md)。不要把卸载控制器当作删除数据库的替代操作。

## 4. 换运行环境时，最容易漏掉哪一层

| 现象 | 要复核的依赖 |
|---|---|
| Windows 服务没有可用节点 | [操作系统、镜像构建和插件](../../../kubernetes/operations/cluster/13-Windows与Linux混合集群.md)，不能仅复制 Deployment |
| 迁移后能读到加密权重，却解不开 | [证明与密钥交付](../../../../sre/security/08-Confidential-GPU可信执行环境与模型保护.md)，服务账号授权不能替代运行环境证明 |
| 托管巡检报告说节点异常 | [按时间和 UID 复核诊断](../../../kubernetes/operations/cluster/08-Kubernetes常见故障分层定位与只读取证.md)，区分并发现象和请求失败原因 |

### 4.1 GPU 可见，为什么图形应用还是黑屏

以 [Linux 图形应用](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/best-practice-for-linux-graphics-applications)中的 X11 为例。画窗口的程序叫 X Client；管理显示、窗口和输入事件的是 X Server。若另有远程桌面网关，它还要把会话中的画面送给浏览器，并将键鼠事件送回。GPU 计算、图形渲染、显示服务、会话传输可以在不同环节失败。

以下是在已授权的同一图形会话内读取状态的示例，工具依赖镜像，不适用于纯 Wayland 会话：

```bash
printenv DISPLAY
xdpyinfo | head -n 4
glxinfo -B
```

若 `DISPLAY=:1`，只说明程序会尝试连接本机编号 1 的显示服务。`xdpyinfo` 无法打开显示时，先查服务是否启动、套接字是否在同一命名空间可见以及会话授权。若能连接但渲染器是 `llvmpipe`，该次 OpenGL 查询走的是软件渲染，继续核对图形用户态库、设备权限和渲染上下文。若会话内画面正常，用户端黑屏，才查转发进程、认证、连接超时和入口协议。

不要为排障关闭显示访问控制或把宿主桌面套接字无差别共享给所有租户。按会话分离身份和授权，退出后回收会话；若业务只需离线生成图片，可先评估无窗口渲染是否足够。

### 4.2 可以提交 Workflow，为什么计算完成却没有回传结果

把 [ACK 工作流组件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/component-installation) 换成社区版，不应仅比较界面。先确认 API、负责目标命名空间的控制器、CLI 连接方式和日志指标后端。只有 CRD 时，服务器可能接受 Workflow 却没人创建 Pod；不再有厂商增强的指标入口，也不代表工作流停止。

沿用[三分片报表](../../../../automation/workflows/argo-workflows/03-Template-Steps-DAG与数据依赖.md)，假设文件名为 `report.yaml`，目标为 `batch`：

```bash
kubectl api-resources --api-group=argoproj.io
kubectl auth can-i create workflows.argoproj.io -n batch
argo lint report.yaml
argo list -n batch
argo get report-abc -n batch
kubectl get workflows.argoproj.io report-abc -n batch -o json | jq '
  {uid:.metadata.uid, account:.spec.serviceAccountName, phase:.status.phase}'
```

名称换成列表里的实际实例。`argo submit report.yaml -n batch` 才会提交新执行；使用 `generateName` 时重复提交可产生新实例，不应用提交来测试权限。CLI 通过 Argo Server 时，其认证和授权路径也可能不同于当前 kubectl 身份。

| 谁在发请求 | 需要验证的动作 | 缺失时常见现象 |
|---|---|---|
| 提交者 | 在目标命名空间创建允许的 Workflow | 对象未写入或入口返回拒绝 |
| Workflow 控制器 | 监听该范围，读取模板、创建 Pod、更新状态 | 对象存在，节点不推进或报创建失败 |
| Pod 中的执行器 | 以该 Pod 的服务账号上报任务结果 | main 已退出，执行器写回失败 |
| 制品访问身份 | 读取输入、写入目标仓库的指定路径 | 输出上传失败，Kubernetes 权限检查仍可能通过 |

具备身份模拟权限的管理员可按最终 Pod 上的服务账号检查。这里的 `report-runner` 必须在目标命名空间存在：

```bash
kubectl auth can-i create workflowtaskresults.argoproj.io -n batch \
  --as=system:serviceaccount:batch:report-runner
kubectl auth can-i patch workflowtaskresults.argoproj.io -n batch \
  --as=system:serviceaccount:batch:report-runner
```

若分别返回 `yes`、`no`，说明该身份创建和更新结果的权限不同。再找对应的执行器拒绝日志，按[执行器最小权限](https://argo-workflows.readthedocs.io/en/latest/workflow-rbac/)核对 Role 和 RoleBinding。若报错说当前调用人不能模拟身份，则尚未得到目标账号的授权结论。不要把全局管理员权限给默认账号。

对照 [创建与查看任务](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/create-a-workflow)、[指定命名空间的授权](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/submit-a-workflow-to-a-specific-namespace) 和[归档与日志](../../../../automation/workflows/argo-workflows/08-Archive指标日志与故障排查.md)。

### 4.3 控制台有日志，自建集群为什么只能看到最近几行

先分清两次读取。`kubectl logs` 通常经 API Server、kubelet 读取节点上的容器日志；历史检索依赖独立采集和持久化。把 [ACK 日志管理](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/log-management-2/) 拆开后，迁移时应逐段验证：

```text
应用 stdout / stderr → 运行时日志文件 → 节点采集器 → 解析与过滤 → 后端索引 → 查询
应用自写文件        → 可读取的目录或共享卷 ──────────┘
Kubernetes 事件     → 事件监听与转发 → 事件后端（另一路）
```

在 [ACK DaemonSet 采集方式](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/collect-text-logs-from-ack-clusters-using-daemonset-deployed-logtail-agents) 中，先确认具体集群装的是 LoongCollector 还是其他采集器。自建时可用已部署的节点日志代理替代，不能假设它会自动发现容器里任意目录。假设 `engine` 把访问记录写到文件，只把启动信息写到标准输出，`kubectl logs` 只有启动信息是合理的。

```bash
kubectl get pod inference-0 -n demo -o wide
kubectl logs inference-0 -n demo -c engine --since=10m --tail=100 --timestamps
kubectl get daemonsets -n observability
kubectl get pods -n observability --field-selector spec.nodeName=worker-b -o wide
```

这里 `observability` 和 `worker-b` 是示例，替换为实际采集器所在命名空间与业务节点。若应用近期日志有请求 ID，后端却搜不到，依次确认该节点有采集实例、输入规则命中容器和流、解析未丢弃、输出无持续重试、查询时间及租户正确。若当前实例没有而后端有，比较 Pod UID、容器 ID、轮转和两边保留期。不要以为延长后端保留期可以恢复根本没采集的数据。

### 4.4 从图表回到原始证据

一次 02:04 的重启，02:10 才打开面板。依次找事件中对应的 UID 和首末时间、上一个容器的退出状态、同一节点的压力曲线及请求路径。若只有一张当前用量图，就不能推断当时的峰值。把“哪个容器、哪个节点、哪个时间窗”保留下来，比在新平台重画相同颜色的图更有用。

- 事件次数与重启次数不同：[按 UID 读事件](../../../kubernetes/commands/02-kubectl资源查询与事件诊断.md)。
- 面板内存低但出现过 OOM：[工作集、压力与内存上限](../../../kubernetes/pods-workloads/11-节点压力驱逐与OOM辨别.md)。
- 诊断通过但仍有请求失败：[复核节点和入口诊断](../../../kubernetes/operations/cluster/08-Kubernetes常见故障分层定位与只读取证.md)。
- 服务刚重启，想找上一轮日志：[日志、临时容器与副本](../../../kubernetes/commands/04-kubectl-Pod调试与现场取证.md)。

### 4.5 库存显示有货，为什么任务还在等

假设同一个池有小、大两种规格，分别是 8 核 64 GiB 和 32 核 128 GiB。任务请求 12 核 40 GiB，且只能在 B 区运行。忽略其余约束，小规格根本放不下；大规格在 A 区有货也无济于事。

这里有两个不同的问题。ACK 的节点自动伸缩 FAQ 说明，混合规格时该组件按各资源维度取小值估算，这个池按 8 核判断就可能不触发。即时弹性的 FAQ 则说明会结合库存和请求筛选候选。在这个例子里，即使识别出大规格，也得确认 **B 区的大规格**。这是两种方案的对照，不是在同一集群叠加它们，也不能把取小值当成所有上游 provider 的实现。

在已启用 ACK 节点即时弹性、组件支持库存健康度功能的环境中，按节点池 ID 查对应 ConfigMap。该功能文档列出的起始组件版本是 `v0.2.1`。下面只取状态，不导出命名空间里的其他配置。

```bash
pool_id='replace-with-node-pool-id'
kubectl -n kube-system get configmap "${pool_id}-inventory-status" -o json | jq '
  .data.status | fromjson |
  {phase:.Phase, changed:.LastTransitionTime,
   rows:[.SupplySeqs[]? | [.Zone,.InstanceType,.State]], conditions:.Conditions}'
kubectl get events -A --field-selector reason=InstanceInventoryStatusChanged
```

`data.status` 是一段 JSON 字符串，要再解析一次。示意摘录：

```text
zone-a   large   WithStock
zone-b   small   WithStock
zone-b   large   WithoutStock
```

读每一行，再与 Pod 要求求交，不能只读汇总 `Phase`。`LastTransitionTime` 是状态转换时间，不等于最近一次采样时间。即使最后一行也变成 `WithStock`，仍需验证申请时的配额、交换机地址和活动结果；库存不是给这个任务锁定的机器。找不到对象时先查集群方案、组件版本、池 ID 与读取权限。

迁到自建环境不需要复刻这个 ConfigMap。云上找伸缩组活动或资源申请的失败原因；裸金属则看符合型号、机架、网络和健康条件的待分配主机，再对照装机任务与引导日志。两边都要记录“符合条件的可供应量”，而不是“所有剩余机器数”。

### 4.6 一次扩四十台，为什么只多出八个后端

假设每台只放一份服务，扩容前没有在途节点。把同一批申请按实例 ID、Node UID、Pod UID 关联。下面按**截至当时已通过该阶段**计数，每个对象只算一次。

| 阶段 | 数量 | 和上一阶段之间尚未通过的对象 |
|---|---:|---|
| 已请求 | 40 | 先区分期望增量和已发出的申请 |
| 有实例 | 36 | 4：看供应活动和申请失败原因 |
| 已注册 | 34 | 2：看引导、认证和 API 连通 |
| Node Ready | 32 | 2：看 kubelet、运行时和网络 |
| 设备已上报 | 32 | 0：此时不优先调查卡注册 |
| 新 Pod 已绑定 | 30 | 2：看调度队列、约束和剩余请求 |
| 新端点已就绪 | 8 | 22：先分解镜像、挂载、启动探针、应用预热和端点发布 |

最大的差值在绑定之后，不能反推为“云上缺 32 台”。若 22 份都在拉同一个 10 GiB 的冷镜像，且共用的有效出口只有 2 GiB/s、无缓存复用，单传输就至少要 `22 × 10 / 2 = 110` 秒。若实际上大量时间卡在创建或绑定之前，则改查 API 限流、Webhook 延迟和调度吞吐。用相同观察窗口比较小批与大批的阶段耗时，别用单台耗时乘 40 预测整批。

真实系统有重试、替换和一机多 Pod，不能直接拿全局总数相减。先从一条慢请求追到具体后端，再沿[节点供给时间线](../../../kubernetes/operations/cluster/09-节点池与自动扩缩容.md)找同批对照。

[自动伸缩 FAQ](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/faq-about-node-auto-scaling) · [即时弹性 FAQ](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/faq-about-node-instant-scaling) · [库存健康度](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/view-the-status-of-node-instant-elastic) · [大规模集群注意事项](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/suggestions-on-how-to-work-with-large-ack-pro-clusters)

## 5. Knative 服务迁过去了，首个请求为什么还是失败

### 5.1 同名的 Service，哪些交给社区组件就能继续工作

把 ACK 上的 `quote` 服务迁到自建集群，先把声明分成三类：社区 API 字段、依赖已安装实现的配置、仅由原平台组件识别的注解。Kubernetes 接受一个注解，只说明元数据保存成功，不说明有人执行它。

```bash
kubectl -n demo get services.serving.knative.dev quote -o json | jq '
  {name:.metadata.name,
   serviceKeys:(.metadata.annotations // {} | keys),
   revisionKeys:(.spec.template.metadata.annotations // {} | keys),
   traffic:.status.traffic, url:.status.url}'
kubectl -n knative-serving get deploy,svc
kubectl api-resources --api-group=serving.knative.dev
```

| 原环境的可见效果 | 迁移后检查 | 不能只复制什么 |
|---|---|---|
| 模板变化后生成新 Revision | Serving 控制器、准入组件、Configuration 状态 | 仅复制 CRD 或派生 Deployment |
| 主地址按比例分流 | 目标网络适配器、实际入口规则、版本响应记录 | 把原集群生成的版本名写死，或只看控制台权重 |
| 事件到来唤醒处理器 | Source、Broker 实现、Trigger 与接收端的伸缩路径 | 把云事件源身份和接入地址当成通用配置 |
| 面板展示延迟和并发 | 同一 Revision、时间窗、采集端点和请求口径 | 图表名称与旧查询表达式 |

先建立新旧制品与实际 Revision 的映射，再按[预览、灰度和回退](../../../serverless-edge/serverless/03-Knative-Serving.md)验证。不能把原集群 `status` 一并当作目标配置。

### 5.2 入口能访问，为什么只有旧路径返回 404

假设原地址为 `https://quote.example.com/api/version`，应用只实现 `/version`。原入口先按域名和 `/api` 匹配，再去掉前缀。ACK 的 `knative.aliyun.com/serving-ingress` 可以表达指定域名和路径；匹配前缀与改写路径是两项能力，仍需单独检查网关改写规则。

在 ACK 中先辨认是 ALB、ASM 还是 Kourier。以手册中的两条 HTTPS 路径为例，ALB 需查监听器与 AlbConfig 证书设置，Kourier 的示例则使用证书 Secret 和 DomainMapping。迁移到社区环境时，逐项找出负责 TLS 终止、按域名选路、路径转换与后端转发的组件，不要求复刻原网关。

- 握手阶段失败：先查 SNI、证书与实际监听地址，不要先改路径。
- 网关返回 404，应用无对应记录：对照主机名、入口规则与控制器生效状态。
- 应用实际收到 `/api/version` 并返回 404：主机名已命中，接下来验证原来的前缀改写是否还存在。

### 5.3 都写了最小副本，为什么首条请求速度不同

ACK 的保留实例属于额外能力。按其文档，启用了 `knative.aliyun.com/reserve-instance` 的服务可在低流量期间由较小规格的实例承接最初请求，再交给常规实例。社区 `min-scale: "1"` 只要求该 Revision 的副本数下限，不会自动生成另一份小规格模板，也不保证故障期间始终有一份健康后端。

给出三份不同的验收题：

1. **低频且随机**：每次静默期后只来一条。测首个有效响应，确认靠的是保留实例、普通常驻副本，还是请求到达后才初始化。
2. **每天固定突增**：假设 09:00 需要十份可用容量，交付需 6 分钟、误差 2 分钟，就从 08:52 倒推准备。ACK 可检查 AHPA 定时或预测配置；社区侧先明确谁负责提前调整容量、何时恢复、是否与现有伸缩器竞争。
3. **瞬时二十个请求**：一份热副本若最多同时处理两条，另外十八条仍要等或由新增容量接手。比较各版并发、实际就绪容量和 P99，验证的是整波流量，不是单次探测成功。

若服务依赖 GPU，还要验证较小规格是否具备所需的设备、显存和模型文件。只保留一个不能真正执行推理的进程没有意义，参见[模型加载与冷启动](../../../../ai-systems/inference/kserve/02-Standard-Knative-Storage-Initializer-ModelMesh与部署模式.md)。

[平台差异](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/comparison-between-alibaba-cloud-knative-and-open-source-knative) · [网关](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/comparison-between-kourier-and-alb-ingresses/) · [域名与路径](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/set-a-custom-domain-name-for-knative-serving) · [HTTPS](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-access-over-https) · [保留实例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/reserved-instances) · [AHPA](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/knative-combined-with-ahpa-to-realize-timing-elasticity-based-on) · [监控口径](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/view-the-knative-dashboard-in-prometheus-service-1)

## 6. 服务入网格以后，哪些能力还要单独验证

[ACK 接入 ASM](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/asm-overview/)把 Kubernetes 数据面和托管网格控制面连在一起。自建环境也要问清楚四件事：谁看得到服务，谁生成代理配置，谁真正转发，谁消费指标。以下讨论 Sidecar 模式，不假设云上实现和社区版的开关完全相同。

### 6.1 同一个命名空间，为什么能查到 Pod 却查不到路由

先确认当前 API 入口，而不是立即重装 CRD：

```bash
kubectl config current-context
kubectl api-resources --api-group=networking.istio.io
kubectl api-resources --api-group=gateway.networking.k8s.io
kubectl -n catalog get svc price
kubectl -n catalog get pods -l app=price -o wide
```

区分三种结果：没有该类 API、账号没有读权限、能访问但在当前命名空间没有对象。ASM 可按配置开放[通过数据面 KubeAPI 访问控制面资源](https://help.aliyun.com/zh/asm/sidecar/access-istio-resources-via-kubeapi-of-data-plane-cluster)；即便可以从数据面读取，也不能推断这些对象归当前应用集群独占。多集群共享控制面时，要确认同名策略的实际作用范围。不要把控制面资源的属主引用指向另一个 API 中的业务对象。

自建单集群 Istio 往往能在同一个上下文里看到两类对象。迁移时应核对控制面选中的服务、源代理收到的路由、目标实例与调用身份，不要依赖同名的控制台开关。特别是 `Gateway` 要写清 API 组。见[配置作用域](../../../service-mesh/istio/02-traffic/05-VirtualService-DestinationRule-Gateway-API-ServiceEntry与作用域.md)、[工作负载证书](../../../service-mesh/istio/03-security-observability/08-SPIFFE身份-证书签发-mTLS-PeerAuthentication与DestinationRule.md)和[请求授权](../../../service-mesh/istio/03-security-observability/09-RequestAuthentication-AuthorizationPolicy-JWT与外部授权.md)。

### 6.2 普通节点能灰度，虚拟节点上的副本为什么不行

[ACK 虚拟节点上的 ECI Pod 接入网格](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-asm-to-manage-applications-in-eci-pods-running-on-virtual-nodes-of-ack-clusters)要同时满足虚拟节点运行条件和网格注入条件。前者决定 Pod 在哪里运行，后者决定 Pod 创建时是否有代理。比较两个实际 Pod，不只看 Deployment。

```bash
kubectl -n catalog get pods -l app=price -o json |
  jq -r '.items[] | [.metadata.name,.spec.nodeName,.spec.serviceAccountName,([.spec.containers[]?.name,.spec.initContainers[]?.name] | join(","))] | @tsv'
kubectl get namespace catalog --show-labels
kubectl -n catalog get endpointslice -l kubernetes.io/service-name=price
```

观察是否有预期代理、Pod 创建时间是否早于注入配置、代理是否就绪、流量是否真的被捕获。不要仅凭容器个数判断；原生 Sidecar 也可能出现在 `initContainers`。已有代理时继续对照修订版本、版本标签、目标端口与证书。若只有虚拟节点副本缺少宿主机上的采集记录，也不能直接推断它没处理请求。对照[注入与接管](../../../service-mesh/istio/01-architecture-install/04-Sidecar注入-iptables-CNI-Ambient-ztunnel与Waypoint.md)和[灰度子集排障](../../../service-mesh/istio/04-production/15-跨命名空间请求逐跳排障.md)。

### 6.3 仪表盘有请求量，为什么 HPA 还显示未知

沿[使用 ASM 指标伸缩工作负载](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/implement-auto-scaling-for-workloads-by-using-asm-metrics)的示例，把服务端请求速率当作外部指标。假设目标 Deployment 是 `catalog/price`，先在 Prometheus 验证当前标签确实能选中这组 Pod。

```promql
sum(rate(istio_requests_total{
  reporter="destination",
  destination_workload_namespace="catalog",
  destination_workload="price"
}[1m]))
```

```text
目标代理 → Prometheus → 指标适配器 → external.metrics.k8s.io → HPA → Deployment
                   ↘ Grafana
```

图表查到 87 次/秒，证明左侧有数据。HPA 还要通过聚合 API 读到这个指标的值、时间戳和标签。以下针对已使用该示例适配器及选择器的环境；不要把示例的指标名当作 Kubernetes 内置指标。

```bash
kubectl get apiservice v1beta1.external.metrics.k8s.io
kubectl get --raw /apis/external.metrics.k8s.io/v1beta1
kubectl get --raw '/apis/external.metrics.k8s.io/v1beta1/namespaces/catalog/prometheus-query?labelSelector=query-name%3Dprocessed-requests-per-second'
kubectl -n catalog describe hpa price
```

- API 不可用：检查聚合层到适配器的服务、证书和就绪状态；返回 Forbidden 还要分清是查询者还是控制器没有权限。
- API 正常但查不到值：对照外部指标名、选择器、PromQL 与采集时间窗。示例中的查询注解是适配器约定，换实现后要重新映射。
- 拿到值仍没扩：对比 HPA 当前值、目标类型、最大副本数、容差、稳定窗口和事件；若期望数已经改变而就绪数没动，转查调度与应用启动。

若返回的是整个 Deployment 的总速率，`AverageValue` 目标为每副本 10 次/秒，忽略边界和稳定策略，期望是 `ceil(87 / 10) = 9`。若提前除以副本数再交给同样的配置，就重复平均了。两个版本若由不同 Deployment 管理，不能把整个 Service 的总量分别交给两组；若调用在源端就失败，服务端计数还可能低估需求。见 [ExternalMetricValue](https://kubernetes.io/docs/reference/external-api/external-metrics.v1beta1/)与[两侧的指标口径](../../../service-mesh/istio/03-security-observability/10-Metrics-Access-Log-Trace-Telemetry-Prometheus-Grafana与Kiali.md)。

### 6.4 扩到多个集群后如何分开验收

[先查注册集群和多集群入口](../../../service-mesh/istio/04-production/12-多集群-多网络-East-West-Gateway-服务发现与故障域.md)：能列出 Pod、能同步代理配置、能访问远端地址、故障时能扛住负载是四个独立结论。若入口使用 gRPC，按[入口协议与方法路由](../../../service-mesh/istio/02-traffic/07-Ingress-Egress-Gateway-外部服务与出口控制.md)分别检查客户端连接、代理上游 HTTP/2、实际版本和 RPC 返回状态。

## 7. GPU 节点已经就绪，为什么服务还是用不上卡

[ACK 异构计算目录](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/overview-5/)里的节点、调度和监控由不同组件负责。自建集群没有同名按钮，但每一步都有可以核对的对象。先区分三种情况：节点未发布预期资源、需求与设备不匹配、容器交付或计算失败。

### 7.1 新节点是 Ready，资源键却没有出现

沿[添加 GPU 节点](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/add-gpu-accelerated-nodes-to-a-cluster)的过程，先把期望节点池和实际节点对应起来。`Ready` 只表示节点就绪条件，不是 GPU 验收结果。以下仅从已有授权的上下文查看示例节点。

```bash
node=gpu-a
kubectl get node "$node" -o json | jq '{
  runtime:.status.nodeInfo.containerRuntimeVersion,
  kernel:.status.nodeInfo.kernelVersion,
  mode:.metadata.labels["ack.node.gpu.schedule"],
  gpu:(.status.allocatable | with_entries(select(.key | test("gpu|mig";"i"))))
}'
kubectl get pods -A --field-selector "spec.nodeName=$node" -o wide
kubectl get deviceclasses
kubectl get resourceslices
```

最后两条针对支持 DRA 的集群。存在对象不代表本节点使用 DRA，资源名过滤也可能漏掉自定义名称。先和同池已验收节点对比实例类型、系统镜像、内核、驱动来源、插件实例和实际资源键，再决定去哪里查。

| 示例现场 | 先查什么 | 避免的误判 |
| --- | --- | --- |
| 新节点没有对应插件 Pod，同池旧节点有 | DaemonSet 选择器、污点容忍、镜像与初始化事件 | 把新节点的 Ready 当成组件已部署 |
| 主机能列卡，插件也在，但普通整卡资源缺失 | 有无其他模式的发布者；旧插件是否在 kubelet 重启后重新注册 | 不看模式就再装一套插件 |
| Pod 查到 `aliyun.com/gpu-mem` | 按[显存与算力计量](../../../../gpu/cluster/sharing/12-ACK共享GPU与cGPU显存计量和选卡.md)检查最小单位和单卡余量 | 把 96 读成 96 张卡 |
| 只有 Claim 和结构化库存 | 按[DRA 的设备归属](../../../../gpu/cluster/dra/02-DRA%20集群安装与设备分配实践（v1.34+）.md)反查真实分配与 Prepare | 等待一定不会出现的传统资源名 |

### 7.2 节点诊断没有异常，任务仍然失败

[ACK 节点级 GPU 诊断](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-node-diagnosis-to-self-troubleshoot-gpu-node-problems)可以给出管理命令和 Xid 线索。报告是有时间范围的快照。将以下四份记录放到同一时间轴，而非只看结论颜色。下面是一组推演，不是线上故障记录。

```text
09:41  gpu-a  主机驱动可列出四个 UUID，本次检查未见 Xid
09:42  gpu-a  新 Pod 已绑定，节点侧已选中一个设备
09:43  gpu-a  容器创建事件：无法解析指定的 CDI 设备
09:44  gpu-b  同镜像、同请求的新 Pod 已能进行计算
```

首先对照失败容器的设备名、两台机器的运行时版本、CDI 发现目录与实际规范。此时证据指向**节点交付差异**，还不能认定是硬件坏了或驱动必须升级。反过来，若故障窗出现 Xid，先把它对应到设备总线地址、UUID 和当时的进程。只有同卡多个任务同时出错，才有更强的设备侧线索；也要排除同一应用缺陷。

| 需要保留的能力 | 自建后由谁接手 |
| --- | --- |
| 驱动与设备发现 | 明确由主机镜像或 Operator 管理驱动；核对[节点注册](../../../../gpu/cluster/device-management/01-Kubernetes%20如何识别和管理%20GPU.md)与[运行时交付](../../../../gpu/cluster/device-management/03-Pod如何使用上GPU：Device%20Plugin与Container%20Toolkit.md) |
| 选卡与节点准入 | 核对[GPU 互联与 NUMA 联合放置](../../../../gpu/cluster/scheduling/12-GPU%20集群拓扑感知调度.md)，不能直接复制云端注解 |
| 设备健康与应用表现 | 对照[容器与进程映射](../../../../gpu/cluster/device-management/10-kubelet设备分配检查点与进程对账.md)、[卡级与容器级指标](../../../../gpu/cluster/governance/07-GPU分配率活跃率SM利用率与有效利用率.md)，再看模型实际完成的请求 |

验收时沿同一 Pod UID、容器 ID 和设备标识追踪。节点能列卡、容器能枚举、框架能算、模型能服务是四个独立结论。若更换了 Pod 或节点，需要记录新旧对象，不能用另一个副本的成功覆盖原始失败。

## 8. 从云端迁移训练网络，怎样证明通信路径没有变

**先看节点是什么，再看 YAML 写了什么。** [弹性 RDMA](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/erdma/) 使用支持该能力的实例与弹性 RDMA 网卡（ERI），复用 VPC 网络；[灵骏节点池](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/lingjun-node-pools/)则要核对计算网络、物理网卡与设备插件模式。两者都提供 RDMA 能力，但不是同一套驱动和接线。把训练镜像迁过来不会让普通云网卡获得 RDMA 能力。

### 8.1 同一份清单换到另一类节点，为什么一直等设备

```bash
kubectl get node gpu-a -o jsonpath='{.status.allocatable}{"\n"}'
kubectl -n train get pod worker-0 -o jsonpath='{.spec.hostNetwork}{"\n"}{range .spec.containers[*]}{.name}{" "}{.resources.limits}{"\n"}{end}'
kubectl -n train describe pod worker-0
```

假设节点只上报 `aliyun/erdma`，Pod 仍请求 `rdma/hca`。调度器按资源键比较，不会推断两者都是高速网络。若事件为 `Insufficient rdma/hca`，先确认是选错节点池、插件尚未注册还是额度已满；即便改用实际资源名，用户态库和网络配置仍要分别验收。

| 对照项 | eRDMA 节点 | 灵骏节点 | 自建集群 |
| --- | --- | --- | --- |
| 网络前提 | 实例支持，ERI 已挂载并可由驱动识别 | 核对计算网络和物理 HCA | 确认原生 IB 或 RoCE、端口和交换网络 |
| 资源如何交付 | ACK eRDMA Controller；示例 `aliyun/erdma` | RDMA Device Plugin；默认 `rdma/hca` 可定制 | 查询实际插件和池配置，区分共享额度、整卡和 VF |
| 容器看到什么 | 检查 ERI 的用户态 provider、如 `erdma_0` 的设备 | 检查实际分到的 HCA、端口、GID 与接口 | 对照[设备和附加网络](../../../../networking/ai-fabric/production/01-Kubernetes-AI多网络架构.md)，不假定接口名 |
| 怎样证明被使用 | 业务连接状态或通信库日志，加 ERI 计数 | 跨机通道、对应 MLX5 端口增量 | 识别后端，核对两端口径及相同负载基线 |

### 8.2 eRDMA 网卡已经挂载，谁还在改它的配置

先对照 [ACK eRDMA 使用说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-erdma-in-ack-clusters)确认控制器是否就绪、节点驱动是否识别 ERI、应用是否申请了设备。如果同一节点还有 Terway，重点确认网卡归属：

```bash
kubectl -n ack-erdma-controller get pods -o wide
kubectl -n kube-system get configmap eni-config -o yaml
```

第二条仅适用于用该 ConfigMap 管理的 Terway 部署。将 [ENI 标签过滤条件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/configure-a-whitelist-for-an-eni) 与实际网卡标签逐个比对。过滤条件是“哪些网卡交给 Terway”，不是防火墙放行条件。若业务 ENI 没有命中，可能影响普通 Pod 地址分配；若 ERI 也被纳入管理，可能产生控制器冲突。把变更时间与地址、路由和控制器事件对齐，再判断冲突是否真的发生。自建环境同样要查是否有两个网络管理器操作同一接口。

### 8.3 普通应用连接成功，如何识别透明加速

有两条不同的验证路径。使用 verbs 的训练程序要能打开设备、加载 provider，再看跨机数据通道。使用 SMC-R 的应用仍然调用 Socket 接口，连接双方要能协商加速；仅一侧开启时，服务仍可能通过 TCP 正常响应。

在启用 SMC-R 并已安装 `smc-tools` 的环境，用 `smcss` 核对具体连接、对端和回退状态。按上面 ACK 文档所述的 ERI 与 SMC 组合，还应检查是否使用了不支持的 IPv6 地址。不能根据一次 HTTP 200、单端注解或 `/dev/infiniband` 目录，就断言透明加速已生效；SMC-R 连接成立也不能证明另一组 NCCL 进程采用了 GPU 显存直通。

### 8.4 同样请求一份，为什么一边能共享、一边独占

在[灵骏 RDMA 插件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/rdma-device-plugin/)中，共享和独占可使用同一个资源名。看到 `rdma/hca: 1` 还无法判断独占，需要回到节点池模式和插件上报。

| 节点模式 | 一份请求的含义 | 还需确认 |
| --- | --- | --- |
| [共享](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-rdma-shared-mode)，主机网络 | 逻辑名额，Pod 使用节点网络 | 无独立的 Pod 网络命名空间，核对端口冲突和节点地址 |
| 共享，非主机网络 | 逻辑名额，多个 Pod 借助各自的接口使用同一网卡 | [非主机网络条件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/ack-managed-cluster-pro-version-lingjun-node-uses-rdma)：计算网 IPv6 以及插件相应开关，不是只配一个双栈 Service |
| [独占](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-rdma-exclusive-mode)，非主机网络 | 按真实物理网卡分配，区别于自建场景中单独分配一个 VF | 同样核对计算网与开关，还要核实分配的 PCI 地址和 NUMA 信息 |

例如共享节点显示 `1k`，独占节点显示 `4`，不能说第一台网卡是第二台的 250 倍。前者是虚拟 ID 额度，后者才可能对应该机型的四张实卡。不要按数值猜模式，也不要在有存量作业占用时切换。独占模式可让拓扑管理器获得网卡位置，但仍要[逐进程核对 GPU 和 NIC](../../../../networking/ai-fabric/production/04-GPU-NIC与NUMA拓扑调度.md)。若只申请了一张卡却能打开全部设备，还要核查容器工具链是否在插件分配之外额外注入设备。

### 8.5 同一个镜像改成普通 Pod 后，为什么跨机初始化失败

以**灵骏 IPv6 计算网的 RoCEv2** 为例。先看本次训练日志的 `NCCL version`，再判定 Pod 网络模式，最后在该容器里核对[GID 的类型、接口和地址](../../../../networking/commands/05-rdma/28-ibv-devinfo与GID命令详解.md)。不能从镜像标签推断运行时最终加载的库。

[NVIDIA 通用说明](https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/troubleshooting/networking_troubleshooting.html)指出 NCCL 从 2.21 起有动态 GID 选择。[灵骏配置说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/nccl-training-rdma-env-config)进一步区分了容器里的设备视图：

- 主机网络下，从 2.21 起可按该 IPv6 方案指定 `NCCL_IB_ADDR_FAMILY=AF_INET6` 自动选取。
- 非主机网络下，文档给出的对应门槛是 2.26.2，旧版在容器的 sysfs 视图中可能选错。比如 2.24 在主机网络成功，换成普通 Pod 不能直接沿用这个结论。
- 不满足条件时，按对应版本的说明在启动时探测，或先在兼容环境验证升级。显式指定 `NCCL_IB_GID_INDEX` 会覆盖自动选择；迁移时检查旧配置有没有残留。子接口变化可能改变索引，多端口也未必共享同一个有效编号。

这不是所有 RoCE 网络都要选 IPv6 的理由。自建 IPv4 网络应以本端和对端实际地址为准。最后用[每个跨机方向的通道日志](../../../../networking/ai-fabric/production/07-训练网络全链路故障排查.md)、[两端口流量增量](../../../../networking/ai-fabric/production/05-AI网络可观测性指标体系.md)和同规模作业耗时交叉验证。

## 9. 训练任务中断后，迁到另一套集群还能接着算吗

从 [ACK 的 AI 任务目录](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/overview-of-ai-jobs/) 选一项分布式训练，先把“提交任务”和“执行训练”拆开。Arena 是提交与查询入口，控制器把作业变成 Pod，队列与调度器决定何时能运行，容器里的启动器创建进程，训练脚本负责保存和恢复进度。换集群时逐层核对这些结果，不能只移植一行提交命令。

### 9.1 申请两张卡，为什么只跑了一个进程

看 [Arena 单机示例](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/use-arena-to-submit-standalone-pytorch-training-jobs)时，先分清三个维度。`--gpus=2` 表示给每个训练副本请求两张 GPU；在每进程使用一卡的 DDP 配置中，还需要实际启动两个进程，如 `--nproc-per-node=2` 配合能消费该设置的启动器。若最终入口只是普通的单进程脚本，两张卡可见不等于两个本地 rank 已创建。

迁到自建环境时检查容器 GPU 资源请求、实际启动命令与 `LOCAL_WORLD_SIZE`。后者是该节点上由本次启动器管理的本地进程数，不是集群的卡数。不要在控制器已包装启动命令时又嵌套启动一层 `torchrun`。

### 9.2 两个 Worker 是两个 Pod，还是另加一个 Master

[多机 PyTorch 示例](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/use-arena-to-submit-distributed-pytorch-training-jobs) 的环境变量表演示了一个 Master 加两个 Worker 的布局；[eRDMA 示例](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/submit-a-pytorch-distributed-training-job-through-arena-and-enable-erdma-acceleration) 的参数说明则把 Master 计入 `--workers`。不能把不同段落的命令、角色表和输出拼成同一次执行。对具体版本先看帮助，再查生成对象和**训练子进程**的日志。

```bash
arena submit pytorch --help
arena get train-42 --type pytorchjob -n train
kubectl -n train get pytorchjobs.kubeflow.org train-42 -o yaml
kubectl -n train get pods -o wide
```

其他集群也可能没有 `PyTorchJob` 这个资源。先用 `kubectl api-resources` 核实类型；若是 Trainer V2，改沿[TrainJob 与 JobSet 的属主关系](../../../../ai-systems/training/kubeflow-trainer/01-TrainJob-TrainingRuntime-MLPolicy-JobSet与协调路径.md)查询。以下举例均为每个训练 Pod 两个进程，Master 也参与训练：

| 实际参与训练的角色 | 训练 Pod 数 | 预期进程组 |
| --- | ---: | ---: |
| Master 1，Worker 1 | 2 | 4 |
| Master 1，Worker 2 | 3 | 6 |

仅做启动、协调的 Launcher 不应计入训练进程。若 Operator 为启动器注入了 `PET_NNODES`，它说明启动配置；真正建立组后，还要在同一次会合内检查 `WORLD_SIZE`，并核对全体 `RANK` 是否唯一且连续。进程编号要按尝试分组，不能跨重启累计。

### 9.3 从普通多机切换到 eRDMA，为什么训练依旧很慢

[加速示例](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/submit-a-pytorch-distributed-training-job-through-arena-and-enable-erdma-acceleration) 用 `--device=aliyun/erdma=1` 给每个训练副本申请设备。若工单只写“换了加速实例”，比较两次运行时先固定进程总数、每进程批量和梯度累积次数。把每 Pod 两个进程改成一个再比较每秒样本数，已经同时改变了并行规模。

按第 8 节确认设备交付，再查跨机通信通道与对应端口的计数。若网络已正常，比较恢复期读取 Checkpoint 和预热结束后的稳定阶段。自建环境替换的是设备插件、网卡和地址配置，进程规模、消息量和证据要求不变。

### 9.4 资源能伸缩，训练就能自动续跑吗

[ACK 弹性训练示例](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/using-horovod-for-elastic-training-based-on-kubernetes) 以 Horovod 为例。假设初始 3 个 Worker，允许 2 到 4 个，每个 2 张卡、每卡一个进程。平台的副本范围是 2 到 4，启动器对应的进程范围才是 4 到 8，初始为 6。只把副本减到 2，启动器若仍固定要求 6 个进程，就没有完成弹性适配。

[Elastic Horovod](https://horovod.readthedocs.io/en/stable/elastic_include.html) 能在成员变化时协调状态，`state.commit()` 保留的是内存中的备份。还有合格成员时可利用这份状态；若全部节点消失，新任务不能依赖旧内存。它也不同于[torchrun 重建进程组](../../../../ai-systems/training/commands/01-torchrun命令详解.md)，两个框架的回调与恢复入口不可混用。

[实例回收场景](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/elastic-training-based-on-preemptive-instances)还需要应用响应通知。示例中的提前通知时长是特定条件，不是所有节点的保证。将发现通知、到达下一次安全更新边界、写入、提交和退出放在同一条时间线上；若来不及，就按[保存预算与持久卷](../../../../ai-systems/training/job-lifecycle/02-计划维护Checkpoint预算与安全退出.md)选择已有可验证版本。不能把示例里一个进程保存模型的做法直接套到必须全组参与的分片保存。

## 10. 迁移训练数据时，哪些组件可以不带走

假设旧集群使用 [ACK Fluid](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/overview-of-fluid/)，Pod 从 `/data/train` 读取预热好的文件。新集群只提供共享文件系统和 CSI，是否一定要先装相同的缓存引擎？先拆开四项要求。

| 旧环境中看到的东西 | 必须保留的行为 | 自建环境怎样核对 |
| --- | --- | --- |
| Dataset、源 PVC | 同一版本的目录视图、访问身份与只读边界 | 直接挂共享卷也可以；按[训练进程的路径与权限](../../../../storage/training-data-plane/01-训练数据从对象存储到GPU的一次完整路径.md)验证 |
| DataLoad、缓存 Worker | 允许的首次读取延迟与稳定阶段吞吐 | 先比较直读基线；不达标时再选择引擎或节点缓存 |
| 缓存亲和调度 | 更换节点后仍能组队且回源可控 | 比较实际 Pod 的亲和信息、可行节点与数据所在位置 |
| 引擎元数据、训练 Checkpoint | 可恢复的目录与已提交训练进度 | 分别验收，不能把缓存 Worker 的临时目录当恢复源 |

### 10.1 升级前能读，为什么升级后还要查新 Pod

参照 [ack-fluid 升级验证](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/install-and-update-ack-fluid)，旧 Pod 能继续读，可能只是沿用旧挂载。新 Pod 挂载旧 Dataset 则重新经过准入、卷交付和文件客户端。若只有新 Pod 失败，先对比注入结果和挂载事件；若两者都能读，核对同一个分片的摘要，再比较首次读取与稳定吞吐。已有数据集和新建数据集还可作为两组对照，辨别历史资源格式与当前控制器是否兼容。

迁移时应保留原始清单和后端数据，切换读路径前记录旧版本、卷拓扑与目标性能。自建集群若没有 Fluid CRD，不能只复制业务 YAML 里的 PVC 名字。详细过程见[从源 PVC 到缓存恢复](../../../../storage/training-data-plane/08-Fluid数据集编排预热与缓存故障定位.md)。

## 11. 批量启动时，原集群究竟帮你省了哪一步

假设源集群在三分钟内能拉起 20 个新副本。迁移时先确认原来的计时从哪一刻开始：是否已有预热节点，镜像是否已经转换成按需格式，是否统计到了第 20 个副本真正接流量？用[镜像启动时间线](../../../containers/images/05-从镜像拉取到容器启动与节点缓存.md)拆开后，再决定要移植哪些能力。

### 11.1 免密拉取省掉的是谁的工作

[同账号 ACR 免密组件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/non-secret-pulling-container-image)的示例中，组件获取临时仓库凭据，维护 Kubernetes Secret，关联到目标命名空间的 ServiceAccount 并定期更新。业务模板可以不手写账号密码；节点仍需要凭据。原来的命名空间叫 `demo`，新环境改为 `demo-green`，若组件管理范围没有变化，新的账号可能根本没被关联。

自建时可以选择控制器维护短期 Secret，也可在节点使用匹配的[kubelet 凭据插件](../../../kubernetes/security/identity/02-ServiceAccount.md)。它们是两条不同路径。验收应比较最终 Pod 的实际引用、凭据更新后的新拉取，以及新增节点能否从空缓存启动。只看运维人员已登录的客户端不足以验收。

### 11.2 跨账号能解析域名，却拿不到镜像

对照[跨账号拉取指南](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-secret-free-components-to-pull-images-across-accounts)，把出错节点到目标仓库的访问拆成三段：

1. **端点。** 比较同一仓库在源、目标节点解析出的地址，确认路由、私网连接与 TLS 主机名。应用容器里测试使用的解析器未必是运行时的。
2. **身份。** 确认做凭据交换的主体是谁，另一账号是否信任该主体，工作负载使用的账号是否落在组件生效范围。不要把业务容器成功调用对象存储当作仓库授权证据。
3. **内容。** 取令牌成功不代表允许拉取所有命名空间。若清单成功而大层超时，另查层下载的实际端点与出口路径；如果只有特定平台报错，回看多架构索引。

不要把网络放通、扩大授权和改镜像名合在一次变更里。一次只验证一个假设，留下仓库名、请求阶段、状态和时间，隐去凭据与签名参数。

### 11.3 配了镜像站，为什么还看得见对源站的请求

[ACK 的节点池 containerd 设置](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/customize-the-containerd-configurations-of-a-node-pool)可以管理 Registry Mirrors。对照 [containerd 的 hosts 配置](https://github.com/containerd/containerd/blob/main/docs/hosts.md)，要分清 `resolve` 和 `pull`：前者决定标签对应哪个摘要，后者获取内容。只允许镜像站提供内容时，标签解析仍可能访问可信上游。镜像站未命中或发生异常时，还要看实际回退配置。

例如一批节点访问镜像站成功，但请求 `:v7` 时仍在解析阶段超时。查运行时日志里的请求主机和清单路径，确认哪个端点提供解析、哪个端点提供层。迁移时还要核对证书信任、仓库前缀和路径重写；不能靠跳过 TLS 验证来判断内容可信。

层下载并发也在运行时配置范围内。对照[所用版本的配置说明](https://github.com/containerd/containerd/blob/main/docs/cri/config.md)，本地拉取路径与 Transfer Service 路径可能从不同插件读取 `max_concurrent_downloads`。先看节点实际版本和生效模式，再与 kubelet 发起的并行镜像数对照，不能按参数同名就认定行为相同。

### 11.4 P2P 分发能减少哪些流量

20 个新节点各缺同一份 6 GiB 内容。假设每台都直接从仓库下载，源端约需发送 120 GiB；若理想化地只有一个完整副本回源，其他节点通过同伴获得数据，源端可降到约 6 GiB，但节点之间仍需传输约 114 GiB。实际还要算重复回源、重试和拓扑限制。源端流量下降不代表整个集群传输量下降，机架出口和热点节点可能接替仓库成为瓶颈。

[ACK Edge 的 P2P 示例](https://help.aliyun.com/zh/ack/ack-edge/user-guide/use-p2p-acceleration-feature)还包含 Webhook 地址改写和拉取凭据适配。若刚启用后出现 `denied`，先比较 Deployment 模板与实际 Pod 中的主机名、端口和 Secret 引用，检查加速地址对应的凭据是否已产生。两项异步变更可能不同步。若模板已改写但同伴流量为零，则只能证明注入发生过，不能证明数据来自同伴。自建分发系统也应区分源站读取、同伴读取和失败回退。

### 11.5 按需加载把成本移到了什么时候

[ACK 的 DADI 按需加载](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/accelerate-container-startup-using-on-demand-container-image-loading)需要相应的镜像格式和节点支持。常规完整拉取先在本地准备文件系统，按需方式优先获取启动必需的内容，访问尚未就地可用的数据时再取。程序只读取大镜像中的小部分文件时收益较明显；若启动立即遍历所有文件或校验全部内容，省下的时间可能很少。

例如原来准备根文件系统用 50 秒，进程到首个正确响应再用 10 秒。替换后分别是 8 秒和 45 秒。拉取阶段省了 42 秒，但用户只少等了 7 秒。记录首次和重复请求延迟，还要考虑远端暂时不可用时未读过的文件能否访问。转换制品后重新确认摘要和签名绑定对象；迁移时保留可直接拉取的普通镜像作为兼容路径。

### 11.6 缓存命中后，还可能从仓库下载吗

[ACK ECS Pod 镜像缓存](https://help.aliyun.com/zh/ack/accelerating-pod-startup-by-using-image-caching-in-ack-clusters)的示例通过镜像快照准备缓存云盘。先核对集群、地域、平台与组件是否支持，文档列有开通和互斥限制。这和节点刚刚拉取过同一个镜像不是同一种命中。可先查询 Pod，下面只取相关字段：

```bash
kubectl -n demo get pod infer-2 -o json | jq '{
  enabled:.metadata.labels["alibabacloud.com/enable-image-cache"],
  matched:.metadata.annotations["image.alibabacloud.com/matched-image-caches"],
  claims:[.spec.volumes[]?.persistentVolumeClaim.claimName // empty],
  images:[.spec.containers[].image]
}'
```

`enabled` 是请求开启匹配，`matched` 是匹配结果，二者都不是“所有层已从本地读完”的计数器。即使挑选了缓存，云盘创建或挂载配额不足时仍可能回退仓库。查实际卷事件、缺失镜像和回源字节；同一节点的多个 Pod 还可能复用同一块缓存盘，不能按每个副本都挂一块来计算。

这条路径与[新节点的数据盘快照](../../../kubernetes/operations/cluster/09-节点池与自动扩缩容.md)不同，后者在节点创建时提供预置内容。使用[Knative 的弹性实例](../../../serverless-edge/serverless/08-从零副本到首个响应.md)时还要换成实际承载平台的配置。迁出 ACK 时，可以优先比较“普通节点直拉”和“新节点预置同一版本”两组数据，不要求自建平台也提供同名的 ImageCache 对象。

## 12. 迁出原集群，怎样保留外部服务认可的身份

### 12.1 迁移的是绑定关系，还是控制器的名字

有个容易漏掉的依赖：应用本身不调用云 API，但平台根据 Pod 上的声明维护公网绑定。先从[网络扩展控制器的能力与变更记录](https://help.aliyun.com/zh/ack/product-overview/ack-extend-network-controller)确认原来启用的子控制器和版本。导出一个 Deployment，既不会带走云侧地址，也不能保证新平台有人处理原注解。

| 原来的要求 | 迁到自建环境需要落实的能力 | 验收证据 |
| --- | --- | --- |
| 所有副本访问合作方时地址一致 | 受控出口、明确路由、可切换的地址或预先认可的地址集合 | 每个子网新建连接在对方策略入口的源地址 |
| 每个租户必须可区分 | 按租户选择网关或地址池，防止上游再次合并 | 两个租户访问相同目标，对端实际判定不同 |
| 对方需要主动回调 | 单独设计负载均衡或入站端口映射 | 从回调入口到目标实例的监听、认证和响应记录 |

如果原公网地址无法在新网络使用，应先安排对端认可过渡地址集合，再分别确认新旧路径，最后退出旧地址。对端只允许单地址且地址不可迁移时，不能承诺两套环境直接并行切流；需要评估保留原出口作为中转的网络、容量和故障域代价。

### 12.2 旧控制器说迁移结束，为什么还要看新对象

以历史上的 [Terway EIP 管理权迁移](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/migrate-terway-eip-function-to-ack-extend-network-controller)为例，以下是复核旧环境证据的顺序，不是要求在新版本重新启用已移除的能力。

1. 原来确实启用了内置 EIP 且已有相关绑定，才需要考虑这条迁移路径。记录原 Pod、私网地址、EIP 和网卡的对应关系。
2. 旧组件报告 `eip migrate finished`，说明完成了它负责的阶段。逐个检查相同命名空间和名称的 PodEIP，不能用一行完成日志代替资源清点。
3. 新控制器接管后，读 `kubectl -n demo get podeip orders-0 -o yaml` 的 `status`，核对实际绑定和事件。对象存在但状态未更新时，先查控制器是否启用、是否有协调权限；状态存在还要与云端记录比对。
4. 在已有变更记录中对齐重建前后的 Pod UID、绑定目标与外部首跳日志。旧长连接仍通，只能证明旧路径还活着。验证新连接，并确认后续地址释放由谁负责。

可移植的核心是“期望身份 → 执行绑定的组件 → 实际转发表 → 外部观测”。换成[自管出口节点](../../../../networking/kubernetes/cni/04-Cilium.md)时，中间不一定有 PodEIP；对应证据变成选中的工作负载、网关映射和下一跳。连接高峰再用[端口与会话预算](../../../../networking/kubernetes/cni/06-Pod出站网络与固定出口排障.md)核对单一出口能承受的需求。

## 13. 控制面没有登录权限，怎么找到请求高峰的来源

### 13.1 先确认是 API 请求慢，还是对象迟迟没有生效

某次发布从 20 秒拖到 4 分钟。把发布记录里的“开始提交、收到 API 响应、看到新 Pod、首次就绪”四个时间点对齐。若 API 在 150 毫秒就返回成功，剩下的时间需要沿对象状态向后查，不能先归因于 API 排队。

用 [ACK Pro 控制面大盘](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/view-control-plane-component-dashboards-in-ack-pro-clusters/)时，按第一个变慢的阶段选择组件。迁到自建集群时，保留的是观测位置，不是面板名称。

| 第一个异常 | 对应组件证据 | 容易漏掉的反例 |
| --- | --- | --- |
| 发出请求很慢 | 客户端限速、发现、入口、TLS 和重试 | 本地还没发出的尝试没有服务端耗时 |
| API 已接收，返回很慢 | API Server 排队和执行、准入、存储调用 | 读命中缓存时未必有对应的 etcd Range |
| Deployment 已接受，副本迟迟不创建 | 控制器队列、错误、配额和对象事件 | 一次成功写入不等于所有控制器已处理 |
| Pod 已创建，迟迟没有节点 | Scheduler 队列、调度事件和资源约束 | 已经绑定、容器在下载镜像时不应再算调度等待 |

如果大盘没有对应序列，先确认产品形态、采集服务、目标实例和筛选条件。自建环境则检查采集权限、服务发现、重标记和抓取状态，见[控制面指标清单](../../../../sre/observability/kubernetes/11-Kubernetes控制面核心指标与告警.md)。

### 13.2 高频调用来自哪个控制器

在 [API Server 组件大盘](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/monitor-kube-apiserver)里，先筛 Verb、Resource 和相同时间范围，再看客户端维度。下面是一个虚构的 5 分钟窗口，假定采集结果确实有 `client` 标签：

```promql
topk(5,
  sum by (client, resource) (
    rate(apiserver_request_total{verb="LIST",resource="pods",client!=""}[5m])
  )
)
```

```text
客户端分组            LIST 次数/秒    同一窗口审计线索
inventory-controller      18         12 个刚启动的副本共用一个账号
status-board                3         查询限制在一个命名空间
```

18 次/秒约等于五分钟 5400 次 HTTP 请求。若每次完整同步都正好分 10 页，即便不考虑重试，也只相当于约 540 轮，不能说发生了 5400 次全量扫描。应核对分页、范围、选择器、返回规模和重连。若没有分页证据，这个换算只能是假设。

**移到自建环境后查询为空怎么办？** 原生指标不保证有云上扩展的 `client` 维度。先去掉这个条件，按实例、动词和资源定位高峰，再用[审计事件中的主体和客户端](../../../kubernetes/security/cluster/14-API审计与请求追溯.md)缩小范围。客户端名称不等于安全身份，共享账号也不等于同一进程。用发布记录和进程侧同步计数进一步区分，不把完整 URL、用户或请求 ID 填成常驻监控标签。

### 13.3 指标上有慢请求，为什么追踪里找不到

[ACK 控制面追踪说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/enable-tracing-for-control-plane-components)列出了适用的托管 Pro 集群版本和接入前提。按该路径，分别核对 `enableTrace`、`samplingRatePerMillion`、上报目标和查询时间。应用已经接入 OpenTelemetry，不代表控制面也会输出 Span。

若每百万次采 10000 次，名义概率为 1%。假设独立抽样且无额外丢弃，20 次同类慢请求全没抽到的概率约为 `0.99^20 ≈ 81.8%`。所以不能用“没有样本”排除慢调用。拿到样本时，先对齐入口和审计，再看准入、存储调用是否占了大部分墙钟时间。没有样本时，保留同窗的延迟桶、拒绝量、身份、请求范围以及正常对照组。

自建控制面使用[组件级追踪](https://kubernetes.io/docs/concepts/cluster-administration/system-traces/)时核对 API Server 实际加载的追踪配置、导出器和采集器。若只拿到汇总面板，能说“这些客户端与过载同时出现”，还不能说“某一个副本就是根因”。要验证措施是否有效，比较同规模发布前后的同步次数、派发速率、队列等待和首次就绪耗时。

## 14. 迁走的是工作负载，访问者的身份会一起迁走吗

### 14.1 同一个发布账号，两次拒绝发生在不同系统

假设旧集群中 CI 使用云角色登录，能查询一个指定 Deployment；服务启动后通过工作负载身份读取模型。迁移后，CI 返回 403；修好后容器启动，又收到对象存储的 AccessDenied。把两个错误按请求方向分开，才能确定需要迁移的东西。

| 原系统能力 | 换环境后重新确定的问题 | 最小验证 |
| --- | --- | --- |
| 管理接口分发连接配置 | 谁提供可信端点和 CA，构建容器能否到达 | 在相同网络环境下验证目标与服务端身份 |
| 云身份映射到集群用户和组 | 新集群采用 OIDC、客户端证书还是可信认证代理 | 对照有效主体、组和前缀，不照搬 RAM 标识 |
| Kubernetes 资源授权 | 旧绑定引用的主体是否仍会出现 | 具名 get 应允许，另一命名空间和不需要的动作应拒绝 |
| Pod 换取外部会话 | 外部服务是否信任新集群签发方，受众、账号及资源权限是否匹配 | 验证指定前缀读取、非授权范围拒绝及刷新后再次访问 |

第一次失败可用[自查 API](../../../kubernetes/commands/06-kubectl权限指标等待与原始API.md)区分身份错配和缺少授权；第二次应从[外部身份联邦](../../../kubernetes/security/identity/06-工作负载身份联邦与临时凭证.md)追到资源端，不应为此扩大发布账号权限。迁移前后的名字不必相同，**必要操作成功、不必要操作失败、能区分操作者**才是等价条件。

### 14.2 原平台有吊销按钮，自建集群要保留哪种能力

按[授权最佳实践](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/best-practices-of-authorization)梳理实际操作者与所需资源，再分别登记谁签发、有效多久、谁刷新、怎样停止新申请、已发凭据何时失效、最终由谁撤掉权限。[ACK 的证书型配置和 Webhook](./01-ACK控制面节点池网络存储身份与升级.md)不能共用一条退出结论。

举例：旧环境能吊销单份配置，新环境只用了上游 X.509 客户端认证。即使两边登录和日常授权测试都通过，若无法满足单个泄露凭据的失效时限，迁移仍有差距。可评估更短的证书有效期、独立主体隔离、能在线检查会话的认证入口及其缓存时间；同时评估该入口故障时谁还能恢复服务。不能把删除本地文件写成服务器已拒绝旧凭据。

## 15. 迁出 ACK，怎样保留 Pod 安全约束

### 15.1 先把规则名称翻译成可观察的行为

沿用[策略实例的只读根案例](./01-ACK控制面节点池网络存储身份与升级.md)。目标环境没有原平台的组件，若只给命名空间标记 Restricted，会漏掉什么？

| 要保持的行为 | 上游可选机制 | 验证时看什么 |
| --- | --- | --- |
| 拒绝普通业务直接挂载宿主目录 | PSA 的 Baseline 或 Restricted | 新 Pod 的卷类型及实际拒绝原因 |
| 根文件系统默认不能写 | 额外的声明式校验或策略引擎 | 省略和显式 false 都能识别，初始化容器也要检查 |
| 需要修改不合规的模板 | 修改清单生成逻辑，或另行评估变更型准入 | 最终提交的 Pod、字段来源与工作负载修订 |
| 发现策略生效前就存在的违规实例 | 独立盘点已存对象与控制器模板 | 零副本、定时任务、注入前后差异与历史盲区 |

原生 PSA 不自动给容器补安全字段。旧平台告警、PSA 的 warn、CEL 绑定的 Warn 和存量审计报告也不等价：要说清告警写到哪里、是否阻止本次请求，以及是否覆盖旧对象。

### 15.2 只读根规则怎样在 API Server 内表达

下面是 [ValidatingAdmissionPolicy](https://kubernetes.io/docs/reference/access-authn-authz/validating-admission-policy/) 的教学示例，仅观察带有 `rootfs-policy: observe` 标签的命名空间内普通 Linux Pod 的主资源创建请求。没有其他准入规则替它补字段。不涵盖既有实例更新、临时容器子资源或 Deployment 模板本身，不应当作原组件的完整等价替换。

```yaml
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicy
metadata:
  name: readonly-root.example.com
spec:
  failurePolicy: Fail
  matchConstraints:
    resourceRules:
      - apiGroups: [""]
        apiVersions: ["v1"]
        operations: ["CREATE"]
        resources: ["pods"]
  matchConditions:
    - name: linux-or-unspecified
      expression: "!has(object.spec.os) || object.spec.os.name == 'linux'"
  validations:
    - expression: >-
        object.spec.containers.all(c,
          has(c.securityContext) &&
          has(c.securityContext.readOnlyRootFilesystem) &&
          c.securityContext.readOnlyRootFilesystem == true)
      message: "业务容器需要显式启用只读根文件系统"
    - expression: >-
        !has(object.spec.initContainers) ||
        object.spec.initContainers.all(c,
          has(c.securityContext) &&
          has(c.securityContext.readOnlyRootFilesystem) &&
          c.securityContext.readOnlyRootFilesystem == true)
      message: "初始化容器和常驻初始化边车也需要只读根"
---
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata:
  name: observe-readonly-root
spec:
  policyName: readonly-root.example.com
  validationActions: [Warn, Audit]
  matchResources:
    namespaceSelector:
      matchLabels:
        rootfs-policy: observe
```

`all` 要求列表中每个容器都满足条件；`has` 先处理缺省字段。初始化容器列表可以不存在，但存在时不应漏查。未填写 OS 的 Pod 在这里按 Linux 处理；混合集群应先确认该假设。策略的 `failurePolicy` 是求值错误等情况的处理选择，正常计算出 false 时，本绑定只产生警告与审计注解。其他验证器仍可独立拒绝。

### 15.3 哪几种反例能说明迁移不完整

以下假设命名空间和创建操作都匹配。先看策略状态中的类型检查提示，再核对绑定、实际请求范围以及最终规约。表中是预期推演，不是已执行的集群测试。

| 输入 | 预期 | 说明 |
| --- | --- | --- |
| server 为 true，没有初始化容器 | 本策略不提示 | 不保证其他策略会放行 |
| server 为 true，prepare 没有 securityContext | 第二条校验提示 | 只检查主容器会漏掉 |
| server 的只读字段明确为 false | 第一条校验提示 | 只检查字段存在也不够 |
| 两者均为 true，但启动要写镜像里的目录 | 校验通过，应用可能失败 | 需要[独立可写卷和正确的文件权限](../../../kubernetes/security/cluster/15-安全上下文与容器进程权限.md) |
| 已运行 Pod 后续增加调试容器 | 本例不匹配 | [临时容器](https://kubernetes.io/docs/concepts/workloads/pods/ephemeral-containers/)走专用子资源，要另评估其更新操作和安全字段 |

从观察转向强制前，应补足期望的资源与动作范围，并将需要阻断的动作从 Warn 改为 Deny，可保留 Audit。迁移验收不止是看到一次拒绝，还要确认合规版本可以重新创建、扩容，模型加载和缓存写入正常，且能追到谁因哪条规则失败。

## 16. 仓库搬完了，谁来决定这份镜像可以上线

### 16.1 先画签名和验签的两条路径

假设原来使用 ACK 的[自动加签与验签](./01-ACK控制面节点池网络存储身份与升级.md)。迁移前先查签名以什么格式保存在什么地方、验证方用什么身份读取、哪些集群和命名空间执行哪些动作。迁移后只看到同名镜像和仓库中的“已签名”，仍然不能回答这些问题。

另一种可对照的实现是 [Notation 与 Ratify](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/use-notation-and-ratify-to-sign-and-verify-oci-artifacts)。把示例拆成三段，就能分清哪些设计可以迁移：

1. **发布端**：Notation 通过相应插件使用 KMS 签名能力，为 ACR 中的 OCI 制品生成签名。自建时可替换密钥服务或签名插件，必须重新确认信任根、允许的签发者和目标摘要。
2. **验证端**：Ratify 获取制品关联的验证材料并执行配置的验证。私有仓库需要授权给真正读取签名的主体。示例中用 RRSA 时，身份条件对应 Ratify 的命名空间和 ServiceAccount，而不是推理 Pod 的账号。
3. **准入端**：示例通过 Gatekeeper 策略接入验证结果。请求是否命中、结果是否足以拒绝、验证器不可用时如何处理，是策略与调用链共同决定的。仅部署一个运行中的 Ratify 实例不能证明阻断生效。

如果自建环境改用 [Sigstore 策略控制器](../../../kubernetes/security/cluster/16-镜像签名验证与供应链准入.md)，可以保留“只允许指定发布者”这个目标，但不能默认它能读取原云服务的证明记录，或者默认不同签名格式互通。先判断原始证明能否独立导出、发现和验证。需要重新签发时要有经过核实的来源、构建和授权记录；新签名表示新主体认可这份内容，并不自动补回原始证明。

### 16.2 用相同的输入比较两边行为

下面假设目标是生产环境只接收固定摘要、获准签发者和覆盖两个平台的有效检查结果，缺少必需证据时阻断。表中是设计目标，不是上述产品的默认配置。比较时分别记录**在哪一步**得到结果。

| 输入 | 应观察的结果 | 若不一致，优先检查 |
| --- | --- | --- |
| 允许仓库、正确身份、完整材料，使用固定摘要 | 通过供应链检查，继续节点拉取 | 信任材料、镜像路径重写、时钟与验证组件权限 |
| 允许仓库，来自测试签发者 | 身份不符而拒绝 | 是否只限制仓库或接受任意有效签名 |
| 只提供 amd64 报告，却允许两个平台调度 | 缺少 arm64 覆盖而阻断 | 哪个组件负责平台集合；若没有，这项能力尚未迁移 |
| 验证组件无法读取私有仓库 | 未能取得证据，不能标为已通过 | 读取主体、网络、失败策略和缓存有效期 |
| 发布后新增未获准的临时容器 | 在对应子资源更新时拒绝 | 是否只校验了最初的 Pod 或 Deployment |
| 已验证制品，目标节点无法下载 | 准入可成功，随后出现拉取错误 | 目标节点的凭据和实际访问端点 |

最后选一份仍需保留的旧版本，沿[回滚修订与实际发布单元](../../../kubernetes/multi-cluster/08-模型镜像Runtime与依赖跨集群分发.md)再走一次。迁移后若只给新制品制作了验证材料，首发成功却无法回退，是与新版本能否启动不同的缺口。

## 17. 安全沙箱迁出后，哪些行为最容易变

假设推理 Pod 原来运行在 ACK 的 runV 环境里，从 NAS 读模型，将初始化日志写到文件。目标集群也提供一种基于轻量虚拟机的 RuntimeClass。两边都有独立内核，只能说明隔离方式大致相近。以下比较的是依赖条件，不假定任意一方都支持同一种 GPU。

### 17.1 沿用原 YAML，先查哪些字段

按[安全沙箱 Pod 字段兼容性](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/compatibility-notes)逐项核对，而不是凭创建请求成功作判断。该表中 hostNetwork、hostPID、hostIPC、shareProcessNamespace 以及容器的 privileged 不兼容；有些字段即使在上游 Pod API 里合法，也不代表这个运行时有对应能力。

| 原来依赖的行为 | 迁移后可能发生的变化 | 应当确认的结果 |
| --- | --- | --- |
| 边车从共享进程空间找业务 PID | 同一个 Pod 不代表能看到彼此的进程 | 是否应改读应用暴露的健康状态和指标 |
| 服务通过宿主网络地址对外监听 | 普通 Pod 网络中监听和入口路径不同 | 从目标客户端核对 Service、真实后端和访问控制 |
| 调试工具依赖宿主进程与内核信息 | 客户机看到的是另一套内核视图 | 将节点侧观测和业务侧观测分开，保留关联标识 |

### 17.2 宿主机上找不到 NAS 挂载，为什么应用却读得到

[ACK 的 NAS 直挂说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/mount-a-nas-file-system-to-a-sandboxed-container)描述了两条数据路径。区分挂载阶段和稳定运行阶段，才能解释这个现象。

```text
共享路径：应用 → 客户机挂载点 → virtio-fs → 宿主 NAS 客户端 → NAS
直挂路径：应用 → 客户机内的绑定挂载 → 客户机 NAS 客户端 → NAS
```

在该文档的直挂实现中，kubelet 先请求节点 CSI 插件挂载 NAS，运行时获得挂载信息后交给客户机并解除宿主的这次挂载。随后由客户机内的 Agent 挂载 NAS，再绑定到容器目录。宿主曾经挂载成功和稳定运行时由谁发起读取并不矛盾。

`storage.alibabacloud.com/enable_nas_passthrough` 是此实现识别的 Pod 注解，不是标准 CSI 字段。迁移后至少核对三件事：

1. 业务进程所见的挂载类型、只读属性和文件身份。平台允许时在对应环境读取 `findmnt -T /models` 或 `/proc/self/mountinfo`，不要只在宿主机运行。
2. 实际 NAS 客户端所在环境的解析、路由、访问控制和挂载选项。宿主网络通，不能单独证明客户机能完成挂载。
3. 同一模型、同一副本数下的元数据访问、冷读与缓存命中后的耗时。切换路径后统计层次也变了，不能用宿主 I/O 下降直接推导出模型加载加速。

这里的客户机内挂载，和给普通进程容器开启[用户命名空间后的 ID 映射挂载](../../../kubernetes/security/cluster/17-用户命名空间与容器身份映射.md)是两种不同机制。一侧能挂 NAS 并不能证明另一侧也支持。

### 17.3 kubectl logs 有输出，为什么日志平台少了一半

先拆开两条来源：进程写到 stdout、stderr 的日志，通常由运行时接入容器日志路径；进程写到 `/var/log/infer/load.log` 的内容，则要有能够读到该文件的采集器。只有第一条正常，并不保证第二条也能穿过虚拟机边界。

[ACK Sidecar 采集方式](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/collect-k8s-cluster-logs-through-sidecar)的一个做法是应用和采集器同时挂载同一个共享卷。即使两边都写着 `/logs`，如果各自用了自己的容器根文件系统，看到的依然不是同一个文件。反过来，同一卷在应用挂 `/var/log/infer`、在采集器挂 `/input` 也能工作，只要采集配置使用后者的路径。

按一个具体请求标识追踪：应用是否实际写入 → 采集器能否看到同一文件并读取 → 日志轮转后是否继续跟踪 → 终止前能否发出最后一批 → 服务端是否接收并可检索。如果只在短任务退出时漏掉末尾日志，优先核对刷新、采集完成信号和终止宽限期。共享 emptyDir 解决可见性，不保证 Pod 消失后日志仍可恢复。

### 17.4 参数写进 YAML，为什么读取到的内核值没变

[ACK 沙箱内核参数说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/set-kernel-parameters-for-a-sandboxed-pod)中的 `securecontainer.alibabacloud.com/sysctls` 由特定实现识别。迁入普通进程容器时，原来在客户机里独立的参数，可能变成宿主内核的全局参数。不能把原值直接改到整台机器上，也不能从某个旧示例推断特权模式在目标版本可用。

先记录参数名和要解决的问题，再判断它属于哪一层：可按命名空间设置的参数，需核对原生 Pod sysctls、节点允许范围及准入规则；需要客户机独立内核的配置，必须由目标沙箱实现支持。对照宿主、客户机和业务容器各自能看到的值及业务行为，注解仍留在对象里只证明被保存。

### 17.5 普通推理任务与 GPU 任务能否共用一份迁移结论

不能。CPU 模型能启动，只验证了部分进程、网络和存储行为。GPU 工作负载还需要目标运行时、设备插件、驱动、加速卡和通信方式的组合支持。不能把社区 Kata 的设备示例当作 ACK runV 兼容性声明，也不要把 NVIDIA 示例的资源名直接套给昇腾。

以原模型换池后出现的第一个异常为准：

- 请求挂起且提示资源不足：比对实际资源名、可调度节点集合和资源数量，先算[调度交集与沙箱开销](../../../kubernetes/scheduling/13-RuntimeClass与Pod额外开销.md)。
- 沙箱已创建但找不到 GPU：区分代理型访问和直通路径，核对[设备分配与驱动绑定](../../../../sre/security/04-GPU-NPU-MIG-MPS-vGPU多租户隔离边界.md)。
- 单卡成功、多卡超时：核对沙箱内可见的卡数、拓扑以及通信所需网卡和驱动，不能只看宿主设备清单。

一份可复核的结论应限定在实际验证过的组合。例如“单副本 CPU 版可以通过共享卷加载 M2，标准输出与文件日志均可检索；GPU 版尚未验证设备通路”。这样下次换卡、换内核或改网络模式，就知道哪部分结论需要重查。

## 18. 迁走 Secret 之后，谁负责下一次更新

### 18.1 同叫 ExternalSecret，能不能原样复制

先查看资源的 API 组。以 [ack-secret-manager 的示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/use-ack-secret-manager-to-import-alibaba-cloud-kms-service-credentials)为例，声明使用 `alibabacloud.com/v1alpha1`；社区 ESO 的示例使用 `external-secrets.io/v1`。虽然都出现 `SecretStore` 和 `ExternalSecret`，它们由不同控制器解释。只修改 `apiVersion` 不能完成迁移。

```bash
kubectl api-resources --api-group=alibabacloud.com
kubectl api-resources --api-group=external-secrets.io
kubectl api-resources --api-group=secrets-store.csi.x-k8s.io
```

API 发现只能确认集群提供哪些资源，不能证明控制器正在工作。两个同名 Kind 并存时，查询要用带组名的资源全称。继续核对实际控制器版本、声明字段、目标 Secret 的所有者和最近一次成功同步。不要为了迁移把旧集群的长期凭据随 YAML 一起复制。

### 18.2 迁移的是文件接口，还是一份长期存在的 API 对象

| 原应用依赖 | 可替代方案 | 必须保留的行为 |
|---|---|---|
| 应用凭身份调用取值 SDK | 新身份联邦、外部服务与对应客户端 | 主体限制、端点信任、版本选择、缓存刷新及拒绝访问后的行为 |
| 独立控制器持续维护原生 Secret | [ESO 等独立同步控制器](../../../../automation/secrets-policy/sops-external-secrets/08-ExternalSecret映射模板与刷新.md) | 即使业务副本数为零也能刷新，重建时键名和内容格式一致 |
| Pod 只打开固定路径的文件 | [Secrets Store CSI Driver 与新提供者](../../../../storage/kubernetes/volumes/12-外部凭据CSI挂载与Secret同步.md) | 每类节点能挂载、文件名和读权限兼容、轮换后进程重新打开 |
| 集群控制面保护存储副本 | [自建 API Server 加密提供者](../../../../storage/kubernetes/volumes/02-配置与密文管理.md) | 新写、历史读取、存量迁移和备份恢复；不是取值 SDK 的替代品 |

例如订单服务只读文件，但对账 Job 仍依赖独立 Secret。把两者改成同一份 CSI 附带的同步副本，白天测试可能全部通过；订单服务缩到零后，对账任务失去数据源。应让 Job 自己挂载，或由独立控制器维护其目标。迁移过渡期先用不同目标名验证新路径，避免两套控制器争写同一个对象。

### 18.3 如何证明没有继续依赖旧集群

1. **首次取值。** 在不依赖旧集群缓存的目标节点上核对实际取值主体、远端审计和目标对象版本。旧 Pod 还在服务不能替代这一项。
2. **第二次更新。** 用非生产示例对象推演 V41 到 V42：原路径停止更新后，目标侧能独立刷新，应用代次前进，[新物理连接确实通过验证](../../../../automation/secrets-policy/sops-external-secrets/09-Kubernetes工作负载轮换与一致性.md)。只迁移一份静态值无法满足这一项。
3. **授权收回。** 分开记录身份换取、远端拒绝、已交付副本、现有会话和新会话的状态。缓存过期前没有请求，不等于授权仍有效；旧应用仍能读文件，也不能证明远端撤销失败。
4. **回退。** 如果原集群不再能获取当前凭据，切流回去也可能只剩少量老会话。先确认原侧仍能取得允许使用的版本并新建连接，再评估能否回退。不要恢复已判定泄露的旧密码。

## 19. 迁走 HTTPS 入口，证书自动续期还能继续吗

### 19.1 第一次签发为何卡在等待，续期却一直正常

[ACK 的 cert-manager 与 ALB 示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-cert-manager-with-alb-ingress-to-automate-tls-certificates)里，有一组容易相互等待的条件：由 Ingress 注解触发 ingress-shim 创建 Certificate，AlbConfig 已配置 HTTPS 监听，目标 Secret 还不存在，签发又选择了依赖同一入口的 HTTP-01 验证。这里的 ingress-shim 是把 Ingress 声明转换成 Certificate 的控制器，不是向外提供网站流量的代理。

```mermaid
flowchart TD
    A["首次部署：没有目标 TLS Secret"] --> B["ALB 协调 HTTPS 监听失败"]
    B --> C["同一入口的临时 HTTP 验证路由未发布"]
    C --> D["挑战自检或 CA 请求失败"]
    D --> E["正式证书未签发"]
    E --> A
```

维护期旧证书还在，监听器能正常发布，所以上一个集群顺利续期并不能证明空集群也能从零启动。反过来，如果控制器允许 HTTP 求解器独立发布，或者业务使用 DNS-01，这个具体循环就不一定存在。

1. **确认两个等待条件确实同时出现。** 对照 Ingress/AlbConfig 事件和[订单与挑战的时间线](../../../../networking/security/tls-pki/03-architecture-automation/14-ACME-cert-manager与Vault-PKI证书自动化.md)。目标 Secret 缺失时只有监听配置报错，并不能证明验证请求经过同一个入口。
2. **确定请求落到哪。** 比较公网解析、入口类、80 端口和精确的 `/.well-known/acme-challenge/` 路径。若校验请求已经到达求解器，转查响应和域名授权；只看到 503 不能证明是证书依赖。
3. **根据环境拆掉一个前置条件。** 满足域名管理条件时，可以用 DNS-01 先取得正式证书；也可在实现允许时独立发布 HTTP 验证入口。上述 ACK 手册给出了预置匹配的临时证书和私钥、再由正式签发接管的方法。过渡材料只负责让配置可以发布，不能把临时自签证书当作对外已受信的证书。确认临时写入者退出，不与正式控制器争写同一 Secret。
4. **分别验证签发与服务。** 记录签发结果、目标 Secret、监听器实际关联和真实域名新握手，最后确认下一次续期仍有可用的挑战路径或 DNS 授权。

### 19.2 在新集群用什么替代 ALB 的自动行为

| 老入口提供的能力 | 自建环境要明确的负责人或组件 | 迁移后如何判断 |
|---|---|---|
| 按域名找证书 | 证书清单、签发控制器、明确的证书引用 | 覆盖所有 SNI 域名和多地址，不能只访问默认站点 |
| 自动签发与续签 | Issuer、域名验证求解器及其授权 | 首次部署、后续续期各验证一次，清楚谁负责失败重试 |
| 监听器获取并更新证书 | 入口控制器、读取授权与代理重载能力 | [按地址校验实际叶证书和信任链](../../../../networking/security/tls-pki/03-architecture-automation/15-Kubernetes-Secret-Ingress-Gateway与证书轮换.md) |
| 前端 mTLS | 新终止点维护客户端 CA 和身份授权 | 合法身份能访问，缺少必需身份的客户端不能访问，旧链按期退出 |
| 后端 HTTPS | 代理到后端的协议、SNI、验证名与 CA 策略 | 分别观察入口与回源的握手，检查端口和健康检查路径 |

保留旧入口作为回退路径时，还要确认它的证书在回退窗口内有效、仍能更新。若两边同时申请同一域名的证书，先划清谁管理挑战记录或路径，避免迁移后仅凭一张尚未过期的旧证书判断续期能力已接管。

## 20. 迁出双栈集群，怎样证明 IPv6 没被 IPv4 回退掩盖

原集群允许用户用两种地址访问网站，但内部服务可能只有 IPv4。也可能内部 Pod 是双栈，而公网入口只对 IPv4 开放。迁移前先用一条真实业务路径写清哪些连接需要哪一族，不要把所有对象的 `DualStack` 字段当成同一项要求。

| 原平台上看到的东西 | 迁出后要验证的行为 | 什么证据还不够 |
|---|---|---|
| Terway 给 Pod 两个地址 | 新 CNI 能完成两族分配、同机及跨节点通信，返回路径可达 | 只看到 Node 两个 InternalIP |
| 两族 Service 地址 | 目标服务的主族有兼容安排，两族切片、端口和本地限制符合预期 | 只看到 `clusterIP` 或一条 DNS 记录 |
| ALB/NLB 双栈入口 | 两族分别能建立新连接、选择正确站点并得到预期响应，后端连接族满足原约定 | 浏览器首页一次成功 |
| IPv6 网关或固定出口 | 目标端看到约定的来源；限制主动入站的同时允许已建立连接的返回流量 | 节点能访问公网或已有 IPv4 SNAT |

### 20.1 例子：新入口看起来更快，实际上少了一条路径

假设业务要求两族独立可用，给同一个域名发起新请求，得到下面的教学记录。每次固定入口地址，URL、SNI、证书验证、请求路径和客户端位置保持不变，不复用旧连接。

```text
                       自动选择     仅 IPv4      仅 IPv6
原入口                    18 ms       19 ms       18 ms
新入口                    12 ms       12 ms       超时
```

一次自动选择更快，可能只是直接用了 IPv4。若没有分族对照，切换后只有 IPv6 的网络才会暴露问题。先检查新入口的地址通告、公私网属性与监听，再把后端健康检查按协议和地址族拆开。若前端握手成功但业务返回 502，则优先核对代理回源，不要把入口 AAAA 直接撤掉当成根因。

切换后还要对照旧 DNS 缓存、长连接与新建连接。回退域名记录不会强制所有客户端立刻重新解析，也不会中断既有会话。可以结合[集群内四格对照](../../../../networking/kubernetes/service-routing/12-IPv4与IPv6双栈请求路径与分层排障.md)、[入口通告和探针](../../../../networking/kubernetes/service-routing/08-LoadBalancer与MetalLB地址通告.md)与[实际出口来源](../../../../networking/kubernetes/cni/06-Pod出站网络与固定出口排障.md)判断下一步需要验证的边界。

## 21. 从 ACK 迁出后，怎样证明访问边界没有变

假设源集群只允许 `apps` 的 `app=api` 连接 `data` 的 `app=db`，同时允许必要的名称解析。迁到自建集群后，api 仍能查数据库。这只能证明至少有一条路径能用。如果新插件根本没执行策略，同样会得到这个结果。

### 21.1 去掉云网卡之后，哪条限制也跟着消失了

对照 [ACK 网络安全说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/network-security)，把实际限制和证据分开迁。以下是职责对应关系，不是命令转换表。

| 源集群的能力 | 自建侧由谁承担 | 要保留的证据 |
|---|---|---|
| 标准 NetworkPolicy | 支持且启用该能力的网络数据面，如 Calico 或 Cilium | 两端选择器、隔离方向、端点执行状态和判定 |
| 节点与 Pod 所用 ENI 的安全组 | 新环境的实例防火墙、主机或边界策略，按实际网卡与路由选取 | 流量经过哪个接口，是否还能区分原有地址或身份 |
| vSwitch 上的无状态规则 | 子网边界设备或其他能覆盖相同路径的过滤层 | 正反向匹配、封装、源地址转换、例外路径 |
| VPC 流日志及平台诊断 | 节点与网络设备的流记录、插件事件、应用日志 | 时间、源与目标、观察点、决策及采集缺口 |

例如源集群依赖 Pod 网卡安全组限制数据库访问，迁到隧道网络后，外层防火墙只看到两个节点。若同一节点同时运行 api 和 worker，仅允许节点地址就丢失了原来的区分能力。需要在仍能看见工作负载身份的位置实施策略。反过来，Pod 级策略也无法自动保护节点管理接口。

### 21.2 怎样设计不会被偶然超时骗过的对照

以下是验收设计，以批准的测试身份和相同健康后端为前提，不在生产环境放宽访问。比较迁移前后的记录，每行都注明是新连接还是旧连接。

| 对照项 | 预期 | 只有什么结果还不够 |
|---|---|---|
| apps 中的 api 通过名称新连数据库 | 能解析，能经过 Service 到达指定后端 | 旧连接池仍能查询 |
| apps 中的 worker 访问同一后端 | 被预定的策略拒绝 | worker 本身解析失败 |
| 另一个命名空间的同标签 api | 被拒绝，确认命名空间限制仍在 | 只比对 Pod 标签 |
| 相同身份换到另一节点池 | 访问边界不变 | 只在同一节点上比较 |

要单独证明数据库入站生效，负例还必须具备源端出站条件，并能在目标侧看到拒绝。若源端先拦住，只能证明端到端未放行。不能因此认定目标入站也正确。结合[选择器反例](../../../../networking/kubernetes/security/04-NetworkPolicy.md)、[Terway 的实际生效对象](./01-ACK控制面节点池网络存储身份与升级.md)与[包的观察位置](../../../../networking/kubernetes/security/05-网络策略执行点与跨层丢包定位.md)分别留证。

## 22. 换掉云负载均衡后，怎样验证来源判断没有变

原来经 ALB 访问，现在改由 MetalLB 宣告地址、集群内网关终止 HTTPS。即使域名、证书和应用都没有变化，**原来给应用整理转发头的组件已经换了**。MetalLB 负责地址通告，不负责替 HTTP 请求重建可信来源。

| 原来依赖的行为 | 自建环境谁接管 | 比较迁移前后的什么记录 |
|---|---|---|
| 四层保源或发送 PROXY 前缀 | 入口网络、节点 Service 数据面；需要前缀时由支持的代理发送 | 入口连接对端、是否有前缀、发送和接收版本 |
| 处理 XFF 并界定可信来源 | 首个受控 HTTP 代理、内部代理和应用 | 同一请求的原始对端、各跳写出值、应用最终选值 |
| 入口摘流与后端挂载 | 控制器、地址通告、健康检查和发布机制 | 最后一个可用端点退出与新端点开始接流的时间 |
| 按来源做保护 | 相应网关或应用的限流器 | 产生拒绝的组件、使用的键、是否误把多个用户合成网关地址 |

用三组授权记录交叉检查。第一组取两个不同出口，经同一网关访问，区分连接地址与业务计数键。第二组取同一调用方的不同入口路径，确认增加或减少一层代理不会让取值错位。第三组比较外部入口和集群内直连，确认内部路径不会依赖只有外部代理才会填写的字段。

还有一个容易遗漏的残留配置：旧 Pod 模板仍引用原 CCM 填写的就绪条件，新环境却没有对应写入者。先查实际 Pod 的 `readinessGates` 和条件，再设计等价的发布保护。结合[ACK 监听与注册时序](./01-ACK控制面节点池网络存储身份与升级.md)、[地址通告与节点分流](../../../../networking/kubernetes/service-routing/08-LoadBalancer与MetalLB地址通告.md)、[同一请求的两段连接](../../../../networking/kubernetes/service-routing/13-客户端真实IP与多级代理信任边界.md)阅读。

## 23. 从云入口迁出，长连接怎样才算迁移成功

原先用 ALB 承载流式生成、NLB 暴露长连接。迁到自建环境后，短请求和健康检查都正常，发布时仍有用户只收到半段回答。先把一次连接分成**接入、持续传输、停止接新、存量结束**四个阶段，各找一个实际承担者。

| 旧环境中要确认的能力 | 自建侧找谁 | 哪种记录能检验 |
|---|---|---|
| 监听和单次请求时限 | 入口网关、路由、应用 SDK | 首字节、首正文、最后活动以及终止时刻 |
| 空闲与心跳 | 各段四层设备和七层代理 | 一个静默流与另一个持续活跃流共用连接时，各自是否超时 |
| 后端挂载与停止选择 | 控制器、Service 数据面、网关端点池 | 新后端首次接流、旧后端最后一次新建连接和最后一次新流 |
| 存量任务清理 | 连接池、应用、调度器 | 正常结束事件、取消确认、因退出被截断的数量 |

不要用“云上排空 30 秒”直接换成 `preStop` 睡眠 30 秒。前者约束特定连接，后者占用进程退出时间，未必禁止向旧连接发送新请求。迁移前后分别取一次正常结束、一次长静默、一次发布中的在途请求作对照。见[监听与排空范围](./01-ACK控制面节点池网络存储身份与升级.md)、[GOAWAY 语义](../../../../networking/load-balancing-proxy/envoy/07-HTTP-gRPC-WebSocket与TCP-UDP协议代理.md)和[流式完整性交付](../../../../networking/kubernetes/service-routing/14-长连接与流式请求的超时摘流和重试.md)。

## 24. 迁出事件中心后，还能解释一次重建吗

02:14 有节点池更新通知，02:15 用户断流，02:17 出现同名新 Pod。三个时刻靠得很近，不代表已经证明了“节点池更新打断推理”。先区分记录的产生者：

| 想回答的问题 | ACK 中可找的记录 | 自建侧要保留什么 |
| --- | --- | --- |
| 哪次平台操作涉及哪些资源 | [ACK 系统事件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/ack-system-event)中的集群、组件、节点池操作，再关联具体任务与节点清单 | 节点管理控制器或变更作业的目标清单、开始和完成结果 |
| Kubernetes 看到了什么 | [集群事件监控](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/event-monitoring)转存的 Event、节点问题上报与对象状态 | Event 归档、Node 状态历史、Pod UID 与当时的调度位置 |
| 谁发起了驱逐或删除 | 已开启且规则覆盖的 API 审计、控制器日志 | 审计请求、目标对象、返回状态和后续控制器动作 |
| 用户请求受到了什么影响 | 入口、API、引擎的请求及取消记录 | [按尝试关联的访问日志与执行记录](../../../../sre/observability/kubernetes/13-从入口请求到容器实例与推理任务的日志追踪.md) |

如果任务清单里只有节点 N1，而服务这次请求的容器在 N2，不能说它被这次操作直接驱逐。仍可检查 N1 上是否有依赖服务。即使访问的是 N1，也要确认操作实际执行时刻、原 UID 何时停止接流、进程何时退出以及哪一跳先断开。

迁移验收可选一条已有的历史记录：能否用旧 UID 找回节点、具体变更、终止原因与受影响的请求？仅迁移展示面板不会带走事件历史。没有平台事件的直接替代品时，明确记录缺失的证据，不用当下的 `Ready` 状态补写历史。

## 25. 节点池迁到自建集群，如何保留磁盘隔离

迁移的目标不是创建同名目录，而是保留容量边界。假设原环境把运行时放在数据盘，迁移后把容器写层、日志、采集积压全塞进根盘。业务 PVC 的内容完全一致，也可能在一次集中拉取镜像时触发驱逐。

1. **记录来源。** 在原环境核对[数据盘初始化](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/attach-data-disks-to-nodes)和节点实际挂载，记录只读层、可写层、磁盘型 `emptyDir`、CRI 日志、系统日志与采集队列各自在哪个设备上。
2. **验证目标。** 对照 [kubelet 目录与配置来源](https://kubernetes.io/docs/reference/node/kubelet-files/)，核查启动参数、配置文件、运行时根目录及日志目录，再比较 kubelet 报告的文件系统。不能凭空创建一个挂载点就认为上游支持这种布局。
3. **重算峰值。** 同一文件系统离压力线还有 25 GiB，镜像解包临时增量 12 GiB、业务缓存增量 9 GiB、采集积压增量 6 GiB。若峰值重叠，合计 27 GiB，已经多出 2 GiB；分盘时按每个设备重新核算。
4. **对照结果。** 分别确认调度能否放下、Pod 有没有越过自身限制、节点有没有足够块和 inode。观察历史上一次滚动发布的真实峰值，不能拿一天平均写入量替代并发峰值。

参考[扩容后各层的验证顺序](./01-ACK控制面节点池网络存储身份与升级.md)、[节点与卷指标](../../../../sre/observability/kubernetes/12-Kubernetes节点工作负载与存储指标.md)及[采集缓冲的容量估算](../../../../sre/observability/kubernetes/04-日志管理.md)。

## 26. 同一份发布清单，为什么换个集群就少两个副本

[ACK 的命名空间与配额管理](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/manage-namespaces-and-resource-quotas-1)把默认资源限制和配额放在相邻的设置里。迁移时要分开看两个 Kubernetes 对象：前者可能改变每份 Pod 的规格，后者按命名空间检查总额。它们都不会给某台节点划出专属内存。

假设源和目标的 `requests.memory` 配额都是 48 GiB，已有其他应用申请 8 GiB。每份新 Pod 有一个明确申请 4 GiB 的主容器，还有一个未写内存请求和限制的日志容器。没有其他限制与额外开销。源集群给日志容器默认请求 1 GiB，目标给 2 GiB。

| 环境 | 单份最终请求 | 剩余配额最多容纳 | 目标副本为 8 时 |
| --- | ---: | ---: | --- |
| 源 | 5 GiB | 40 ÷ 5 = 8 | 刚好通过这项检查，没有额外发布余量 |
| 目标 | 6 GiB | 向下取整为 6 | 第 7 份提交时总请求已到 50 GiB，超过配额 |

```bash
# 上下文名仅为示例；显式指定，避免切换当前上下文
for ctx in source target; do
  kubectl --context "$ctx" -n demo get limitrange,resourcequota -o yaml
  kubectl --context "$ctx" -n demo get pods -l app=infer -o json |
    jq '.items[] | {name:.metadata.name,
      containers:[.spec.containers[] | {name,resources}]}'
done
```

比较策略时同时查看默认值、上下限、作用域、配额状态和实际注入的容器。目标中没有第七个 Pod，先核对 ReplicaSet 的 `FailedCreate`；若已创建第七个但不能绑定，转查[节点预留与有效请求](../../../kubernetes/scheduling/15-从节点预留到Pod可调度容量.md)。若连 ReplicaSet 都没有，先核对控制器和父对象事件。

迁移验收还要核算扩容峰值和滚动重叠：源端第九份会使总请求到 53 GiB。即使两边都能跑八份，也不等于两边都能同时多开一份。见[多份配额叠加与创建失败](../../../kubernetes/scheduling/10-LimitRange默认值与ResourceQuota准入.md)。

## 27. 复制绑核注解后，为什么任务还能启动却变慢了

普通 API 可以保存注解，但保存成功不能证明有控制器消费它。把托管集群的[CPU 拓扑调度](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/topology-aware-cpu-scheduling)迁到自建环境时，先按目标拆开：

| 源端目标 | 自建侧需要的能力 | 用什么判断结果相近 |
| --- | --- | --- |
| 独占 CPU | CPU Manager、合适的 QoS、整数请求，按需检查完整物理核 | 应用线程的有效 CPU 集与 SMT 关系 |
| CPU 和卡靠近 | 设备上报拓扑，节点侧协调；若要绑定前筛选还需相应调度能力 | 真实设备 ID、PCI 位置和 CPU 的共同域 |
| 主机内存靠近 | Memory Manager、内存策略、应用初始化与实际分配 | 稳态活跃线程及工作集所在的内存域 |
| 使用显式大页 | 指定页型的本地页池、调度资源和应用映射 | 节点上报、分配请求及应用实用量分开核对 |

例如源端在调度前排除了跨域节点，目标端只有 kubelet 的 `single-numa-node`。即使最终成功的副本都在单域上，目标端仍可能多次绑定后失败。比较同一作业从提交到 Ready 的时间时，也要数失败 UID、重建次数和各节点的准入结果，而不是只跑一次成功副本的性能测试。

已有进程的远端页迁移另看[ACK 绑核与内存就近访问](./01-ACK控制面节点池网络存储身份与升级.md)。原生拓扑准入不能替代事后页面迁移；若目标侧没有等价能力，应明确这项差别。

迁移时记录接口、版本和验证结果；厂商未公开的内部算法以及购买、计费步骤不作为技术等价条件。
