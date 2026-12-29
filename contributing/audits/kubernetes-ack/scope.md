# Kubernetes、ACK 与 Agones 三站范围：先找漏项，再验收正文

核对日期：2026-12-28。目标是三个文档树的全部技术知识点，**不以相同篇数、固定轮次或当前已登记问题数作为终点**。本页从官网往回查；[问题与正文对照](./README.md)从读者的问题往下查。三站分别计数，不能相加计算掌握程度。

[查看文章进度、下一批任务与完成记录](./progress.md)。本表只标入口与问题编号的对应关系，文章是否已写完以进度文件的记录为准。

[按层查看导航核查记录与复查方向](./navigation.md)。有编号代表有对应正文，不等于官网页面内每一项都已验收。

## 一、到底要查多大范围

### 上游 Kubernetes

[Kubernetes 文档](https://kubernetes.io/docs/home/)英文默认视图 v1.38。侧栏按有标题的导航项计数，含栏目本身，不含语言、版本选择器、空白占位。下面是目录快照，不是去重后的网页清单。术语条目、自动生成的参考内容、页内示例及未直接出现在侧栏的子页仍需下钻。

| 范围 | 导航项 | 下一级的核对顺序 |
|---|---:|---|
| [安装与入门](https://kubernetes.io/docs/setup/) | 22 | 学习环境、生产安装、高可用与最佳实践 |
| [概念](https://kubernetes.io/docs/concepts/) | 193 | 对象与架构、容器、工作负载、网络、存储、配置、安全与策略、调度、资源、集群管理、Windows、扩展 |
| [任务](https://kubernetes.io/docs/tasks/) | 220 | 工具、管理、Pod 配置、观测与调试、对象、密钥与数据注入、应用与批作业、访问、扩展、TLS、守护进程、网络、客户端、大页、GPU |
| [教程](https://kubernetes.io/docs/tutorials/) | 45 | 入门、配置、安全、无状态与有状态、集群管理、服务；逐个核对教程中独有的操作及失败分支 |
| [参考](https://kubernetes.io/docs/reference/) | 348 | 术语、API 与鉴权、兼容性、标签、对象、指标、安全、节点、网络、存储、安装工具、kubectl、编码、组件、调试、配置和扩展接口 |
| 其他导航 | 44 | 文档与可用版本 2、[贡献指南](https://kubernetes.io/docs/contribute/) 41、站点测试 1。保留版本选择、参考生成、文档构建等技术主题；纯站点测试单列，不当作集群功能 |

五个技术主栏目合计 828 个有标题的导航项。不能用这个数字减去 K 编号：一个栏目下有多个页面，一页有多个问题，同一个机制也可被多篇文档复用。例如只找到 kubectl 总览，不能认为已核完命令、子命令、选项、默认值和输出语义。

### 阿里云 ACK

[产品导航](https://help.aliyun.com/zh/ack/)的七个分支全部保留：托管与专有集群、Edge、灵骏、云原生 AI 套件、ACK One、Argo 工作流、Serverless（P01–P07）。各分支分别核产品限制、版本变化、组件、操作、API、示例、排障与支持文档。**不能用托管与专有集群的操作指南代替整个 ACK 站。**

[托管与专有集群操作指南](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/)本次可见 23 个直接栏目。原 A01–A22 只对应其中 22 个，补入 A276 智能体执行环境，不改旧编号。注意目录别名、重定向和入口重排，按语义与落地页核对。

- A01–A07：集群、节点池、工作负载、网络、存储、授权、组件；另有 A276–A277 智能体执行环境与快照。
- A08–A15：备份、Knative、观测、诊断、成本套件中的技术计量、弹性、GPU、调度。
- A16–A22：网格、批量任务、市场中的技术交付、Windows、安全沙箱、图形应用、机密计算。

不写采购、报价和纯营销流程；涉及容量、配额、计量、权限和部署限制时保留技术解释。托管实现未公开时，只写有据可查的外部行为及自建所需能力，不把等价方案猜成厂商源码。预览与弃用能力分别标注，不混入稳定默认路径。

### Agones

[Agones 正式版文档](https://agones.dev/site/docs/)当前为 1.63.0。根页下有 13 个一级栏目，侧栏共 91 个带标题的子入口（含栏目自身，不含文档根页、开发版和历史版本切换）。按导航登记，不把入口数当作知识点数。第三方资料只追踪索引中的技术线索，需按当前版本核实，不当成官方承诺。

复用 Kubernetes 的 Pod、调度、CRD、聚合 API 和控制器文章。从[一台空闲服怎样分给一局](../../../docs/cloud-native/kubernetes/extensions/ecosystem/03-Agones游戏服务器与对局分配.md)开始，单独验收 Agones 的对象、分配协议、SDK、端口和容量。先看运行机制，再核实安装升级、故障定位、高可用、中断控制、多集群和 SDK 差异。ACK 只是可对照的云环境，不是学习或运行 Agones 的前提。

## 二、逐项核对：第一组有明确边界的目录

以下前三组是 Kubernetes 和 ACK 本次逐链接核查的范围，不代表整站。编号仅表示在问题表中找到了同一官方地址（忽略尾斜杠）；**待核正文**表示没有直接映射，下一步先按同义词和相邻章节查正文，不能直接判为缺文。已有编号也须继续拆页内问题。例如 K271 不能单独证明已覆盖全部对象回收策略。

### 集群架构（含父栏目 10 项）

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [架构总览：能否从一个请求区分控制面和节点职责](https://kubernetes.io/docs/concepts/architecture/) | K05 |
| [节点注册：旧对象和新主机如何区分](https://kubernetes.io/docs/concepts/architecture/nodes/) | K81 |
| [双向通信：为什么能查询但不能 exec](https://kubernetes.io/docs/concepts/architecture/control-plane-node-communication/) | K277、K380 |
| [控制器：观察、比较、写回各在哪里](https://kubernetes.io/docs/concepts/architecture/controller/) | K160 |
| [租约：心跳和选主为什么不是同一件事](https://kubernetes.io/docs/concepts/architecture/leases/) | K82 |
| [云控制器：谁实现外部资源同步](https://kubernetes.io/docs/concepts/architecture/cloud-controller/) | K87 |
| [cgroup v2：统一层级、驱动配合与指标口径](https://kubernetes.io/docs/concepts/architecture/cgroups/) | K368 |
| [自愈：重启、补副本、恢复存储的边界](https://kubernetes.io/docs/concepts/architecture/self-healing/) | K363 |
| [回收：对象依赖与节点镜像回收要分开核](https://kubernetes.io/docs/concepts/architecture/garbage-collection/) | K271、K391 |
| [混合版本：本实例没有的 API 如何处理](https://kubernetes.io/docs/concepts/architecture/mixed-version-proxy/) | K38 |

### 节点参考（含父栏目 17 项）

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [节点参考总入口：校验子页和适用版本](https://kubernetes.io/docs/reference/node/) | K392 |
| [容器检查点：与训练进度、卷快照有什么区别](https://kubernetes.io/docs/reference/node/kubelet-checkpoint-api/) | K390 |
| [内核条件：版本号和所需能力如何分开验证](https://kubernetes.io/docs/reference/node/kernel-version-requirements/) | K382 |
| [DRA 标准设备属性：谁公布、谁消费](https://kubernetes.io/docs/reference/node/dra-standard-device-attributes/) | K388 |
| [CRI 迁移：还有哪些组件依赖 Docker 接口](https://kubernetes.io/docs/reference/node/topics-on-dockershim-and-cri-compatible-runtimes/) | K384 |
| [Pod 级资源管理：预算如何分到容器](https://kubernetes.io/docs/reference/node/pod-level-resource-managers/) | K386 |
| [节点标签：自动填充的字段是否总能用于选择](https://kubernetes.io/docs/reference/node/node-labels/) | K383 |
| [配置目录：合并、默认值和最终生效顺序](https://kubernetes.io/docs/reference/node/kubelet-config-directory-merging/) | K376 |
| [本地目录：配置、数据、插件各存在哪里](https://kubernetes.io/docs/reference/node/kubelet-files/) | K349 |
| [同步循环：没有新 YAML 时谁发现退出](https://kubernetes.io/docs/reference/node/kubelet-sync-loop/) | K359 |
| [重启影响：进程、运行时、主机各保留什么](https://kubernetes.io/docs/reference/node/what-happens-on-restart/) | K361 |
| [本机 Pod 接口：缓存何时可读、慢消费者如何恢复](https://kubernetes.io/docs/reference/node/kubelet-pods-api/) | K360 |
| [本地监督：与控制面 Lease 有什么不同](https://kubernetes.io/docs/reference/node/systemd-watchdog/) | K362 |
| [设备插件版本：升级和重新注册如何衔接](https://kubernetes.io/docs/reference/node/device-plugin-api-versions/) | K387 |
| [节点状态：哪些资源可分配，谁报告压力](https://kubernetes.io/docs/reference/node/node-status/) | K350 |
| [系统调用过滤：默认配置和本机配置如何选取](https://kubernetes.io/docs/reference/node/seccomp/) | K389 |
| [Swap：节点支持与容器允许使用的区别](https://kubernetes.io/docs/reference/node/swap-behavior/) | K370 |

### ACK 节点与节点池（A02 下面的 11 个直接入口）

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [节点系统镜像：内核、驱动与生命周期约束](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/overview-of-os-images/) | A281 |
| [节点池：模板与存量实例如何保持一致](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/node-pool-overview/) | A106 |
| [节点管理：添加、移除和排空分别改变什么](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/overview-of-node-management/) | A282、A285 |
| [智能托管：自动供给与普通节点池有何区别](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/auto-mode-node-pool) | A109 |
| [灵骏：节点与训练网络如何联合验收](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/lingjun-node-pools/) | A162 |
| [混合云：注册成功后哪些数据路径仍需打通](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/hybrid-cloud-node-pool/) | A286 |
| [边缘节点：弱网下谁保存本地状态](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/edge-node-pool/) | A287、A289 |
| [虚拟节点：谁负责实例创建和资源限制](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/virtual-node-overview/) | P17 |
| [节点池实践：滚动变更时怎样保留可调度容量](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/best-practices-for-nodes-and-node-pools/) | A290、A293 |
| [节点 FAQ：逐问提取独有的条件和限制](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/faq-about-node-management) | A291、A292 |
| [节点异常：检测、修复和服务恢复如何分别证明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/node-troubleshooting) | A275 |

### 资源调整与节点池策略（补充入口，不代表完整栏目）

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [原地调整与运行状态：为何节点确认了请求，仍须对照运行配置、父级额度和 CPU 用量差值？](https://kubernetes.io/docs/tasks/configure-pod-container/resize-container-resources/) | K13、K365 |
| [独占 CPU 调整：能修改普通 CPU 配额，为什么不代表独占容器可以改变核数？](https://kubernetes.io/docs/tasks/configure-pod-container/resize-exclusive-cpus/) | K366 |
| [CPU Manager 策略与整核约束：剩四个逻辑 CPU 时，怎样区分缺完整物理核和可分配请求不足？](https://kubernetes.io/docs/tasks/administer-cluster/cpu-management-policies/) | K355、K367 |
| [节点池配置变更：节点池变更期间，为什么可分配量较少的节点反而能接受追加请求？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/customize-the-kubelet-configurations-of-a-node-pool) | A108、A278 |
| [VPA 推荐与更新：相同的 cpu.max 为什么对应两种更新状态？如何追查重建来源？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/vertical-pod-autoscaling) | A37、A279 |
| [托管拓扑感知前提：为什么不能从 CPU Policy 为 none 推断是否启用了拓扑调度？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/topology-aware-cpu-scheduling) | A272、A280 |

### 运行时、Swap 指标与节点进出（补充入口）

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [运行时与驱动选择：RuntimeConfig 返回了驱动、未实现和连接失败，kubelet 分别如何处理？](https://kubernetes.io/docs/setup/production-environment/container-runtimes/) | K369 |
| [自动计算 Swap 额度：为什么两个 Burstable Pod 的内存请求相同，一个得到 1 GiB，另一个为零？](https://kubernetes.io/docs/concepts/cluster-administration/swap-memory-management/) | K35、K371、K372 |
| [排空和工作负载接替：节点只剩 DaemonSet 时，为什么仍不宜继续维护第二台？](https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/) | K51、K373 |
| [已有 ECS 入池：自动添加和手动添加对系统盘、原有操作系统与验证责任有何区别？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/add-existing-ecs-instances-to-an-ack-cluster) | A283 |
| [指定移除与优雅退出：Pod 允许退出 40 分钟，为什么不代表自动排水能等到 35 分钟的检查点？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/remove-a-node-11) | A111、A284 |

### kubelet 启动、跨站点通信与自治（补充入口）

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [kubeadm 的服务单元：同样是 .conf，谁把环境文件展开成进程参数，谁才读取 kubelet 配置片段？](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/kubelet-integration/) | K374 |
| [主配置与片段目录：未指定目录、旧版本缺环境变量和后缀不对，分别如何影响片段读取？](https://kubernetes.io/docs/tasks/administer-cluster/kubelet-config-file/) | K375 |
| [配置默认值与驱逐阈值：文件间覆盖一个键与给缺失的驱逐信号补默认值有何区别？](https://kubernetes.io/docs/reference/config-api/kubelet-config.v1beta1/) | K74、K377、K379 |
| [运行配置的读取权限：为何不能因 configz 查询失败就断言配置没有生效？](https://kubernetes.io/docs/reference/access-authn-authz/kubelet-authn-authz/) | K76、K378 |
| [跨站点 Service 排障：后端看到 SYN 并发出回复，客户端仍超时，如何继续缩小回程范围？](https://kubernetes.io/docs/tasks/debug/debug-application/debug-service/) | K141、K381 |
| [混合云节点自治：云端发布新版本时失联站点能看到什么？保留进程与 API 缓存命中有何区别？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/enable-node-autonomy-for-hybrid-cloud-node-pools) | A288 |

### Agones 正式版导航

G 编号只对应问题表中的具体案例。例如 G07 验证固定数量的缓冲策略，不能代替百分比、Webhook、Wasm 等其他策略的核对。下表保留各入口的验收问题，G35–G114 继续拆解接入、运行和版本条件。

#### 平台定位

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [平台定位：普通 Pod 管理之外还需要哪些对局语义](https://agones.dev/site/docs/overview/) | G01、G20 |

#### 前置知识

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [前置知识：镜像、容器端口、节点和 UDP 分别负责什么](https://agones.dev/site/docs/prerequisite-knowledge/) | G21 |

#### 集群准备与安装

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [安装路径：哪些资源归集群，哪些交给工作负载](https://agones.dev/site/docs/installation/) | G11 |
| [集群准备：节点容量和可用端口如何规划](https://agones.dev/site/docs/installation/creating-cluster/) | G12 |
| [GKE：节点池、网络和防火墙有哪些前置条件](https://agones.dev/site/docs/installation/creating-cluster/gke/) | G70 |
| [EKS：节点和安全组如何允许游戏客户端回包](https://agones.dev/site/docs/installation/creating-cluster/eks/) | G71 |
| [AKS：节点网络及入站规则如何核对](https://agones.dev/site/docs/installation/creating-cluster/aks/) | G72 |
| [OKE：子网、节点和访问条件如何核对](https://agones.dev/site/docs/installation/creating-cluster/oke/) | G73 |
| [Minikube：本地可访问为何不能证明公网可达](https://agones.dev/site/docs/installation/creating-cluster/minikube/) | G74 |
| [组件安装：控制器、扩展 API 和分配服务如何验证](https://agones.dev/site/docs/installation/install-agones/) | G13 |
| [YAML：哪些集群级资源与证书要随版本维护](https://agones.dev/site/docs/installation/install-agones/yaml/) | G14 |
| [Helm：如何判断 values 已被渲染并生效](https://agones.dev/site/docs/installation/install-agones/helm/) | G15 |
| [Terraform：基础设施与 Agones 的依赖怎么表达](https://agones.dev/site/docs/installation/terraform/) | G75 |
| [GKE 模块：如何分开检查建集群和安装组件的失败](https://agones.dev/site/docs/installation/terraform/gke/) | G76 |
| [EKS 模块：身份与网络的依赖顺序是什么](https://agones.dev/site/docs/installation/terraform/eks/) | G77 |
| [AKS 模块：提供方参数和集群访问如何衔接](https://agones.dev/site/docs/installation/terraform/aks/) | G78 |
| [OKE 模块：网络、身份和模块版本如何对齐](https://agones.dev/site/docs/installation/terraform/oke/) | G79 |
| [安装验收：控制器运行和对局可分配相差哪几步](https://agones.dev/site/docs/installation/confirm/) | G16 |
| [升级：如何核对 Kubernetes 兼容性、API 与存量对局](https://agones.dev/site/docs/installation/upgrading/) | G17 |

#### 入门

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [入门路径：单服、服组与容量控制按什么顺序观察](https://agones.dev/site/docs/getting-started/) | G80 |
| [创建单服：何时获得连接地址，客户端用哪个端口](https://agones.dev/site/docs/getting-started/create-gameserver/) | G18 |
| [创建 Fleet：哪个控制器维护实例数](https://agones.dev/site/docs/getting-started/create-fleet/) | G19 |
| [自动伸缩入门：已分配和可用数如何驱动目标](https://agones.dev/site/docs/getting-started/create-fleetautoscaler/) | G47 |
| [Webhook 策略：请求、响应、超时怎样影响扩缩容](https://agones.dev/site/docs/getting-started/create-webhook-fleetautoscaler/) | G51 |
| [Wasm 策略：如何核实特性阶段、模块输入与加载失败](https://agones.dev/site/docs/getting-started/create-wasm-fleetautoscaler/) | G52 |
| [Go 接入：从进程启动到响应终止如何调用 SDK](https://agones.dev/site/docs/getting-started/edit-first-gameserver-go/) | G27 |

#### 使用指南与 SDK

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [生产指南：运行时、网络与观测如何串起来](https://agones.dev/site/docs/guides/) | G66 |
| [特性阶段：默认开关、兼容和废弃如何判断](https://agones.dev/site/docs/guides/feature-stages/) | G103 |
| [生产建议：节点隔离、端口、安全与容量如何取舍](https://agones.dev/site/docs/guides/best-practices/) | G81 |
| [GKE 专项：哪些优化依赖特定云设施](https://agones.dev/site/docs/guides/best-practices/gke/) | G82 |
| [服务端 SDK：就绪、心跳、关闭各改变什么](https://agones.dev/site/docs/guides/client-sdks/) | G03、G29、G33 |
| [Unreal：引擎生命周期与 SDK 回调怎样对应](https://agones.dev/site/docs/guides/client-sdks/unreal/) | G84 |
| [Unity：专用服务端如何接入状态和健康信号](https://agones.dev/site/docs/guides/client-sdks/unity/) | G85 |
| [C++：如何组织连接、回调与退出](https://agones.dev/site/docs/guides/client-sdks/cpp/) | G86 |
| [Go：如何处理连接失败、监听更新和终止](https://agones.dev/site/docs/guides/client-sdks/go/) | G28、G31、G87 |
| [C#：异步调用失败如何传回游戏循环](https://agones.dev/site/docs/guides/client-sdks/csharp/) | G88 |
| [Node.js：事件循环阻塞如何影响心跳](https://agones.dev/site/docs/guides/client-sdks/nodejs/) | G89 |
| [Rust：如何管理异步任务与连接生命周期](https://agones.dev/site/docs/guides/client-sdks/rust/) | G90 |
| [Python：依赖、连接和状态监听如何配合](https://agones.dev/site/docs/guides/client-sdks/python/) | G91 |
| [REST：不使用语言 SDK 时请求和流如何处理](https://agones.dev/site/docs/guides/client-sdks/rest/) | G92 |
| [本地 SDK：哪些行为可以模拟、哪些依赖真实集群](https://agones.dev/site/docs/guides/client-sdks/local/) | G34 |
| [Windows 节点：镜像、调度和端口行为有哪些差异](https://agones.dev/site/docs/guides/windows-gameservers/) | G83 |
| [Fleet 更新：为什么旧版本实例仍然存在](https://agones.dev/site/docs/guides/fleet-updates/) | G09、G57 |
| [健康检查：谁发送心跳，失联后谁替换实例](https://agones.dev/site/docs/guides/health-checking/) | G30、G32 |
| [计数器与列表：多房间容量如何表达，哪些更新会竞争](https://agones.dev/site/docs/guides/counters-and-lists/) | G49 |
| [本地游戏服：本机进程如何和集群中的对象关联](https://agones.dev/site/docs/guides/local-game-server/) | G45 |
| [延迟探测：如何选区，为什么探测值不是局内延迟](https://agones.dev/site/docs/guides/ping-service/) | G44 |
| [监控：区分当前可用实例和累计状态变化](https://agones.dev/site/docs/guides/metrics/) | G08、G69 |
| [Kubernetes API 客户端：发现、鉴权和监听怎么配合](https://agones.dev/site/docs/guides/access-api/) | G37 |
| [故障定位：从无法启动到客户端连不上的证据顺序](https://agones.dev/site/docs/guides/troubleshooting/) | G43、G67、G68 |

#### 外部系统接入

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [接入模式：匹配系统和游戏服分别掌握什么状态](https://agones.dev/site/docs/integration-patterns/) | G41 |
| [请求分配：匹配完成后如何选择一台空闲服](https://agones.dev/site/docs/integration-patterns/allocation-from-fleet/) | G04、G35 |
| [主动注册：谁保持注册信息有效，断开后怎么办](https://agones.dev/site/docs/integration-patterns/matchmaker-registration/) | G40 |
| [灰度：如何选择新版本并避免打断旧局](https://agones.dev/site/docs/integration-patterns/canary-testing/) | G58 |
| [进程复用：何时可以重新声明就绪](https://agones.dev/site/docs/integration-patterns/reusing-gameservers/) | G10、G60 |
| [高密度实例：怎样分配端口并控制共享故障域](https://agones.dev/site/docs/integration-patterns/high-density-gameservers/) | G54 |
| [玩家容量：如何按剩余席位接纳新玩家](https://agones.dev/site/docs/integration-patterns/player-capacity/) | G50 |

#### 语言教程

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [教程：从游戏主循环到镜像交付需要什么](https://agones.dev/site/docs/tutorials/) | G93 |
| [Rust 示例：连接、心跳、终止如何串联](https://agones.dev/site/docs/tutorials/simple-gameserver-rust/) | G94 |
| [Node.js 示例：异步事件与进程退出如何配合](https://agones.dev/site/docs/tutorials/simple-gameserver-nodejs/) | G95 |
| [C++ 示例：编译、启动、收包和退出如何衔接](https://agones.dev/site/docs/tutorials/simple-gameserver-cpp/) | G96 |

#### 资源与 API 参考

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [参考入口：对象声明、观测状态及一次性请求怎样区分](https://agones.dev/site/docs/reference/) | G22 |
| [GameServer：地址、端口策略和状态谁负责](https://agones.dev/site/docs/reference/gameserver/) | G06、G25、G42 |
| [Fleet：模板、副本和更新策略怎样关联](https://agones.dev/site/docs/reference/fleet/) | G23、G59 |
| [GameServerAllocation：并发冲突、查询缓存和返回值怎么解释](https://agones.dev/site/docs/reference/gameserverallocation/) | G05、G26、G36、G39 |
| [FleetAutoscaler：缓冲区和上下限如何形成目标](https://agones.dev/site/docs/reference/fleetautoscaler/) | G07、G48、G53 |
| [API 字段：如何按资源组及版本追踪子结构和默认值](https://agones.dev/site/docs/reference/agones_crd_api_reference/) | G24、G104 |

#### 示例

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [示例索引：提取可复用的接入步骤与依赖](https://agones.dev/site/docs/examples/) | G97 |
| [自定义控制器：什么场合需要另写协调循环](https://agones.dev/site/docs/examples/custom-controller/) | G101 |
| [SuperTuxKart 示例：怎样接入现有专服的启动参数和网络](https://agones.dev/site/docs/examples/supertuxkart/) | G98 |
| [Xonotic 示例：怎样对照现有服务端与 SDK 适配层](https://agones.dev/site/docs/examples/xonotic/) | G99 |

#### 高级架构与运维

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [高级主题：什么时候需要跨节点或跨集群设计](https://agones.dev/site/docs/advanced/) | G63 |
| [架构：控制循环、分配入口、玩家流量如何分开](https://agones.dev/site/docs/advanced/system-diagram/) | G02 |
| [调度和扩缩：装箱与分散怎样影响节点回收](https://agones.dev/site/docs/advanced/scheduling-and-autoscaling/) | G55 |
| [高可用：控制器选主和分配服务冗余分别保护什么](https://agones.dev/site/docs/advanced/high-availability-agones/) | G62 |
| [中断：维护期间哪些动作仍会影响在局玩家](https://agones.dev/site/docs/advanced/controlling-disruption/) | G61 |
| [CPU 与内存：如何给游戏进程和辅助容器定预算](https://agones.dev/site/docs/advanced/limiting-resources/) | G56 |
| [集群外开发：如何连接、映射地址和处理失联](https://agones.dev/site/docs/advanced/out-of-cluster-dev-server/) | G46 |
| [Allocator：gRPC、REST 和 Kubernetes API 入口如何选择](https://agones.dev/site/docs/advanced/allocator-service/) | G38 |
| [多集群：怎样比较原生策略与网格入口及故障回退](https://agones.dev/site/docs/advanced/multi-cluster-allocation/) | G64、G65 |
| [服务账号：游戏进程与 SDK 分别需要哪些权限](https://agones.dev/site/docs/advanced/service-accounts/) | G102 |

#### 常见问题

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [常见问题：提取限制、例外及其他栏目未讲的故障模式](https://agones.dev/site/docs/faq/) | G100、G108 |

#### 第三方资料

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [第三方资料：区分官方约定与社区示例的适用版本](https://agones.dev/site/docs/third-party-content/) | G109 |
| [视频：哪些架构经验可以用当前接口验证](https://agones.dev/site/docs/third-party-content/videos-and-presentations/) | G110 |
| [文章：如何复核历史参数与现行默认值的差异](https://agones.dev/site/docs/third-party-content/articles/) | G111 |
| [访谈：哪些设计动机能对应到现有约束](https://agones.dev/site/docs/third-party-content/podcasts/) | G112 |
| [社区示例：部署假设和依赖边界是什么](https://agones.dev/site/docs/third-party-content/examples/) | G113 |
| [工具和库：版本、维护情况与替换成本如何判断](https://agones.dev/site/docs/third-party-content/libraries-tools/) | G114 |

#### 贡献与演进

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [贡献流程：如何追踪一个设计从提案到发布](https://agones.dev/site/docs/contribute/) | G105 |
| [功能提案：怎样读动机、替代方案与兼容性](https://agones.dev/site/docs/contribute/agones-feature-proposal/) | G106 |
| [文档贡献：如何核对生成的参考文档与版本](https://agones.dev/site/docs/contribute/documentation-editing-contribution/) | G107 |

### 本批次的跨章节对照入口

| 官网入口与还要回答的问题 | 对照编号 |
|---|---|
| [Pod 级资源声明：同一节点还剩 2500m 时，两个容器的三种预算怎样过滤？](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/) | K23、K385 |
| [沿一次发布读懂控制面：为什么接受了变更却没有新 Pod：模板已写入，为什么调度器却看不见任何新 Pod？](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/) | K216、K393 |
| [三台控制面坏了两台，哪些东西还能工作：三台控制面失去两台时，旧服务与新绑定分别依赖什么？](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/ha-topology/) | K394 |
| [组调度与门控：单个 Pod 放得下，为什么整组仍须等，抢占能解除门控吗？](https://kubernetes.io/docs/concepts/scheduling-eviction/gang-scheduling/) | K252、K395 |
| [压力驱逐：如何区分根本没绑定、绑定后未接纳与运行后驱逐？](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/) | K272、K396 |
| [同一秒，新请求成功而老连接断开：旧端点终止后新连接和原长连接为什么会走向不同结果？](https://kubernetes.io/docs/concepts/services-networking/endpoint-slices/) | K86、K397 |
| [从对象到进程：为什么 Pod 重建才读到新值：如何区分绑定、挂接、发布、文件轮换与进程重读？](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) | K22、K398 |
| [用户创建成功，Operator 为什么仍然报拒绝：为什么创建自定义资源成功不能证明控制器能创建 Job？](https://kubernetes.io/docs/tasks/debug/debug-cluster/audit/) | K27、K399 |
| [把二十秒拆开，而不是相加四个 P99：怎样在发布的同一时间窗区分客户端等待、流控与控制器积压？](https://kubernetes.io/docs/concepts/cluster-administration/flow-control/) | K286、K400 |
| [节点失联后，谁负责补，补的是哪个身份：节点失联后重建什么，哪种写入仍可能重复？](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/) | K169、K401 |
| [参考手册的读法：如何区分帮助文本、发现接口、schema、实际开关和节点状态？](https://kubernetes.io/docs/reference/) | K402 |
| [特性与版本：接口已经稳定还要查哪些组件的门控？](https://kubernetes.io/docs/reference/command-line-tools-reference/feature-gates/) | K184、K403 |
| [同一个发布脚本，四个入口别混在一起：用哪个身份、在哪个入口确认凭据过期或策略拒绝？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/authorization-overview/) | A06、A294 |
| [Pod 全绿，公网为什么仍返回 503：端点都 Ready 却无健康后端，如何区别入口探测与出口问题？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/network/) | A04、A295 |
| [从 A 恢复到 B：备份结束，为什么订单还写不进去：恢复出同名空盘如何发现，什么时候才可恢复写入？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/backup-center-overview/) | A08、A296 |
| [灵骏计算网：设备已经可见，如何证明真正用上所需的通信路径？](https://help.aliyun.com/zh/ack/ack-lingjun-managed-clusters/) | P03、A297 |
| [训练角色与预热：从任务提交到第一个 batch，怎么把队列等待和冷读分开？](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/) | P04、A298 |
| [资源已下发，能宣布异地接管吗：资源已下发，跨站切换前怎么证明不会同时写入？](https://help.aliyun.com/zh/ack/distributed-cloud-container-platform-for-kubernetes/) | P05、A299 |
| [断网四小时，重连时哪份状态算数：断网期间哪些状态还能用，分层升级如何验收？](https://help.aliyun.com/zh/ack/ack-edge/) | P02、A300 |
| [工作流归档：工作流已删除，日志、状态与制品分别从哪里恢复？](https://help.aliyun.com/zh/ack/ack-argo-workflow-cluster/product-overview/) | P06、A301 |
| [虚拟节点容量：控制器允许八路并发，为什么只有四个实例获得地址？](https://help.aliyun.com/zh/ack/serverless-kubernetes/) | P07、A302 |
| [冷启动时间线：应用只花了 180ms，网关为什么等了 11 秒？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/knative-overview/) | A09、A303 |
| [遥测与诊断时差：采集没赶上首次请求时，零增量能证明没有流量吗？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/observability-overview/) | A10、A304 |
| [复制环境前，先确定哪些状态绝不能一起复制：复制模板和恢复会话时为何要分别验证身份、快照和外部提交？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/agent-substrate/) | A276、A305 |
| [接口与责任边界：云管理请求成功后，怎么找内部资源对应的证据？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/) | P01、A306 |
| [组件维护：旧组件能否继续解码新对象，回退前要保留什么？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/component-overview) | A07、A307 |
| [Windows 工作负载：哪些 Windows 日志和设备能力不能照搬 Linux？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/windows-containers/) | A19、A308 |
| [图形应用：如何区分 GPU 计算、渲染、编码与客户端显示？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/graphical-application/) | A21、A309 |
| [镜像交付：应用市场里的模板在隔离环境需要哪些交付依赖？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/marketplace/) | A18、A310 |
| [容量与技术计量：为什么配额无余量时仍可能有一半 GPU 没在产帧？](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/cost-management-suite-overview/) | A12、A311 |

## 三、从页面到知识点的验收

1. 固定文档版本、栏目和日期，先补齐该栏目可见目录、页内下级链接和生成参考。新旧链接归一化；打不开、改名、重定向、仅有索引的都要留下待查记录。
2. 按页面拆成“机制、前置条件、行为与参数、失败分支、例外和版本”。每项标明正文小节和检验问题。已登记的同一个地址允许对应多个子问题；不能只用一个案例关闭整页。
3. 检查文章是否能让读者从零开始复述组件分工、通信和状态归属，顺着一次请求或状态变化推演正常时序，再解释设计取舍、可观察信号和至少一个相反案例。任务与命令还应解释参数作用、读写影响、预期输出和误判条件。只有标题、命令列表或外链时仍需深化。
4. ACK 每个技术点补问：哪些属于上游、哪些由云产品接管、依赖何种插件或外部资源、换到自建如何验证？同一通用原理优先复用站内文章，云上补差异。Agones 每项再区分原生资源、扩展控制器、游戏端 SDK 和业务后端的责任。以三站当前技术文档为目标；预览、废弃、不可验证项单独处理。
5. 按[文章进度](./progress.md)的编号继续核对。发现新缺口时在对应站点下补任务；目录尚未逐站清点完、页内子问题尚未验完时，不估算剩余轮数。

**可复述检验：** 只给出“Pod 仍 Running，ACK 提示节点已修复，用户收到 503”，读者能否指出谁判定了什么？先用 UID 和容器 ID 区分容器重启与副本替换；再核本机与 API 的观测时差、就绪条件、EndpointSlice 和外部后端；最后解释即便节点修好，为什么不保证恢复了旧会话或请求。对应 K359–K364、A25、A275。若没有云平台，仍要能沿同一条链检查。

在仓库根目录运行 `node scripts/checks/verify-kubernetes-ack-map.mjs`。该检查只验证已登记的链接与章节，并对上面已列入口做双向核对，不会自动发现官网新增内容，也不评价正文是否讲透。
