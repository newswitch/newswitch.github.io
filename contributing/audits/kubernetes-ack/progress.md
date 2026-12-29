# Kubernetes、ACK、Agones 文章进度

**2026-12-28 · 第 04 批完成。** 本次接手的 33 项：Kubernetes 15、ACK 10、Agones 8。计划内剩余 **0 项**。新增 12 篇，另有 31 份正文和导读文件更新。本页按约定的写作与目录核对任务结项，不表示三个网站的全部参数、示例和实现都已逐页验证。

| 学习线 | 建议从哪里开始 | 复查位置 |
|---|---|---|
| Kubernetes | [从一次发布追到进程](<../../../docs/cloud-native/kubernetes/00-Kubernetes学习路线.md>) §1.10 | K382–K403；[节点与参考](<../../../docs/cloud-native/kubernetes/operations/cluster/17-从接口参考到集群实际能力.md>) |
| ACK | [从节点池替换算服务余量](<../../../docs/cloud-native/kubernetes/operations/cluster/09-节点池与自动扩缩容.md>) §6 | A290–A311；[迁移条件](<../../../docs/cloud-native/public-cloud/alibaba-cloud/ack/06-从组件版本到集群能力边界.md>) |
| Agones | [从一场对局的可靠分配开始](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/06-匹配服务与可靠分配.md>) | G35–G114；[从库存查到首包](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/11-分配失败与连接故障定位.md>) |

