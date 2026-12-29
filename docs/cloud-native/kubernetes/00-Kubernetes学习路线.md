---
title: "K8s 学习路线"
sidebar_label: "00. Kubernetes 完整知识索引"
sidebar_position: 0
description: "按架构、对象、运维和扩展查阅 Kubernetes 全部专题；初学者可先读一次发布的六个阶段。"
tags: [Kubernetes, 学习路线]
date: 2026-07-24
categories: 云原生
---

# K8s 学习路线

**第一次读**：[跟着一次发布走六步](./01-从一个Pod开始读懂集群.md)。本页保留完整目录，适合按对象查阅。

**专题直达**：[网络与服务发现](../../networking/kubernetes/00-Kubernetes网络学习路线.md) · [存储与数据管理](../../storage/kubernetes/00-Kubernetes存储学习路线.md) · [身份与安全](./security/00-集群身份与安全路线.md) · [集群运维](./operations/00-部署与集群运维路线.md) · [生态与 Agones](./ecosystem/00-生态与工作负载选型.md) · [异构设备与调度](../../gpu/cluster/00-Kubernetes-GPU集群学习路线.md)

如果从 [Kubernetes 官方文档](https://kubernetes.io/docs/home/)过来，可以按下面五种目的选入口。这里沿技术问题组织内容，示例独立编写。官方任务中的命令和字段先对照目标集群版本，再判断是否依赖插件、特性门控和权限。

| 要弄懂什么 | 官网入口 | 站内先从哪里读 |
|---|---|---|
| 谁负责把节点变成可用容量 | [Getting started](https://kubernetes.io/docs/setup/) | [集群纳管](./operations/cluster/05-多环境集群新增节点纳管与验收.md)与[托管和自建对照](../public-cloud/alibaba-cloud/ack/02-从ACK手册到自建集群.md) |
| API 写成功后控制器如何得知变化 | [Concepts](https://kubernetes.io/docs/concepts/) | [版本与监听](./architecture/05-API对象版本与ListWatch.md) → [控制器实现](./extensions/development/05-client-go-informer源码分析.md) |
| 跨命名空间访问为何失败 | [Tasks](https://kubernetes.io/docs/tasks/) | [DNS 分层检查](../../networking/kubernetes/service-routing/09-Pod域名解析与CoreDNS排障.md) → [Service](../../networking/kubernetes/service-routing/02-Service.md) |
| 滚动发布时旧请求会不会断 | [Tutorials](https://kubernetes.io/docs/tutorials/) | [端点终止时间线](./pods-workloads/10-Pod终止与EndpointSlice摘流.md) |
| 字段属于哪个版本、谁管理这项配置 | [Reference](https://kubernetes.io/docs/reference/) | [API 发现与 explain](./commands/01-kubectl配置发现与字段解释.md) → [变更与字段冲突](./commands/03-kubectl声明式变更与安全删除.md) |

**按一次失败的扩容追下去：**

1. 没有新 Pod：从 ReplicaSet 事件区分[配额不足](./scheduling/10-LimitRange默认值与ResourceQuota准入.md)和[准入策略拒绝](./security/cluster/13-Pod安全准入与CEL校验.md)。连查询都排队时先看 [API 并发隔离](./architecture/06-APF请求排队与并发隔离.md)。
2. 有 Pod 但没有节点：先看[调度门](./scheduling/12-调度门控与Pending分层.md)，再算[额外开销](./scheduling/13-RuntimeClass与Pod额外开销.md)、[故障域](./scheduling/11-拓扑分布约束与故障域.md)和[节点供给](./operations/cluster/09-节点池与自动扩缩容.md)。
3. 已绑定却无法启动：先看[kubelet 如何接手](./pods-workloads/13-kubelet同步循环与节点重启.md)，再按事件区分[卷挂载](../../storage/kubernetes/volumes/10-存储容量调度与卷健康.md)与[Pod 地址](../../networking/kubernetes/cni/05-Pod地址分配与IPAM容量.md)。若失败的是 Service 创建，另查[服务地址池](../../networking/kubernetes/service-routing/10-ClusterIP分配与ServiceCIDR.md)。
4. 跑过又消失：辨别[驱逐与 OOM](./pods-workloads/11-节点压力驱逐与OOM辨别.md)和[节点失联](./operations/cluster/11-节点心跳关机与有状态接替.md)。回到[算力集群案例](../../projects/ai-cluster-internals/00-统一学习路线.md)估算剩余后端是否扛得住流量。

如果已经会创建资源，试着用同一个问题检验自己的理解：**控制台显示成功，下一步还有谁可能失败？**

| 看起来成功的步骤 | 下一步要找的证据 |
|---|---|
| 创建了一个自定义数据库对象 | 按数据来源区分持久化对象和即时查询 |
| 查询标签能找出三份副本 | [控制器选择](./controllers/01-概述.md)与[所有者引用](./scheduling/07-垃圾收集.md)：它们真的由同一个对象替换和清理吗？ |
| 主机上已经有镜像 | [拉取策略与节点缓存](../containers/images/05-从镜像拉取到容器启动与节点缓存.md)：这次能复用吗？ → [CRI 与沙箱](../containers/interfaces/02-容器运行时接口-CRI.md)：能创建隔离环境吗？ |
| 网关已经有地址 | [路由绑定](../../networking/kubernetes/service-routing/05-Gateway-API.md)：允许挂载路由与允许访问跨命名空间后端是一回事吗？ |
| 已有一份持久化数据 | [PV 与 PVC](../../storage/kubernetes/volumes/07-持久化卷.md)：换一台节点还能接回原来的数据吗？ |

**从一份 YAML 读到真实运行结果**：选下面一行，先预测右边的问题，再读对应文章。每行都能独立阅读。

| 场景 | 先看字段，再看执行者 | 最后用什么判断 |
|---|---|---|
| 预演成功，发布失败 | [字段与权限](./commands/01-kubectl配置发现与字段解释.md) → [服务端应用与补丁](./commands/03-kubectl声明式变更与安全删除.md) | 比较提交方式、管理者和字段冲突路径 |
| GPU 服务仍能访问，新版本一直不上线 | [Deployment 更新预算](./controllers/02-Deployment.md) → [rollout 与 HPA](./commands/05-kubectl工作负载发布与节点维护.md) | 哪个修订在接流？还有卡供新旧组并存吗？ |
| 同一组副本，只有部分升级 | [StatefulSet 分区](./controllers/03-StatefulSet.md)与[DaemonSet 节点覆盖](./controllers/04-DaemonSet.md) | 是按序号保留旧版本，还是新代理无法绑定？ |
| 批任务超时 | [Job 的终态](./controllers/06-Job.md) → [等待与退出条件](./commands/06-kubectl权限指标等待与原始API.md) | 失败的 Pod、失败的 Job、失败的查询各是什么证据？ |
| 异地恢复后文件不见了 | [存储类](../../storage/kubernetes/volumes/08-StorageClass.md) → [逐卷恢复](./operations/cluster/10-应用备份与跨集群恢复.md) | 谁搬了文件，恢复到了哪个业务序号？ |
| 卷已绑定，训练却读不到数据或换节点后变慢 | [核对挂载与进程权限](../../storage/training-data-plane/01-训练数据从对象存储到GPU的一次完整路径.md) → [追踪预热与缓存位置](../../storage/training-data-plane/08-Fluid数据集编排预热与缓存故障定位.md) → [检查分片与队列](../../storage/training-data-plane/03-PyTorch-DataLoader-多进程预取Pinned-Memory与H2D.md) | 卡在卷交付、文件读取还是准备下一批？ |
| 入口能看到客户端，应用却只看到网关 IP | [画出两段连接](../../networking/kubernetes/service-routing/13-客户端真实IP与多级代理信任边界.md) → [核对可信地址与限流键](../../networking/load-balancing-proxy/nginx/04-production/09-Nginx限流限连鉴权WAF与安全加固.md) → [核实监听与后端类型](../public-cloud/alibaba-cloud/load-balancing/01-SLB产品族ALB-NLB-CLB与请求路径.md) | 是节点做了源地址转换，还是代理另起连接后没有正确传递请求来源？ |
| 两端策略都允许，连数据库仍超时 | [先算两端许可](../../networking/kubernetes/security/04-NetworkPolicy.md) → [对齐 SYN 与 SYN-ACK](../../networking/kubernetes/security/05-网络策略执行点与跨层丢包定位.md) → [核对回程目的端口](../public-cloud/alibaba-cloud/02-VPC交换机路由安全组与网络ACL.md) | 目标是否收到 SYN，回复包在哪个观察点消失？ |
| 域名能访问，指定 IPv6 却超时 | [核对 A/AAAA](../../networking/kubernetes/service-routing/09-Pod域名解析与CoreDNS排障.md) → [固定两族 VIP 和 Pod 目标](../../networking/kubernetes/service-routing/12-IPv4与IPv6双栈请求路径与分层排障.md) → [区分出口来源](../../networking/kubernetes/cni/06-Pod出站网络与固定出口排障.md) | 是客户端回退掩盖故障，还是同一副本的回包丢在另一条路径？ |
| 证书已经续签，客户端还是看到旧证书 | [定位申请阶段](../../networking/security/tls-pki/03-architecture-automation/14-ACME-cert-manager与Vault-PKI证书自动化.md) → [分清入口与回源](../../networking/security/tls-pki/03-architecture-automation/15-Kubernetes-Secret-Ingress-Gateway与证书轮换.md) → [验证双方信任](../../networking/security/tls-pki/03-architecture-automation/13-mTLS客户端证书服务身份与SPIFFE.md) | 证书存在哪里，谁在终止 TLS，哪一步能证明新连接已使用新证书？ |
| 创建 Pod 报 Webhook 证书错误 | [确认服务身份](./security/cluster/05-管理集群中的TLS.md) → [检查服务端证书和 caBundle](./extensions/01-api-operators/08-Admission-Webhook扩展.md) | 哪一段握手失败，为什么 Webhook 没收到业务请求？ |
| 改了数据库密码，旧副本正常，新副本认证失败 | [分清环境变量和投射卷](../../storage/kubernetes/volumes/04-Secret.md) → [核对外部挂载版本](../../storage/kubernetes/volumes/12-外部凭据CSI挂载与Secret同步.md)或[检查同步策略](../../automation/secrets-policy/sops-external-secrets/08-ExternalSecret映射模板与刷新.md) → [验证新建物理连接](../../automation/secrets-policy/sops-external-secrets/09-Kubernetes工作负载轮换与一致性.md) | 旧连接还活着、进程已加载新值、数据库接受新身份，分别用什么证明？ |
| 同一个镜像，换节点池之后启动失败 | [看处理器和调度约束](./scheduling/13-RuntimeClass与Pod额外开销.md) → [查沙箱创建记录](../containers/interfaces/02-容器运行时接口-CRI.md) → [对照卷和身份映射](./security/cluster/17-用户命名空间与容器身份映射.md) → [检查设备路径](../../sre/security/06-seccomp-AppArmor容器沙箱与设备访问控制.md) | 是没有合适节点、没有沙箱，还是沙箱内的进程无法访问模型或 GPU？ |
| 镜像能拉取，为什么上线却被拒绝 | [查平台清单](../containers/images/04-OCI索引Digest与离线镜像信任链.md) → [核对扫描和签名](../../automation/repositories/harbor/05-扫描SBOM签名与不可变制品.md) → [区分准入拒绝与节点拉取失败](./security/cluster/16-镜像签名验证与供应链准入.md) | 仓库许可、签发身份和节点下载分别由谁检查？ |
| Deployment 发布成功，新副本却没起来 | [查 ReplicaSet 事件与命名空间策略](./security/cluster/13-Pod安全准入与CEL校验.md) → [核对进程与卷权限](./security/cluster/15-安全上下文与容器进程权限.md) → [迁移额外校验](../public-cloud/alibaba-cloud/ack/02-从ACK手册到自建集群.md) | 没产生 Pod、节点拒绝启动和进程无法写缓存，各自能看到什么？ |
| 本地能读，CI 却报 401 或 403 | [选中的配置](./operations/access/04-kubeconfig与跨集群访问.md) → [凭据获取与更新](./security/cluster/10-kubeconfig和token认证.md) → [实际身份与权限](./commands/06-kubectl权限指标等待与原始API.md) → [拒绝发生在哪里](./operations/cluster/08-Kubernetes常见故障分层定位与只读取证.md) | 同名上下文是否代表同一主体？是谁拒绝了哪条请求？ |
| kubectl 很慢，偶尔出现 429 | [区分客户端限速](./operations/access/02-kubectl命令行工具.md) → [核对实际匹配和排队](./architecture/06-APF请求排队与并发隔离.md) → [看席位、拒绝和执行耗时](../../sre/observability/kubernetes/11-Kubernetes控制面核心指标与告警.md) → [复盘重连风暴](../../sre/incidents/11-API-Server间歇性卡顿-从秒级探针到LIST-WATCH重连风暴.md) | 时间花在请求发出前、队列里，还是在服务端执行？ |
| 节点能访问，业务 Pod 却超时 | [追踪出站地址和回包](../../networking/kubernetes/cni/06-Pod出站网络与固定出口排障.md) → [核对转换前后的连接](../../networking/commands/04-firewall-conntrack/19-conntrack命令详解.md) → [对照云上网络模式](../public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md) | 对端看见谁？扩容后是选错出口还是没有可用端口？ |
| 云上正常、IDC 超时 | [混合云节点与业务连通](../public-cloud/alibaba-cloud/ack/04-混合云节点注册与业务连通.md) | 如何把节点注册、日志回连、Pod 回程和断网自治分开验证？ |
| Pod 被驱逐，删日志后盘仍然满 | [追查写入和计量](../../storage/kubernetes/volumes/13-节点临时存储计量与磁盘空间追查.md) → [核对打开引用](../../operating-systems/linux/system-internals/05-filesystem-vfs/10-删除文件锁与空间异常.md) → [复查驱逐信号](./pods-workloads/11-节点压力驱逐与OOM辨别.md) | 谁在写哪块盘？是卷、容器、Pod 超限还是整机压力？ |
| 节点 Ready，批量启动仍很慢 | [读懂两段拉取计时](../containers/images/05-从镜像拉取到容器启动与节点缓存.md) → [检查回收与磁盘压力](./pods-workloads/11-节点压力驱逐与OOM辨别.md) → [确认新增副本接流量](./operations/cluster/09-节点池与自动扩缩容.md) | 时间花在排队、解包还是镜像以外的初始化？ |
| 训练 Pod 已补齐，进度却退了 | [两节点中断案例](../../ai-systems/training/job-lifecycle/00-训练任务维护与恢复学习路线.md) → [检查成组补位](./scheduling/14-从Workload到组合PodGroup.md) → [核对恢复日志](../../ai-systems/training/job-lifecycle/04-恢复验收拓扑基线与性能归因.md) | 谁负责重启，谁负责找回模型和数据位置？ |
| Pod 有第二张网卡，训练却很慢 | [对照网络与设备](../../networking/ai-fabric/production/01-Kubernetes-AI多网络架构.md) → [读取 NCCL 日志](../../networking/ai-fabric/production/07-训练网络全链路故障排查.md) → [核对端口流量](../../networking/ai-fabric/production/05-AI网络可观测性指标体系.md) | 引导连接走主网，就说明梯度也走主网吗？ |
| 节点 Ready 但 GPU 任务不能运行 | [核对设备注册](./ai-native/12-设备插件.md) → [判断调度与准入](../../gpu/cluster/troubleshooting/01-GPU%20Pod%20一直%20Pending%20的排查流程.md) → [追踪 Claim](../../gpu/cluster/dra/02-DRA%20集群安装与设备分配实践（v1.34+）.md)或[检查容器交付](../../gpu/cluster/device-management/03-Pod如何使用上GPU：Device%20Plugin与Container%20Toolkit.md) | 谁分配了具体设备？有分配记录就能证明正在计算吗？ |
| 普通请求成功，只有跨空间灰度请求返回 503 | [确认入口绑定](../../networking/kubernetes/service-routing/05-Gateway-API.md) → [确认实际分流](../service-mesh/istio/02-traffic/05-VirtualService-DestinationRule-Gateway-API-ServiceEntry与作用域.md) → [对照调用日志和端点](../service-mesh/istio/04-production/15-跨命名空间请求逐跳排障.md) | 首个错误来自哪里？为什么两个 Pod 就绪，代理却找不到 v2？ |
| 入口有地址，首条请求超时，重试却成功 | [区分 Service](../serverless-edge/serverless/02-Knative.md) → [确认版本](../serverless-edge/serverless/03-Knative-Serving.md) → [对齐请求和端点](../serverless-edge/serverless/08-从零副本到首个响应.md) | 第一条请求由谁接收？应用真的执行过它吗？ |
| 已经 Scheduled，为什么 kubelet 仍然拒绝 | [看拓扑提示和完整核](./scheduling/16-从节点绑定到NUMA拓扑准入.md) → [核对每域内存与大页](./scheduling/17-HugePages资源申请与节点内存分配.md) → [验证驻留页](../../operating-systems/linux/system-internals/04-memory-management/07-NUMA内存局部性.md) | 失败的是整机容量、单域对齐还是完整物理核约束？ |
| 节点空闲内存很多，为什么还报资源不足 | [检查默认请求与配额](./scheduling/10-LimitRange默认值与ResourceQuota准入.md) → [计算节点预留与有效请求](./scheduling/15-从节点预留到Pod可调度容量.md) → [核对新节点容量](./operations/cluster/09-节点池与自动扩缩容.md) | 被拒绝的是创建还是调度？预留和常驻 Pod 是否重复扣除？ |
| 副本目标翻倍，为什么节点来了还不接流 | [区分 Pending](./scheduling/12-调度门控与Pending分层.md) → [计算装箱](./operations/cluster/09-节点池与自动扩缩容.md) → [供给与初始化](./operations/cluster/14-从节点组到动态供给.md) | 空池模板符合需求吗？新节点的设备和业务何时可用？ |
| 控制台提示异常，Pod 已经重启 | [按状态定位](./troubleshooting/03-调试Kubernetes.md) → [事件归属](./commands/02-kubectl资源查询与事件诊断.md) → [上次退出和日志](./commands/04-kubectl-Pod调试与现场取证.md) | 发生在同一个 UID 吗？哪些证据需要从历史后端恢复？ |
| 模型反复加载，始终不接流 | [Init 重试](./pods-workloads/03-Init容器.md) → [Sidecar 启动](./pods-workloads/05-Sidecar容器.md) → [探针窗口](./pods-workloads/09-存活与就绪探针.md) | 谁重启了？是启动失败还是尚未就绪？ |
| 节点正常却读不到日志 | [TLS 引导与续期](./security/cluster/07-TLS-Bootstrap.md) → [证书申请与签发](./security/cluster/05-管理集群中的TLS.md) | 谁向谁发起连接？正在用哪张证书？ |
| 抢占后副本仍然排队 | [调度与提名](./scheduling/08-资源调度.md) → [心跳与节点替换](./operations/cluster/11-节点心跳关机与有状态接替.md) | 资源只是预留，还是已经绑定、真正可用？ |
| 一次请求有多次尝试，Pod 又重建了 | [逐次对齐入口、容器和引擎](../../sre/observability/kubernetes/13-从入口请求到容器实例与推理任务的日志追踪.md) → [复查旧 UID 的事件](./commands/02-kubectl资源查询与事件诊断.md) | 哪次尝试被受理？没有日志是没执行，还是记录已经不可见？ |
| 返回 200，模型回答却中途停止 | [区分总时限、静默和排空](../../networking/kubernetes/service-routing/14-长连接与流式请求的超时摘流和重试.md) → [核对协议结束信号](../../ai-systems/inference/commands/02-AI-HTTP与gRPC接口诊断.md) → [验证引擎取消](../../ai-systems/inference/runtime-troubleshooting/04-请求卡住-超时-取消与流式断连排查.md) | 断开时间与请求开始、最后读到数据还是旧后端摘流有关？ |
| 发布时只有部分入口请求失败 | [Pod 终止](./pods-workloads/10-Pod终止与EndpointSlice摘流.md) → [外部健康检查](../../networking/kubernetes/service-routing/08-LoadBalancer与MetalLB地址通告.md) | 谁仍在发新请求，谁只是在排空旧连接？ |
| 高峰过后副本不减少 | [资源指标](./commands/06-kubectl权限指标等待与原始API.md) → [HPA 多指标](./controllers/09-HPA.md) → [VPA 与预算](./controllers/11-VPA推荐更新模式与HPA协作.md) | 缺样本、稳定窗口和替补容量不足分别卡在哪一步？ |
| 更新路由成功，用户仍看到旧内容 | [IngressClass](../../networking/kubernetes/service-routing/04-Ingress.md) → [Gateway 跨空间授权](../../networking/kubernetes/service-routing/05-Gateway-API.md) → [验证新旧入口](../../networking/kubernetes/service-routing/07-迁移到Gateway-API.md) | 同一域名的请求实际发给了谁？ |
| 发布账号能写，为什么没创建 Pod | [RBAC](./security/identity/03-RBAC.md) → [验证回调](./security/cluster/03-ValidatingWebhook.md) → [请求审计](./security/cluster/14-API审计与请求追溯.md) | 哪个主体向哪个资源发出的哪一次请求被拒绝？ |

本专栏按 **Part I · 基础架构与核心抽象 → Part II · 平台能力与生产实践 → Part III · 扩展机制与新范式** 组织。

与 [Kubernetes GPU 集群专栏](../../gpu/cluster/00-Kubernetes-GPU集群学习路线.md) 可并行：本专栏打 K8s 底座，GPU 专栏侧重算力与推理。

学习原理章节的同时，建议使用 [Kubernetes 与容器命令参考库](./commands/00-Kubernetes与容器命令参考库学习路线.md)完成动手闭环。参考库将 `kubectl` 的 API 发现、查询、变更、Pod 调试、发布维护和权限/指标，与 Helm、Kustomize、kubeadm、etcdctl、crictl、ctr、nerdctl、Docker、Podman 和 runc/OCI 工具链结合起来。原理文章解释系统为什么这样设计，命令文章负责把对象、参数、输出、安全边界和排障证据连起来。

## 1. Part I · 基础架构与核心抽象 {/* #part-i--基础架构与核心抽象 */}

### 1.1 Kubernetes 架构 {/* #kubernetes-架构已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./architecture/00-本章导读.md) | 章节引言与目录 |
| [概述](./architecture/01-概述.md) | 控制面 / 节点 |
| [设计理念](./architecture/02-设计理念.md) | 分层与 API |
| [Etcd 解析](./architecture/03-Etcd解析.md) | 存储与一致性 |
| [资源对象](./architecture/04-资源对象.md) | 对象模型 |
| [API 对象版本与 List-Watch](./architecture/05-API对象版本与ListWatch.md) | 观察进度、重连、冲突和字段归属 |
| [APF 与 API 排队](./architecture/06-APF请求排队与并发隔离.md) | 按身份分类、队列隔离、并发席位与拒绝原因 |
| [多副本控制面与混合版本升级](./architecture/07-多副本控制面与混合版本升级.md) | 区分入口分流、跨版本转发与控制器选主 |
| [CRD 版本转换与存储迁移](./architecture/08-CRD版本转换与存储迁移.md) | 对照客户端表示与底层编码，判断旧版本何时可以退出 |

### 1.2 开放接口 {/* #开放接口已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./interfaces/00-本章导读.md) | 章节引言与目录 |
| [概述](./interfaces/01-概述.md) | CRI / CNI / CSI 总览 |
| [CRI](../containers/interfaces/02-容器运行时接口-CRI.md) | 容器运行时接口 |
| [CNI](../../networking/kubernetes/interfaces/03-容器网络接口-CNI.md) | 容器网络接口 |
| [CSI](../../storage/kubernetes/interfaces/04-容器存储接口-CSI.md) | 容器存储接口 |

### 1.3 Pod {/* #pod已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./pods-workloads/00-本章导读.md) | 章节引言与目录 |
| [概述](./pods-workloads/01-概述.md) | 什么是 Pod、单/多容器模式、资源共享 |
| [Pod 解析](./pods-workloads/02-Pod解析.md) | 结构、设计理念、与控制器关系 |
| [Init 容器](./pods-workloads/03-Init容器.md) | 顺序初始化、资源与排障 |
| [Pause 容器](./pods-workloads/04-Pause容器.md) | Infra 容器与命名空间共享 |
| [Sidecar 容器](./pods-workloads/05-Sidecar容器.md) | 边车模式与原生 Sidecar |
| [生命周期](./pods-workloads/06-Pod生命周期.md) | Phase、Condition、重启策略 |
| [Pod Hook](./pods-workloads/07-Pod-Hook.md) | postStart / preStop |
| [中断预算](./pods-workloads/08-Pod中断预算.md) | PDB 与自愿中断 |
| [探针](./pods-workloads/09-存活与就绪探针.md) | Liveness / Readiness / Startup |
| [终止与端点摘流](./pods-workloads/10-Pod终止与EndpointSlice摘流.md) | preStop、旧连接与终止时间线 |
| [驱逐与 OOM](./pods-workloads/11-节点压力驱逐与OOM辨别.md) | 用事件和容器状态区分中断来源 |
| [原地调整与生效验证](./pods-workloads/12-原地调整资源与生效验证.md) | 区分期望、分配、容器状态与用量 |
| [kubelet 同步循环与节点重启](./pods-workloads/13-kubelet同步循环与节点重启.md) | 从容器退出追到状态回写，区分进程、运行时和主机重启 |

### 1.4 集群资源管理 {/* #集群资源管理已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./scheduling/00-本章导读.md) | 章节引言与目录 |
| [概述](./scheduling/01-概述.md) | 机制总览 |
| [Node](./scheduling/02-Node.md) | 节点 |
| [Namespace](./scheduling/03-Namespace.md) | 命名空间 |
| [Label](./scheduling/04-Label.md) | 标签 |
| [Annotation](./scheduling/05-Annotation.md) | 注解 |
| [污点和容忍](./scheduling/06-污点和容忍.md) | Taint / Toleration |
| [垃圾收集](./scheduling/07-垃圾收集.md) | GC |
| [资源调度](./scheduling/08-资源调度.md) | 调度 |
| [服务质量等级](./scheduling/09-服务质量等级.md) | QoS |
| [默认请求与配额准入](./scheduling/10-LimitRange默认值与ResourceQuota准入.md) | 副本缺失、默认值与滚动峰值 |
| [拓扑分布与故障域](./scheduling/11-拓扑分布约束与故障域.md) | minDomains、maxSkew 与接替条件 |
| [调度门控与 Pending 分层](./scheduling/12-调度门控与Pending分层.md) | 先分辨尚未放行、无可行位置与节点启动失败 |
| [RuntimeClass 与 Pod 开销](./scheduling/13-RuntimeClass与Pod额外开销.md) | 计算沙箱预算，检查处理器与准入约束 |
| [Workload 与组合 PodGroup](./scheduling/14-从Workload到组合PodGroup.md) | 计算成组放置条件，分辨队列、调度和训练阻塞 |
| [从节点预留到 Pod 可调度容量](./scheduling/15-从节点预留到Pod可调度容量.md) | 从 MemTotal、守护进程预留和驱逐阈值算到 Init 峰值与调度余量 |
| [从节点绑定到 NUMA 拓扑准入](./scheduling/16-从节点绑定到NUMA拓扑准入.md) | CPU 独占、完整物理核、拓扑提示、准入失败和绑定验证 |
| [HugePages 资源申请与节点内存分配](./scheduling/17-HugePages资源申请与节点内存分配.md) | 普通内存预留、大页池、NUMA 余量与实际映射 |

### 1.5 控制器 {/* #控制器已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./controllers/00-本章导读.md) | 章节引言与目录 |
| [概述](./controllers/01-概述.md) | 工作负载总览 |
| [Deployment](./controllers/02-Deployment.md) | 无状态 |
| [StatefulSet](./controllers/03-StatefulSet.md) | 有状态 |
| [DaemonSet](./controllers/04-DaemonSet.md) | 每节点一份 |
| [RC / ReplicaSet](./controllers/05-ReplicationController与ReplicaSet.md) | 副本控制器 |
| [Job](./controllers/06-Job.md) | 分片、工作队列、失败策略与完成条件 |
| [CronJob](./controllers/07-CronJob.md) | 时区、错过计划、并发与历史清理 |
| [Ingress 控制器](./controllers/08-Ingress控制器.md) | 入口 |
| [HPA](./controllers/09-HPA.md) | 水平扩缩 |
| [准入控制器](./controllers/10-准入控制器.md) | Admission |
| [VPA](./controllers/11-VPA推荐更新模式与HPA协作.md) | 推荐值、更新方式与 HPA 协作 |
| [批任务从触发到结果提交](./controllers/12-批任务从触发到结果提交.md) | 从日历和队列追到 Pod、重试和业务结果 |

### 1.6 服务发现与路由 {/* #服务发现与路由已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](../../networking/kubernetes/service-routing/00-本章导读.md) | 章节引言与目录 |
| [概述](../../networking/kubernetes/service-routing/01-概述.md) | 总览 |
| [Service](../../networking/kubernetes/service-routing/02-Service.md) | 命名端口、EndpointSlice、虚拟地址与无头服务 |
| [拓扑感知路由](../../networking/kubernetes/service-routing/03-拓扑感知路由.md) | 区分本机硬约束、同区偏好和跨区回退 |
| [Ingress](../../networking/kubernetes/service-routing/04-Ingress.md) | Ingress |
| [Gateway API](../../networking/kubernetes/service-routing/05-Gateway-API.md) | Gateway API |
| [Gateway API 推理扩展](../../networking/kubernetes/service-routing/06-Gateway-API推理扩展.md) | 推理扩展 |
| [迁移到 Gateway API](../../networking/kubernetes/service-routing/07-迁移到Gateway-API.md) | 从 Ingress 迁移 |
| [LoadBalancer 与 MetalLB](../../networking/kubernetes/service-routing/08-LoadBalancer与MetalLB地址通告.md) | VIP 分配、通告、转发与 Local 策略 |
| [Pod DNS 与 CoreDNS](../../networking/kubernetes/service-routing/09-Pod域名解析与CoreDNS排障.md) | 跨命名空间解析、缓存与网络策略 |
| [ClusterIP 分配与 ServiceCIDR](../../networking/kubernetes/service-routing/10-ClusterIP分配与ServiceCIDR.md) | 分清三种地址和双栈扩段条件 |
| [CoreDNS 与节点本地缓存](../../networking/kubernetes/service-routing/11-CoreDNS与节点本地缓存.md) | 追踪一次查询，区分负缓存、上游故障与容量不足 |
| [IPv4 与 IPv6 双栈请求路径与分层排障](../../networking/kubernetes/service-routing/12-IPv4与IPv6双栈请求路径与分层排障.md) | 区分 DNS 选址、VIP 转发、Pod 监听和跨节点回程 |
| [客户端真实 IP 与多级代理信任边界](../../networking/kubernetes/service-routing/13-客户端真实IP与多级代理信任边界.md) | 区分连接对端、PROXY Protocol、XFF 和应用实际限流键 |
| [长连接与流式请求：超时、摘流和重试](../../networking/kubernetes/service-routing/14-长连接与流式请求的超时摘流和重试.md) | 用三组时间对照分析 SSE、gRPC、WebSocket 和发布断流 |

### 1.7 身份与权限认证 {/* #身份与权限认证已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./security/identity/00-本章导读.md) | 章节引言与目录 |
| [概述](./security/identity/01-概述.md) | 总览 |
| [ServiceAccount](./security/identity/02-ServiceAccount.md) | 服务账号 |
| [RBAC](./security/identity/03-RBAC.md) | 基于角色的访问控制 |
| [SPIFFE](./security/identity/04-SPIFFE.md) | 工作负载身份 |
| [SPIRE](./security/identity/05-SPIRE.md) | SPIFFE 运行时 |
| [工作负载身份联邦](./security/identity/06-工作负载身份联邦与临时凭证.md) | OIDC、角色信任、临时凭证与轮换 |

### 1.8 网络 {/* #网络已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](../../networking/kubernetes/cni/00-本章导读.md) | 章节引言与目录 |
| [概述](../../networking/kubernetes/cni/01-概述.md) | 网络模型总览 |
| [Flannel](../../networking/kubernetes/cni/02-Flannel.md) | 子网分配与不同转发后端 |
| [Calico](../../networking/kubernetes/cni/03-Calico.md) | 路由、封装选择与网络策略 |
| [Cilium](../../networking/kubernetes/cni/04-Cilium.md) | eBPF 网络 |
| [Pod 地址与 IPAM](../../networking/kubernetes/cni/05-Pod地址分配与IPAM容量.md) | 地址池、弹性网卡、路由和跨节点通信 |

### 1.9 存储 {/* #存储已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](../../storage/kubernetes/volumes/00-本章导读.md) | 章节引言与目录 |
| [概述](../../storage/kubernetes/volumes/01-概述.md) | 存储系统总览 |
| [配置与密文管理](../../storage/kubernetes/volumes/02-配置与密文管理.md) | ConfigMap、Secret 与 KMS v2 静态加密 |
| [ConfigMap](../../storage/kubernetes/volumes/03-ConfigMap.md) | 配置 |
| [Secret](../../storage/kubernetes/volumes/04-Secret.md) | 敏感数据、投射卷与应用生效时机 |
| [ConfigMap 热更新](../../storage/kubernetes/volumes/05-ConfigMap热更新.md) | 从 API 对象、文件切换到应用采用新值 |
| [Volume](../../storage/kubernetes/volumes/06-Volume.md) | 卷 |
| [持久化卷](../../storage/kubernetes/volumes/07-持久化卷.md) | 绑定、回收保护与失败扩容的处理 |
| [Storage Class](../../storage/kubernetes/volumes/08-StorageClass.md) | 动态供给 |
| [本地持久化存储](../../storage/kubernetes/volumes/09-本地持久化存储.md) | Local PV |
| [存储容量调度与卷健康](../../storage/kubernetes/volumes/10-存储容量调度与卷健康.md) | 拓扑容量、卷数、挂载和实际读取 |
| [卷快照与一致性恢复](../../storage/kubernetes/volumes/11-卷快照与一致性恢复.md) | 快照类、PVC 克隆、从训练检查点恢复与回收保护 |
| [外部凭据 CSI 挂载与 Secret 同步](../../storage/kubernetes/volumes/12-外部凭据CSI挂载与Secret同步.md) | 节点取值、别名映射、缩容到零与轮换验证 |
| [节点临时存储计量与磁盘空间追查](../../storage/kubernetes/volumes/13-节点临时存储计量与磁盘空间追查.md) | 可写层、日志、emptyDir、驱逐与删除文件后的空间回收 |

### 1.10 沿一次发布读懂控制面：为什么接受了变更却没有新 Pod

贯穿全章的例子：`shop` 命名空间里的 `cart` 有两个副本，镜像由 v1 改为 v2。下表的短名称是示意。每一行都是独立动作，不存在一条贯穿所有组件的同步调用栈。

| 谁接力 | 读什么、写什么 | 这一棒的成功凭据 |
|---|---|---|
| [kubectl](./commands/03-kubectl声明式变更与安全删除.md) → API Server | 提交 Pod 模板差异，经身份、权限、准入与校验 | 返回的 `cart` 模板已变，`generation=8`；不是只看终端提示 |
| API Server → [etcd](./architecture/03-Etcd解析.md) | 按存储版本持久化对象；写入依赖多数派 | 对象可读回。资源版本用于跟踪变化，别拿它计算耗时 |
| [List/Watch](./architecture/05-API对象版本与ListWatch.md) → Deployment 控制器 | 从一致的起点建立缓存，收到事件后把对象键放入工作队列 | `observedGeneration=8` 表示已观察，不保证可用；过期的 watch 起点要重建视图 |
| [Deployment](./controllers/02-Deployment.md) → [ReplicaSet](./controllers/05-ReplicationController与ReplicaSet.md) | 根据模板和滚动预算创建或扩缩 `cart-b`，后者按差额创建 `cart-b-x` | 逐级看 owner UID、期望数和实际数；每次写都重新经过 API |
| [调度器](./scheduling/08-资源调度.md) | 取未绑定 Pod，过滤、评分后提交绑定 | Pod 的 `spec.nodeName=worker-b`，不代表已拉镜像 |
| [kubelet](./pods-workloads/13-kubelet同步循环与节点重启.md) | 观察分给本机的对象，接纳、挂载、建沙箱、启动、探测、回报状态 | 看容器 ID、Ready 和可服务端点；反复同步会以当前状态为准 |

```bash
kubectl get deploy cart -n shop -o yaml
kubectl get rs,pod -n shop -o wide
kubectl describe rs cart-b -n shop
```

**断点推演**：旧版两个 Pod 已耗尽命名空间的对象配额，滚动策略允许先多建一个但不许减少可用副本。新 RS 已有 `spec.replicas=1`，实际为 0，事件中出现 `FailedCreate: exceeded quota`。所以调度器根本没拿到新 Pod；加节点也没用。核实配额与发布余量后由控制器重试。若是调用方提交模板时超时，先读回模板与字段归属再决定是否重提，不能把重发请求当作重跑整条链。

## 2. Part II · 平台能力与生产实践 {/* #part-ii--平台能力与生产实践 */}

### 2.1 安全 {/* #安全已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./security/cluster/00-本章导读.md) | 章节引言与目录 |
| [概述](./security/cluster/01-概述.md) | 安全总览 |
| [认证与鉴权](./security/cluster/02-认证与鉴权.md) | Authn / Authz |
| [ValidatingWebhook](./security/cluster/03-ValidatingWebhook.md) | 验证 Webhook |
| [NetworkPolicy](../../networking/kubernetes/security/04-NetworkPolicy.md) | 从客户端出站到服务端入站，核对选择器和规则并集 |
| [网络策略执行点与跨层丢包定位](../../networking/kubernetes/security/05-网络策略执行点与跨层丢包定位.md) | 逐段追踪 TCP 握手，区分 Pod 策略、云网卡安全组和子网 ACL |
| [管理集群中的 TLS](./security/cluster/05-管理集群中的TLS.md) | 信任域、服务端身份、CSR 审批与签发结果 |
| [Kubelet 的认证授权](./security/cluster/06-Kubelet的认证授权.md) | Kubelet |
| [TLS Bootstrap](./security/cluster/07-TLS-Bootstrap.md) | 节点证书引导 |
| [IP 伪装代理](./security/cluster/08-IP伪装代理.md) | IP masquerade |
| [客户端证书与最小授权](./security/cluster/09-Kubeconfig用户认证授权.md) | CSR 审批与签发、具名权限、轮换与撤销 |
| [exec 插件与 Token 轮换](./security/cluster/10-kubeconfig和token认证.md) | 无人值守登录、有效期和刷新故障 |
| [用户、OIDC 与身份映射](./security/cluster/11-用户与身份认证.md) | 用户名与组、认证代理、匿名访问 |
| [安全最佳实践](./security/cluster/12-Kubernetes安全最佳实践.md) | 最佳实践 |
| [Pod 安全准入与 CEL 校验](./security/cluster/13-Pod安全准入与CEL校验.md) | 谁在创建 Pod、三档标准、策略预检与 CEL 校验 |
| [API 审计与请求追溯](./security/cluster/14-API审计与请求追溯.md) | 关联主体、子资源、返回码和变更证据 |
| [安全上下文与容器进程权限](./security/cluster/15-安全上下文与容器进程权限.md) | 从 UID、卷权限和能力集追到 seccomp 与节点差异 |
| [镜像签名验证与供应链准入](./security/cluster/16-镜像签名验证与供应链准入.md) | 从多架构镜像、签名与扫描报告追到 Pod 准入和节点拉取 |
| [用户命名空间与容器身份映射](./security/cluster/17-用户命名空间与容器身份映射.md) | 从 uid_map 算节点身份，解释映射挂载、卷权限和 NFS 限制 |
| [Pod 短期证书与信任包投射](./security/cluster/18-Pod短期证书与信任包投射.md) | kubelet 申请身份、选择对端 CA、轮换和进程重载 |

### 2.2 访问集群 {/* #访问集群已完成 */}

| 篇 | 内容 |
| --- | --- |
| [本章导读](./operations/access/00-本章导读.md) | 章节引言与目录 |
| [概述](./operations/access/01-概述.md) | 访问方式总览 |
| [kubectl](./operations/access/02-kubectl命令行工具.md) | 命令行 |
| [集群访问方式详解](./operations/access/03-集群访问方式详解.md) | 方法总览 |
| [kubeconfig 与跨集群](./operations/access/04-kubeconfig与跨集群访问.md) | 文件合并、相对路径与身份对照 |
| [端口转发](./operations/access/05-端口转发访问.md) | port-forward |
| [通过 Service 访问](./operations/access/06-通过Service访问.md) | Service |
| [从外部访问 Pod](./operations/access/07-从外部访问Pod.md) | 外部访问 |
| [k9s](./operations/access/08-k9s.md) | 终端 UI |
| [Devtron](./operations/access/09-Devtron.md) | 应用平台 |
| [Dashboard](./operations/access/10-Kubernetes-Dashboard.md) | Web UI |

### 2.3 扩展 Kubernetes {/* #扩展-kubernetes已完成 */}

可与 [k8s-gpu 专栏](../../gpu/cluster/00-Kubernetes-GPU集群学习路线.md) 对照阅读 DRA / GPU 调度篇。

| 篇 | 说明 |
| --- | --- |
| [本章导读](./extensions/00-本章导读.md) | 章节引言与目录 |
| [概述](./extensions/01-api-operators/01-概述.md) | 扩展总览 |
| [API 扩展机制](./extensions/01-api-operators/02-API扩展机制.md) | API Extension |
| [APIService](./extensions/01-api-operators/03-APIService.md) | 服务发现、代理身份、后端证书与指标采集 |
| [CRD](./extensions/01-api-operators/04-CRD.md) | 从 Database 定义读懂字段校验、默认值、状态和扩缩接口 |
| [控制器与 Operator](./extensions/01-api-operators/05-控制器与Operator模式.md) | 用成员扩缩解释工作队列、幂等、状态与删除清理 |
| [Kubebuilder](./extensions/01-api-operators/06-Kubebuilder.md) | 开发脚手架 |
| [Operator SDK](./extensions/01-api-operators/07-Operator-SDK.md) | Operator 工具链 |
| [Admission Webhook](./extensions/01-api-operators/08-Admission-Webhook扩展.md) | 准入扩展总览 |
| [Validating Webhook](./extensions/02-admission/09-Validating-Webhook扩展.md) | 验证 |
| [Mutating Webhook](./extensions/02-admission/10-Mutating-Webhook扩展.md) | 变更 |
| [调度架构扩展](./extensions/03-scheduling/11-调度架构扩展.md) | 调度扩展 |
| [Scheduler Framework](./extensions/03-scheduling/12-Scheduler-Framework插件.md) | 调度插件 |
| [DRA](./extensions/03-scheduling/13-动态资源分配-DRA.md) | 动态资源分配 |
| [GPU 与 AI 调度](./extensions/03-scheduling/14-GPU与AI调度.md) | GPU / AI |
| [队列与配额](./extensions/03-scheduling/15-ElasticQuota与Koordinator和ACK任务队列.md) | ElasticQuota 与任务准入 |
| [Koordinator 混部](./extensions/03-scheduling/16-Koordinator混部与资源回收.md) | 批资源、干扰、CPU 抑制和驱逐 |
| [Agones 游戏服务器与对局分配](./ecosystem/agones/03-Agones游戏服务器与对局分配.md) | 从最后一台空闲服理解分配、动态端口、容量与旧局排空 |
| [Agones 安装升级与分配验收](./ecosystem/agones/04-Agones安装升级与分配验收.md) | 从集群版本与证书，逐层验收到分配结果和玩家 UDP 回包 |
| [游戏主循环、SDK 与健康检查](./ecosystem/agones/05-游戏主循环SDK与健康检查.md) | 用游戏进度判断心跳是否可信，区分卡顿、辅助容器重启与进程退出 |
| [匹配服务与可靠分配](./ecosystem/agones/06-匹配服务与可靠分配.md) | 区分争抢、重复申请和结果未知 |
| [玩家连接与分区选服](./ecosystem/agones/07-玩家连接路径与分区选服.md) | 沿地址、端口与首包找到接入断点 |
| [房间、席位与弹性容量](./ecosystem/agones/08-房间席位与弹性容量.md) | 比较进程缓冲、房间碎片与节点容量 |
| [发布、复用与中断保护](./ecosystem/agones/09-滚动发布复用与中断保护.md) | 按对局时间线判断何时能关服 |
| [分配高可用与跨集群](./ecosystem/agones/10-分配高可用与跨集群选服.md) | 区分选主、网格入口、旧局重连 |
| [分配与连接故障定位](./ecosystem/agones/11-分配失败与连接故障定位.md) | 对照匹配结果、库存和玩家入场证据 |
| [平台差异与多语言接入](./ecosystem/agones/12-平台差异与多语言接入.md) | 对照五种环境与九种 SDK 接入边界 |
| [控制器扩展与版本演进](./ecosystem/agones/13-控制器扩展与版本演进.md) | 从标签调谐读到授权与提案落地 |

### 2.4 多集群管理 {/* #多集群管理已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](./multi-cluster/00-本章导读.md) | 章节引言与目录 |
| [概述](./multi-cluster/01-概述.md) | 多集群管理总览 |
| [多集群架构与 API 演进](./multi-cluster/02-多集群架构与API演进.md) | Federation / MCS / Gateway |
| [Karmada](./multi-cluster/03-Karmada.md) | 多集群编排 |
| [k0rdent](./multi-cluster/04-k0rdent.md) | 多集群控制平面 |

### 2.5 命令与调试 {/* #命令与调试已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](./troubleshooting/00-本章导读.md) | 章节引言与目录 |
| [使用 kubectl](./troubleshooting/01-使用kubectl.md) | 命令行基础 |
| [kubectl 速查表](./troubleshooting/02-kubectl速查表.md) | 常用命令速查 |
| [调试 Kubernetes](./troubleshooting/03-调试Kubernetes.md) | 从 Pending、反复重启到后端不可用 |

### 2.6 集群运维 {/* #集群运维已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](./operations/cluster/00-本章导读.md) | 章节引言与目录 |
| [概述](./operations/cluster/01-概述.md) | 集群运维总览 |
| [调度与资源管理](./operations/cluster/02-调度与资源管理.md) | 调度与资源 |
| [集群生命周期管理](./operations/cluster/03-集群生命周期管理.md) | kubeadm 创建 / 升级 / 维护 |
| [版本发布管理](./operations/cluster/04-版本发布管理.md) | 版本与发布 |
| [新增节点](./operations/cluster/05-多环境集群新增节点纳管与验收.md) | 接入条件与验收 |
| [kubeadm 高可用部署](./operations/cluster/06-kubeadm高可用集群部署实战.md) | 节点与控制面组件 |
| [升级前检查与回退](./operations/cluster/07-Kubernetes生产集群升级前检查与故障回退.md) | API 与插件兼容性 |
| [分层排障](./operations/cluster/08-Kubernetes常见故障分层定位与只读取证.md) | 只读证据与下一步判断 |
| [节点池与自动扩缩容](./operations/cluster/09-节点池与自动扩缩容.md) | 从 KEDA、HPA 到节点组供给 |
| [应用备份与跨集群恢复](./operations/cluster/10-应用备份与跨集群恢复.md) | 资源对象、快照、Velero 数据搬运 |
| [节点心跳、关机与有状态接替](./operations/cluster/11-节点心跳关机与有状态接替.md) | 区分计划维护、掉电和网络分区 |
| [Swap 与 PID 资源边界](./operations/cluster/12-Swap与PID资源边界.md) | 从 cgroup 读换页、线程与节点预留 |
| [Windows 与 Linux 混合集群](./operations/cluster/13-Windows与Linux混合集群.md) | 检查镜像、节点、网络、存储和身份边界 |
| [从节点组到动态供给](./operations/cluster/14-从节点组到动态供给.md) | 对比 CA、Karpenter 与 ACK，定位空池、供应、初始化和替换中的阻塞 |
| [kubelet 配置合并与生效验证](./operations/cluster/15-kubelet配置来源合并与生效验证.md) | 从 systemd、主文件与目录片段追到运行配置和节点上报的容量 |
| [容器检查点、卷快照与训练断点](./operations/cluster/16-容器检查点卷快照与训练断点.md) | 判断哪些状态可以恢复、哪些需要重建 |
| [从参考手册到实际能力](./operations/cluster/17-从接口参考到集群实际能力.md) | 区分声明、版本、组件开关与节点实况 |

### 2.7 部署应用 {/* #部署应用已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](./operations/application-delivery/00-本章导读.md) | 章节引言与目录 |
| [Terraform](./operations/application-delivery/01-Terraform.md) | IaC 管理集群与应用 |
| [Helm](./operations/application-delivery/02-Helm.md) | 包管理 |
| [应用开发部署流程](./operations/application-delivery/03-应用开发部署流程.md) | 开发与部署流程 |
| [迁移传统应用](./operations/application-delivery/04-迁移传统应用.md) | 以 Hadoop YARN 为例 |
| [部署有状态应用](./operations/application-delivery/05-部署有状态应用.md) | StatefulSet |
| [CI/CD](./operations/application-delivery/06-CI-CD.md) | 持续集成与交付 |
| [Kustomize](./operations/application-delivery/07-Kustomize.md) | 配置管理 |
| [ArgoCD](./operations/application-delivery/08-ArgoCD.md) | GitOps |
| [Argo Rollout](./operations/application-delivery/09-Argo-Rollout.md) | 渐进式交付 |
| [Volcano](./operations/application-delivery/10-Volcano.md) | 批处理调度 |

### 2.8 可观测性 {/* #可观测性已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](../../sre/observability/kubernetes/00-本章导读.md) | 章节引言与目录 |
| [概览](../../sre/observability/kubernetes/01-概览.md) | 可观测性总览 |
| [监控系统](../../sre/observability/kubernetes/02-监控系统.md) | Metrics / Prometheus |
| [Kiali](../../sre/observability/kubernetes/03-Kiali.md) | 服务网格观测 |
| [日志管理](../../sre/observability/kubernetes/04-日志管理.md) | 日志来源、轮转窗口、缓冲与节点系统日志 |
| [链路追踪](../../sre/observability/kubernetes/05-链路追踪.md) | Trace、Span、跨进程传播与重试 |
| [可视化仪表板](../../sre/observability/kubernetes/06-可视化仪表板.md) | Dashboards |
| [告警系统](../../sre/observability/kubernetes/07-告警系统.md) | Alerting |
| [OpenTelemetry](../../sre/observability/kubernetes/08-OpenTelemetry.md) | 可观测性标准 |
| [Kubernetes 指标流水线](../../sre/observability/kubernetes/09-Kubernetes指标流水线.md) | Metrics Server、kube-state-metrics、cAdvisor、Prometheus 与 HPA 的数据边界 |
| [监控指标分层与接入清单](../../sre/observability/kubernetes/10-Kubernetes监控指标分层与接入清单.md) | 控制面、对象、容器、主机与业务五层来源，以及覆盖和权限验收 |
| [控制面核心指标与告警](../../sre/observability/kubernetes/11-Kubernetes控制面核心指标与告警.md) | API、调度、工作队列与 etcd 的口径和诊断 |
| [节点、工作负载与存储指标](../../sre/observability/kubernetes/12-Kubernetes节点工作负载与存储指标.md) | Ready、副本、重启、CPU 节流、内存、HPA 与 PVC |
| [从入口请求到容器实例与推理任务的日志追踪](../../sre/observability/kubernetes/13-从入口请求到容器实例与推理任务的日志追踪.md) | 用尝试号、Pod UID、容器 ID 和任务号还原断流 |

### 2.9 开发指南 {/* #开发指南已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](./extensions/development/00-本章导读.md) | 章节引言与目录 |
| [概述](./extensions/development/01-概述.md) | 开发总览 |
| [SIG 与工作组](./extensions/development/02-SIG与工作组.md) | 社区组织 |
| [配置开发环境](./extensions/development/03-配置开发环境.md) | 本地开发环境 |
| [client-go 示例](./extensions/development/04-client-go示例.md) | 客户端库示例 |
| [client-go informer 源码分析](./extensions/development/05-client-go-informer源码分析.md) | Informer 源码 |
| [测试指南](./extensions/development/06-测试指南.md) | 测试 |
| [Operator](./extensions/development/07-Operator.md) | Operator 开发 |
| [高级开发指南](./extensions/development/08-高级开发指南.md) | 进阶 |
| [社区贡献](./extensions/development/09-社区贡献.md) | 参与贡献 |
| [Minikube](./extensions/development/10-Minikube.md) | 本地集群 |

### 2.10 服务网格 {/* #服务网格已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](../service-mesh/00-本章导读.md) | 章节引言与目录 |
| [什么是服务网格](../service-mesh/01-什么是服务网格.md) | Service Mesh 概念 |
| [什么是 Istio](../service-mesh/02-什么是Istio.md) | Istio 简介 |
| [你是否需要 Istio](../service-mesh/03-你是否需要Istio.md) | 选型考量 |
| [什么是 Envoy](../service-mesh/04-什么是Envoy.md) | Envoy 代理 |
| [服务网格部署模式](../service-mesh/05-服务网格部署模式.md) | 部署模式 |
| [Envoy 构建模块](../service-mesh/06-Envoy构建模块.md) | Envoy 组件 |
| [HTTP 连接管理器](../service-mesh/07-HTTP连接管理器.md) | HCM |
| [Istio 学习路线](../service-mesh/istio/00-Istio从零到精通学习路线.md) | 数据面、流量、身份与可观测性 |
| [跨命名空间请求逐跳排障](../service-mesh/istio/04-production/15-跨命名空间请求逐跳排障.md) | 从入口到服务版本，对照代理与应用证据 |

## 3. Part III · 扩展机制与新范式 {/* #part-iii--扩展机制与新范式 */}

与 GPU / AI 相关内容可与 [k8s-gpu 专栏](../../gpu/cluster/00-Kubernetes-GPU集群学习路线.md) 对照阅读。

### 3.1 Serverless {/* #serverless已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](../serverless-edge/serverless/00-本章导读.md) | 从实际故障选择入口 |
| [概述](../serverless-edge/serverless/01-概述.md) | 先找出零副本时谁接收请求、谁保存任务 |
| [Knative](../serverless-edge/serverless/02-Knative.md) | 区分两种 Service、版本控制与事件交付 |
| [Knative Serving](../serverless-edge/serverless/03-Knative-Serving.md) | 流量灰度、并发目标、窗口与缩到零 |
| [Knative Eventing](../serverless-edge/serverless/04-Knative-Eventing.md) | 按同一笔订单追踪匹配、投递、死信和幂等 |
| [Kubernetes 原生模式](../serverless-edge/serverless/05-Kubernetes原生Serverless模式.md) | HPA、KEDA、Job 与队列消费者 |
| [OpenFaaS](../serverless-edge/serverless/06-OpenFaaS.md) | OpenFaaS |
| [Virtual Kubelet 与虚拟节点](../serverless-edge/serverless/07-Virtual-Kubelet与虚拟节点.md) | 从 Pod 绑定到外部实例就绪，估算突发容量 |
| [从零副本到首个响应](../serverless-edge/serverless/08-从零副本到首个响应.md) | 用两次请求区分冷启动、代理排队、超时与在途写入 |

### 3.2 边缘计算 {/* #边缘计算已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](../serverless-edge/edge/00-本章导读.md) | 章节引言与目录 |
| [概述](../serverless-edge/edge/01-概述.md) | 边缘计算总览 |
| [KubeEdge](../serverless-edge/edge/02-KubeEdge.md) | 云原生边缘框架 |
| [K3s](../serverless-edge/edge/03-K3s.md) | 轻量发行版 |
| [OpenYurt](../serverless-edge/edge/04-OpenYurt.md) | 零侵入边缘平台 |
| [SuperEdge](../serverless-edge/edge/05-SuperEdge.md) | 单集群多区域 |

### 3.3 云原生 {/* #云原生已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](../fundamentals/00-本章导读.md) | 章节引言与目录 |
| [什么是云原生](../fundamentals/01-什么是云原生.md) | 概念 |
| [设计哲学](../fundamentals/02-云原生的设计哲学.md) | 设计理念 |
| [次世代应用](../fundamentals/03-Kubernetes次世代云原生应用.md) | Post-K8s |
| [应用定义](../fundamentals/04-云原生应用的定义.md) | 应用定义 |
| [快速入门](../fundamentals/05-云原生快速入门.md) | 入门 |
| [CNCF](../fundamentals/06-CNCF.md) | 基金会 |
| [社区](../fundamentals/07-云原生社区.md) | 中国社区 |
| [角色与分工](../fundamentals/08-角色与分工.md) | 角色 |
| [规范模型](../fundamentals/09-云原生应用规范模型.md) | 规范 |

### 3.4 AI 原生 {/* #ai-原生已完成 */}

| 篇 | 说明 |
| --- | --- |
| [本章导读](./ai-native/00-本章导读.md) | 章节引言与目录 |
| [概述](./ai-native/01-概述.md) | AI 原生总览 |
| [从云原生到 AI 原生](./ai-native/02-从云原生到AI原生.md) | 演进 |
| [AI 基础设施](./ai-native/03-Kubernetes-AI基础设施架构.md) | 基础设施 |
| [AI Gateway](./ai-native/04-AI-Gateway.md) | 网关 |
| [大模型部署](./ai-native/05-大模型部署与调优.md) | 部署调优 |
| [vLLM](./ai-native/06-vLLM实践.md) | vLLM |
| [工作负载调度](./ai-native/07-AI工作负载调度.md) | 调度 |
| [推理优化](./ai-native/08-模型推理优化.md) | 推理优化 |
| [可观测性](./ai-native/09-AI应用可观测性.md) | 观测 |
| [安全与最佳实践](./ai-native/10-安全与最佳实践.md) | 安全 |
| [HAMi](./ai-native/11-HAMi.md) | 算力虚拟化 |
| [设备插件](./ai-native/12-设备插件.md) | 设备注册、健康、分配与 DRA 的分工；继续沿[GPU 集群学习路线](../../gpu/cluster/00-Kubernetes-GPU集群学习路线.md)查具体设备 |
| [AI 工作组](./ai-native/13-AI相关工作组.md) | 社区 WG |

## 4. 参考资料 {/* #参考 */}

- [Kubernetes 官方文档](https://kubernetes.io/zh-cn/docs/home/)