[导航分层记录](./navigation.md) · [范围与地址](./scope.md) · [验收问题与正文小节](./README.md) · [已完成记录](#已完成记录) · [后续复查](#后续复查) · [更新约定](#完成后怎样更新)

## 已完成记录

### 第 04 批：从集群请求到应用运行

新增编号按本批次顺序追加。三条线合计登记 845 个问题，对照 775 个去重官方地址、274 篇站内文档。范围表专门跟踪的子集为上游 50、ACK 35、Agones 91 个入口，均能找到正文对应问题；这三个数字与导航位置数不是同一个口径。例子为文档推演，未在真实集群执行。以下日期只标本地写作与检查，不代表部署时间。

#### Kubernetes

- [x] **K8S-04｜2026-12-28｜深化** [多环境 Kubernetes 集群新增节点纳管与验收](<../../../docs/cloud-native/kubernetes/operations/cluster/05-多环境集群新增节点纳管与验收.md>) §18.3。K382–K384。能读到一个 sysctl，就能证明任意 Pod 都可以独立修改它吗？
- [x] **K8S-05｜2026-12-28｜深化** [Kubernetes 调度器：从 Pod Pending 到 Scheduler Framework](<../../../docs/cloud-native/kubernetes/scheduling/08-资源调度.md>) §7.5。K385–K386。同一节点还剩 2500m 时，两个容器的三种预算怎样过滤？
- [x] **K8S-06｜2026-12-28｜深化** [Kubernetes 设备插件（Device Plugin）深度剖析：异构资源调度的关键技术](<../../../docs/cloud-native/kubernetes/ai-native/12-设备插件.md>) §7.1；[DRA（Dynamic Resource Allocation）：Kubernetes 的新一代资源分配模型](<../../../docs/cloud-native/kubernetes/extensions/03-scheduling/13-动态资源分配-DRA.md>) §4.3。K387–K388。升级后怎样区分重新注册、版本拒绝、资源上报和分配失败？
- [x] **K8S-07｜2026-12-28｜深化** [安全上下文与容器进程权限：从 Pod 字段到 Linux 内核](<../../../docs/cloud-native/kubernetes/security/cluster/15-安全上下文与容器进程权限.md>) §6。K389。API 接受 Localhost 配置，为何仍可能只有一台机器能启动？
- [x] **K8S-08｜2026-12-28｜新写** [容器检查点、卷快照与训练断点能恢复什么](<../../../docs/cloud-native/kubernetes/operations/cluster/16-容器检查点卷快照与训练断点.md>) §1–4。K390。谁生成归档，为什么单个容器的状态不能让多机训练续跑？
- [x] **K8S-09｜2026-12-28｜核对** [垃圾收集](<../../../docs/cloud-native/kubernetes/scheduling/07-垃圾收集.md>) §6.3；[从接口参考到集群实际能力](<../../../docs/cloud-native/kubernetes/operations/cluster/17-从接口参考到集群实际能力.md>) §3。K391–K392。依赖对象删完为什么镜像空间没回来？ [目录核对](./navigation.md)。
- [x] **K8S-10｜2026-12-28｜深化** [K8s 学习路线](<../../../docs/cloud-native/kubernetes/00-Kubernetes学习路线.md>) §1.10。K393。模板已写入，为什么调度器却看不见任何新 Pod？
- [x] **K8S-11｜2026-12-28｜深化** [滚动升级时，三个 API Server 看到的是同一个集群吗](<../../../docs/cloud-native/kubernetes/architecture/07-多副本控制面与混合版本升级.md>) §4。K394。三台控制面失去两台时，旧服务与新绑定分别依赖什么？
- [x] **K8S-12｜2026-12-28｜深化** [Pod 一直 Pending，调度器真的选过节点吗](<../../../docs/cloud-native/kubernetes/scheduling/12-调度门控与Pending分层.md>) §4。K395–K396。单个 Pod 放得下，为什么整组仍须等，抢占能解除门控吗？
- [x] **K8S-13｜2026-12-28｜深化** [Pod 删除后还会收到请求吗：从摘流到进程退出](<../../../docs/cloud-native/kubernetes/pods-workloads/10-Pod终止与EndpointSlice摘流.md>) §4。K397。旧端点终止后新连接和原长连接为什么会走向不同结果？
- [x] **K8S-14｜2026-12-28｜深化** [ConfigMap 热更新](<../../../docs/storage/kubernetes/volumes/05-ConfigMap热更新.md>) §6.6。K398。如何区分绑定、挂接、发布、文件轮换与进程重读？
- [x] **K8S-15｜2026-12-28｜深化** [Kubernetes API 审计：从一次副本变更追到请求与结果](<../../../docs/cloud-native/kubernetes/security/cluster/14-API审计与请求追溯.md>) §7。K399。为什么创建自定义资源成功不能证明控制器能创建 Job？
- [x] **K8S-16｜2026-12-28｜深化** [Kubernetes 控制面核心指标与告警](<../../../docs/sre/observability/kubernetes/11-Kubernetes控制面核心指标与告警.md>) §6.2。K400。怎样在发布的同一时间窗区分客户端等待、流控与控制器积压？
- [x] **K8S-17｜2026-12-28｜核对** [CronJob](<../../../docs/cloud-native/kubernetes/controllers/07-CronJob.md>) §8.1。K401。节点失联后重建什么，哪种写入仍可能重复？
- [x] **K8S-18｜2026-12-28｜核对** [从接口参考到集群实际能力](<../../../docs/cloud-native/kubernetes/operations/cluster/17-从接口参考到集群实际能力.md>) §1–4。K402–K403。如何区分帮助文本、发现接口、schema、实际开关和节点状态？ [目录核对](./navigation.md)。

#### ACK

- [x] **ACK-04｜2026-12-28｜深化** [副本从三变六，谁负责增加机器](<../../../docs/cloud-native/kubernetes/operations/cluster/09-节点池与自动扩缩容.md>) §6；[节点池替换：从期望数量追到真正可用的容量](<../../../docs/cloud-native/public-cloud/alibaba-cloud/ack/05-节点池替换容量与故障分支.md>) §1–4。A290–A293。地址余量、探针和 PDB 怎样限制节点池替换速度？ [目录核对](./navigation.md)。
- [x] **ACK-05｜2026-12-28｜深化** [ACK 控制面、节点池、网络、存储、身份与升级](<../../../docs/cloud-native/public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md>) §7.7。A294。用哪个身份、在哪个入口确认凭据过期或策略拒绝？
- [x] **ACK-06｜2026-12-28｜深化** [LoadBalancer 拿到 IP 后，流量怎么进集群](<../../../docs/networking/kubernetes/service-routing/08-LoadBalancer与MetalLB地址通告.md>) §4。A295。端点都 Ready 却无健康后端，如何区别入口探测与出口问题？
- [x] **ACK-07｜2026-12-28｜深化** [从 ACK 备份中心到 Velero：换一套存储还能恢复吗](<../../../docs/cloud-native/kubernetes/operations/cluster/10-应用备份与跨集群恢复.md>) §4。A296。恢复出同名空盘如何发现，什么时候才可恢复写入？
- [x] **ACK-08｜2026-12-28｜深化** [ElasticQuota、Koordinator 和 ACK 任务队列：资源够了为何还在等](<../../../docs/cloud-native/kubernetes/extensions/03-scheduling/15-ElasticQuota与Koordinator和ACK任务队列.md>) §4.4。A297–A298。设备已经可见，如何证明真正用上所需的通信路径？
- [x] **ACK-09｜2026-12-28｜深化** [Karmada](<../../../docs/cloud-native/kubernetes/multi-cluster/03-Karmada.md>) §10.7；[OpenYurt：零侵入式云原生边缘平台](<../../../docs/cloud-native/serverless-edge/edge/04-OpenYurt.md>) §8.5。A299–A300。资源已下发，跨站切换前怎么证明不会同时写入？
- [x] **ACK-10｜2026-12-28｜深化** [Argo Workflows Archive、指标、日志与故障排查](<../../../docs/automation/argo-workflows/08-Archive指标日志与故障排查.md>) §7。A301–A302。工作流已删除，日志、状态与制品分别从哪里恢复？
- [x] **ACK-11｜2026-12-28｜深化** [Knative Serving](<../../../docs/cloud-native/serverless-edge/serverless/03-Knative-Serving.md>) §10.3。A303–A304。应用只花了 180ms，网关为什么等了 11 秒？
- [x] **ACK-12｜2026-12-28｜深化** [智能体沙箱：预热的是哪一层，唤醒后还能接着做什么](<../../../docs/cloud-native/public-cloud/alibaba-cloud/ack/03-智能体沙箱与预热池.md>) §5。A305。复制模板和恢复会话时为何要分别验证身份、快照和外部提交？
- [x] **ACK-13｜2026-12-28｜核对** [从 ACK 组件版本判断集群能力：一份应用为什么不能原样搬走](<../../../docs/cloud-native/public-cloud/alibaba-cloud/ack/06-从组件版本到集群能力边界.md>) §1–4。A306–A311。云管理请求成功后，怎么找内部资源对应的证据？ [目录核对](./navigation.md)。

#### Agones

- [x] **AG-04｜2026-12-28｜新写** [匹配服务怎样可靠地申请游戏服](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/06-匹配服务与可靠分配.md>) §1–4。G35–G41。两个请求抢同一台服，与同一业务重发两次有什么不同？
- [x] **AG-05｜2026-12-28｜新写** [玩家怎样连到游戏服：端口、分区和延迟](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/07-玩家连接路径与分区选服.md>) §1–4。G42–G46。哪种策略必须让进程先读分配端口再监听？
- [x] **AG-06｜2026-12-28｜新写** [从空闲进程到房间与席位：Agones 容量怎么算](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/08-房间席位与弹性容量.md>) §1–4。G47–G56。已分配和可用数如何驱动目标？
- [x] **AG-07｜2026-12-28｜新写** [发布新版本时，旧对局如何结束、复用或恢复](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/09-滚动发布复用与中断保护.md>) §1–4。G57–G61。有序选择器为什么不是百分比灰度？
- [x] **AG-08｜2026-12-28｜新写** [分配服务高可用与跨集群选服](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/10-分配高可用与跨集群选服.md>) §1–3。G62–G65。控制器选主和分配服务冗余分别保护什么？
- [x] **AG-09｜2026-12-28｜新写** [为什么分不到服：把指标、事件和玩家日志串起来](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/11-分配失败与连接故障定位.md>) §1–4。G66–G69。运行时、网络与观测如何串起来？
- [x] **AG-10｜2026-12-28｜深化与核对** [把游戏服接入 Agones：平台差异与九种客户端接口](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/12-平台差异与多语言接入.md>) §1–4。G70–G99。节点池、网络和防火墙有哪些前置条件？
- [x] **AG-11｜2026-12-28｜核对** [什么时候需要 Agones 自定义控制器，如何判断扩展仍然可用](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/13-控制器扩展与版本演进.md>) §1–5。G100–G114。如何表达自定义业务状态而不修改内置状态机？ [目录核对](./navigation.md)。

本批校验：问题表与正文锚点校验通过，站内格式、链接与目录结构检查通过；对新增和改动的 43 份文档单独做 MDX 编译和相对路径检查。历史记录的“后续”指当时移交的任务，以本批最新记录为准。

### 第 03 批：启动配置、跨站点通信与主循环

- [x] **K8S-03｜2026-12-28｜新增** [kubelet 配置如何合并，节点启动时到底读了什么](<../../../docs/cloud-native/kubernetes/operations/cluster/15-kubelet配置来源合并与生效验证.md>) §1–4。通过主配置、片段和实参重算运行值，再解释每核限制与上报容量；在混合云正文 §2–3 区分控制面和业务数据面。问题 K374–K381。后续 K8S-04。
- [x] **ACK-03｜2026-12-28｜新增** [混合云节点已注册，为什么业务不通](<../../../docs/cloud-native/public-cloud/alibaba-cloud/ack/04-混合云节点注册与业务连通.md>) §1–5。按同一调用源逐段核对日志回连、Pod 回程、仓库和存储，解释自治缓存与排他写入的边界。问题 A286–A289。后续 ACK-04。
- [x] **AG-03｜2026-12-28｜新增** [游戏主循环、SDK 与健康检查](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/05-游戏主循环SDK与健康检查.md>) §1–6。串起 Go 接入、就绪、订阅、心跳、关服和重启证据，区别本地 SDK 模拟与集群行为。问题 G27–G34。后续 AG-04。

本批通过问题表校验、`npm run check`、13 篇改动文档 MDX 编译、示例 YAML/JSON 解析、Go 片段拼接语法检查、配置合并示例复算与同目录编号检查。未在集群实测，未完整构建或发布站点。问题表累计 721 项，涉及 261 篇文档。Kubernetes 已清点 38 个入口、9 个待核正文；ACK 17 个、2 个待核；Agones 91 个、64 个待核。

### 第 02 批：控制组、节点变更与游戏服状态

- [x] **K8S-02｜2026-12-28｜深化** [CRI](<../../../docs/cloud-native/containers/interfaces/02-容器运行时接口-CRI.md>) §7.4–7.6、[Swap 与 PID](<../../../docs/cloud-native/kubernetes/operations/cluster/12-Swap与PID资源边界.md>) §1–2。区分驱动发现和回退、容器与父级限制、自动计算与显式上限、换页存量与速率；联读 [节点纳管](<../../../docs/cloud-native/kubernetes/operations/cluster/05-多环境集群新增节点纳管与验收.md>) §14.1.1 的排空与接替。问题 K368–K373。后续 K8S-03。
- [x] **ACK-02｜2026-12-28｜深化** [ACK 节点池与升级](<../../../docs/cloud-native/public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md>) §2.3.2、§2.5.1 与 [多环境节点纳管与验收](<../../../docs/cloud-native/kubernetes/operations/cluster/05-多环境集群新增节点纳管与验收.md>) §11.1.1、§14.1.1。对照同池三台主机，从系统镜像追到设备上报，区分封锁、排空、移除和释放。问题 A281–A285。后续 ACK-03。
- [x] **AG-02｜2026-12-28｜深化** [Agones 游戏服务器与对局分配](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/03-Agones游戏服务器与对局分配.md>) §2.1–2.3、§3.2，修正 [安装验收](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/04-Agones安装升级与分配验收.md>) §3.3 的状态例子。能按 API 对照两层模板、控制器、状态转换和分配缓存，区分没有候选与响应未知。问题 G20–G26。后续 AG-03。

本批通过问题表校验、`npm run check`、改动文档 MDX 编译和示例 YAML 解析；未在集群运行示例、未发布。问题表累计 701 项，涉及 258 篇文档。Kubernetes 已清点 33 个入口、10 个待核正文；ACK 16 个、4 个待核；Agones 91 个、68 个待核。入口没有直接对应的问题编号不等于需要新写一篇。

### 第 01 批：资源调整、节点池与游戏服安装

- [x] **K8S-01｜2026-12-28｜深化** [原地调整资源与生效验证](<../../../docs/cloud-native/kubernetes/pods-workloads/12-原地调整资源与生效验证.md>) §2–3，联读 [NUMA 拓扑准入](<../../../docs/cloud-native/kubernetes/scheduling/16-从节点绑定到NUMA拓扑准入.md>) §4、[VPA](<../../../docs/cloud-native/kubernetes/controllers/11-VPA推荐更新模式与HPA协作.md>) §5.2。用五层时间表和整核案例区分 API 拒绝、推迟、不可行、容器重启与 Pod 替换。问题 K365–K367。后续 K8S-02。
- [x] **ACK-01｜2026-12-28｜深化** [ACK 节点池与升级](<../../../docs/cloud-native/public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md>) §2.3.1、§6.2.1–6.2.2。对照新旧节点的预算、推荐、模板、UID、容器配置和上限，区分原地生效、回退重建和节点维护。问题 A278–A280。后续 ACK-02。
- [x] **AG-01｜2026-12-28｜新增** [从安装 Agones 到验收第一台可分配游戏服](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/04-Agones安装升级与分配验收.md>) §1–5。核对兼容性、证书与聚合 API，分五层验收到客户端 UDP 回包，解释新局切换与存量排空。问题 G11–G19。后续 AG-02、AG-10。

本批通过问题表校验、`npm run check`、改动文档 MDX 编译和示例 YAML 解析；未在集群执行命令、未发布。问题表累计 683 项，涉及 258 篇文档。已清点入口中，Kubernetes 30 项有 12 项待核正文，ACK 14 项有 6 项待核，Agones 91 项有 72 项待核。

- [x] **AG-00｜2026-12-28｜新增** [Agones 游戏服务器与对局分配](<../../../docs/cloud-native/kubernetes/extensions/ecosystem/03-Agones游戏服务器与对局分配.md>) §1–6。两场对局争用最后一台空闲服，分配超时后如何核实归属、如何判断端口和预热容量。问题 G01–G10。后续 AG-01、AG-02。
- [x] **ACK-00B｜2026-12-28｜新增** [智能体沙箱与预热池](<../../../docs/cloud-native/public-cloud/alibaba-cloud/ack/03-智能体沙箱与预热池.md>) §1–4。区分 Worker 容量、Actor 身份、模板快照和实例快照。问题 A276–A277。后续 ACK-12。
- [x] **ACK-00A｜2026-12-28｜深化** [ACK 节点自愈](<../../../docs/cloud-native/public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md>) §2.15。沿 PLEG 告警、检测器上报、托管修复、服务恢复逐层验收。问题 K364、A275。后续 ACK-02。
- [x] **K8S-00｜2026-12-28｜新增** [kubelet 同步循环与节点重启](<../../../docs/cloud-native/kubernetes/pods-workloads/13-kubelet同步循环与节点重启.md>) §1–5。解释同一 UID 下的容器重启、本地与 API 读数差异、主机和组件重启。问题 K359–K363。后续 K8S-02、K8S-03。

### 接手时已经有的内容

以下是建档快照，不用每轮重算。此前 649 项沿用原编号：K01–K358、A01–A274、P01–P17。加上建档时的 19 个问题，共 668 项，涉及 257 篇站内文档。A12、A18 只记录技术范围。旧文的具体小节可以在对照表按编号查到，无需重新写一轮。

| 来源 | 已登记问题 | 本次逐链接核对的范围 | 还需要核正文的入口 |
|---|---:|---|---:|
| Kubernetes | 364 | 集群架构 10 项、节点参考 17 项 | 12 |
| ACK | 294 | 节点与节点池下的 11 个直接入口 | 6 |
| Agones | 10 | 正式版 1.63.0 导航的 91 个子入口 | 81 |

这 99 个入口是**已清点范围内没有直接映射的条目**，不是还差 99 篇文章。上游和 ACK 尚未逐页清点完；已有对应文章的页面也要继续核对内部小节。此处保留当时的排期基线，当前状态见页首。

## 后续复查

当前无未处理的第 04 批写作项。后续复查按证据深度划分，不把目录项数当作待写文章数：

1. Kubernetes：872 个侧栏位置已分层，生成型参考中每条命令的选项、每个 API 字段的条件、单项特性开关与指标阶段仍须随版本逐项对照。先查[导航记录](./navigation.md)的参考分支。
2. ACK：七个产品分支与 23 栏已核对到主题和案例；产品子目录中具体地域、实例、组件组合、API 限制与新 FAQ 可能变动。按产品实际支持矩阵复查，不能从目录标题推断。技术计量与交付限制保留，计费与采购不写。
3. Agones：1.63.0 的 91 个侧栏入口已关联正文。不同引擎、云模板和示例代码没有逐一部署运行；升级时重新核对门控、SDK 方法与平台限制。贡献和社区内容只核可复用的技术点。

## 完成后怎样更新

每轮文章和本文件一起更新。不要只移动页首任务，也不要只改官网计数。

1. **开始前**：从复查记录确认新增差异，给新任务分配编号，正在写的那一项加“进行中”。任务号长期保留，不按轮次重排。若一个任务太大，拆成如 AG-06a、AG-06b，写清各自范围；没完成的子项留在原处。
2. **正文验收**：先核当前正式版和目标环境的差异。先解释名词、组件与通信，再跟一条请求或状态变化，说明为什么这样设计、有什么代价。至少给一组能读懂的字段、命令或示例输出，以及一个容易误判的反例。命令写明执行位置、前提和副作用，练习附答案。当前以原理和文档推演为主，未执行的示例不写成实测。
3. **回填证据**：在[问题对照](./README.md)登记或更新官方入口、正文小节与验收问题；在[范围表](./scope.md)同步对应编号。新文同步章导读、学习路线，检查磁盘目录与网站侧栏一致。只补了部分内容时，原任务保持未勾选，追加“已补……；还差……”。
4. **检查后勾选**：从仓库根目录执行下列检查。正文、链接与检查通过后，把完成项从待办区移动到顶部“已完成记录”，保留原编号、日期、正文链接、小节、问题编号和结果。同步更新页首日期、各站待办数和接下来的任务（没有则注明）；未通过或仍受阻的在页首注明原因。文章写完、集群实测、发布上线分开记录。

```bash
node scripts/checks/verify-kubernetes-ack-map.mjs
npm run check
```

前一条检查问题表、范围表和正文小节，不自动评价本文件里的任务。涉及新增目录、路由或准备发布时，再按[仓库校验说明](../../validation.md)跑构建与站点检查。记录模板：

```text
- [x] 任务号｜日期｜新增或深化 [文章名](相对路径) §小节。现在能解释……。问题编号……。检查……。后续……。
```

只有对应目录已逐层清点、页内知识点都能找到正文或有明确的范围说明、未完成问题已清零，才标记该版本核对完成。官网改版或新版本发布后，重新打开受影响的任务。
