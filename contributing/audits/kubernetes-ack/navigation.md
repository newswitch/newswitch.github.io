# 三站导航回查：从栏目找到下一条可验证的问题

2026-12-28 · [写作记录](./progress.md) · [地址与问题编号](./scope.md) · [问题到正文小节](./README.md)

这是导航清点，不是翻译副本，也不是全站验收证书。栏目与子项按当日英文默认视图归并，用中文短名或 API、命令标识定位。编号代表本次侧栏位置，不用作永久文档 ID。复核时保留正文问题编号，按名称和父层级匹配，不能靠行号判断改版后是否漏项。

## Kubernetes：六个范围的逐层检查

[上游文档](https://kubernetes.io/docs/home/) · v1.38。872 个有标题的导航位置，包含相同术语在概念、任务、教程、参考里的不同出现。每项后的字是**下一次复核方式**，不是认定其缺文，也不是替官网做版本分级：

- 例：沿现有主线补正常路径与反例。任务页补执行位置、前置条件、副作用和返回值，教程补能推翻假设的观察。
- 版：对照目标发行版、组件与 API 支持矩阵；遇到下线字段查替代和存量迁移。命令与生成文档跟随实际二进制或源码分支。
- 题：和主线职责不同，先找独立落点，若只提到名称再拆篇。界：站点编辑、翻译与协作本身不当作集群特性，保留会影响读者判断版本、生成与示例的部分。
- 数字是侧栏顺位，斜杠后的数字为相对根栏目的深度，按顺序回溯上一层即父项。分类仅用于编辑分工；正文完成的依据是带小节的验收问题，而非关键词出现次数。

从 K391–K403 的运行链路进入正文。按任务号复核时，建群先看 K382–K384 和 K394，资源与节点看 K385–K392、K395–K396，发布到观测看 K393、K397–K401，接口以 K402、K403 为起点。

### 文档首页（2）

- 1/0 **文档首页**·例
- 2/1 **版本选择**·版

### 入门与安装（22）

- 3/0 **入门与安装**·例
- 4/1 **实验环境**·例
- 5/1 **生产部署**·例 · 6/2 `运行时`·题 · 7/2 `安装器`·例 · 8/3 `kubeadm引导`·例 · 9/4 `准备二进制`·版 · 10/4 `建群排错`·题 · 11/4 `创建首个控制面`·例
- 12/4 `自定义组件`·例 · 13/4 `高可用选型`·例 · 14/4 `多副本建群`·例 · 15/4 `独立etcd`·例 · 16/4 `逐节点配置`·例 · 17/4 `双栈`·版 · 18/2 `预装方案`·题
- 19/1 **部署原则**·例 · 20/2 `规模约束`·例 · 21/2 `多区`·例 · 22/2 `整机校验`·题 · 23/2 `Pod安全`·例 · 24/2 `PKI`·例

### 概念（193）

- 25/0 **概念**·例
- 26/1 **综览**·例 · 27/2 `组件`·例 · 28/2 `对象`·例 · 29/3 `管理方式`·例 · 30/3 `名字与UID`·例 · 31/3 `标签与选择器`·例 · 32/3 `命名空间`·例
- 33/3 `注解`·例 · 34/3 `字段选择`·例 · 35/3 `终结器`·例 · 36/3 `属主关系`·例 · 37/3 `推荐标签`·例 · 38/3 `存储版本`·版 · 39/2 `API入口`·例
- 40/2 `kubectl`·例
- 41/1 **集群架构**·例 · 42/2 `节点`·例 · 43/2 `双向通信`·例 · 44/2 `控制器`·例 · 45/2 `Lease`·例 · 46/2 `云控制器`·例 · 47/2 `cgroup-v2`·例
- 48/2 `自愈`·例 · 49/2 `垃圾回收`·例 · 50/2 `混合版本`·版
- 51/1 **容器**·例 · 52/2 `镜像`·例 · 53/2 `环境变量`·例 · 54/2 `运行时类`·例 · 55/2 `生命周期钩子`·例 · 56/2 `运行时`·例
- 57/1 **负载**·例
- 58/2 `Pod`·例 · 59/3 `生命周期`·例 · 60/3 `条件`·例 · 61/3 `初始化`·例 · 62/3 `终止`·例 · 63/3 `边车`·例 · 64/3 `临时容器`·题
- 65/3 `动态容器`·题 · 66/3 `三类探针`·例 · 67/3 `中断`·例 · 68/3 `主机名`·例 · 69/3 `QoS`·例 · 70/3 `调度组`·例 · 71/3 `静态Pod`·例
- 72/3 `用户命名空间`·题 · 73/3 `DownwardAPI`·例 · 74/3 `高级配置`·例
- 75/2 `负载控制器`·例 · 76/3 `Deployment`·例 · 77/3 `ReplicaSet`·例 · 78/3 `StatefulSet`·例 · 79/3 `DaemonSet`·例 · 80/3 `Job`·例 · 81/3 `完成清理`·例
- 82/3 `CronJob`·题 · 83/3 `RC`·例 · 84/2 `管理负载`·例 · 85/2 `自动伸缩`·例 · 86/2 `HPA`·例 · 87/2 `VPA`·例
- 88/2 `Workload接口`·版 · 89/3 `组中断与优先级`·版 · 90/3 `分组策略`·版 · 91/3 `拓扑感知`·版 · 92/3 `workloadbuilder`·题 · 93/2 `PodGroup接口`·版 · 94/3 `组生命周期`·例
- 95/2 `CompositePodGroup接口`·版 · 96/3 `组合生命周期`·例
- 97/1 **网络与服务**·例 · 98/2 `Service`·例 · 99/2 `Ingress`·例 · 100/2 `入口实现`·例 · 101/2 `Gateway`·例 · 102/2 `EndpointSlice`·例 · 103/2 `网络策略`·例
- 104/2 `DNS`·例 · 105/2 `双栈`·例 · 106/2 `拓扑提示`·例 · 107/2 `Windows网络`·例 · 108/2 `服务地址分配`·例 · 109/2 `内部流量策略`·例
- 110/1 **存储**·例 · 111/2 `卷`·例 · 112/2 `PV`·例 · 113/2 `投射卷`·例 · 114/2 `临时卷`·例 · 115/2 `存储类`·例 · 116/2 `卷属性类`·题
- 117/2 `动态供应`·例 · 118/2 `快照`·例 · 119/2 `快照类`·例 · 120/2 `CSI克隆`·例 · 121/2 `外部填充器`·题 · 122/2 `容量跟踪`·例 · 123/2 `节点卷数`·例
- 124/2 `本地临时盘`·例 · 125/2 `卷健康`·例 · 126/2 `Windows存储`·例
- 127/1 **配置**·例 · 128/2 `ConfigMap`·例 · 129/2 `Secret`·例 · 130/2 `资源限额`·例 · 131/2 `kubeconfig`·例 · 132/2 `Windows资源`·例
- 133/1 **安全**·例 · 134/2 `分层`·例 · 135/2 `模型标准`·例 · 136/2 `PSA`·例 · 137/2 `服务账号`·题 · 138/2 `PSP历史`·版 · 139/2 `Linux节点`·例
- 140/2 `Windows节点`·例 · 141/2 `API访问`·例 · 142/2 `RBAC实践`·例 · 143/2 `保密数据`·例 · 144/2 `多租户`·题 · 145/2 `认证加固`·例 · 146/2 `DRA加固`·题
- 147/2 `调度器加固`·例 · 148/2 `绕过防护`·例 · 149/2 `内核约束`·例 · 150/2 `安全核对`·例 · 151/2 `应用安全`·例
- 152/1 **策略**·例 · 153/2 `LimitRange`·例 · 154/2 `配额`·例 · 155/2 `PID上限`·例
- 156/1 **调度与驱逐**·例 · 157/2 `调度器`·例 · 158/2 `多调度器`·例 · 159/2 `指派`·例 · 160/2 `开销`·例 · 161/2 `门控`·例 · 162/2 `拓扑分散`·例
- 163/2 `污点容忍`·例 · 164/2 `调度框架`·例 · 165/2 `整组调度`·例 · 166/2 `调度性能`·例 · 167/2 `组调度`·题 · 168/2 `装箱`·例 · 169/2 `按负载抢占`·例
- 170/2 `拓扑约束`·例 · 171/2 `优先级与抢占`·例 · 172/2 `节点压力`·例 · 173/2 `主动驱逐`·例 · 174/2 `EvictionRequest`·版 · 175/2 `节点能力声明`·版
- 176/1 **资源管理**·例 · 177/2 `有效预算`·例 · 178/2 `资源管理器`·题
- 179/2 `DRA`·例 · 180/3 `资源对象`·例 · 181/3 `流程`·例 · 182/3 `观测`·例 · 183/3 `特性`·版 · 184/3 `设备共享`·题 · 185/3 `设备污点`·题
- 186/2 `Pod级管理`·例
- 187/1 **集群管理**·例 · 188/2 `关机`·例 · 189/2 `Swap`·例 · 190/2 `节点伸缩`·例 · 191/2 `证书`·例 · 192/2 `集群网络`·例 · 193/2 `可观测性`·例
- 194/2 `Webhook实践`·例 · 195/2 `DRA管理`·例 · 196/2 `日志架构`·例 · 197/2 `兼容版本`·版 · 198/2 `系统指标`·例 · 199/2 `对象指标`·例 · 200/2 `系统日志`·例
- 201/2 `追踪`·例 · 202/2 `代理`·例 · 203/2 `APF`·例 · 204/2 `加权分发`·例 · 205/2 `附加组件`·例 · 206/2 `协调选主`·题
- 207/1 **Windows**·例 · 208/2 `容器差异`·例 · 209/2 `运行指南`·题
- 210/1 **扩展**·例 · 211/2 `计算存储与网络`·例 · 212/3 `网络插件`·例 · 213/3 `设备插件`·例 · 214/2 `API扩展`·例 · 215/3 `自定义资源`·例 · 216/3 `聚合`·例
- 217/2 `Operator`·题

### 任务（220）

- 218/0 **任务**·例
- 219/1 **安装客户端**·例 · 220/2 `Linux`·例 · 221/2 `macOS`·例 · 222/2 `Windows`·例
- 223/1 **管理集群**·例
- 224/2 `kubeadm运维`·例 · 225/3 `Linux入群`·例 · 226/3 `Windows入群`·例 · 227/3 `集群升级`·版 · 228/3 `Linux升级`·版 · 229/3 `Windows升级`·版 · 230/3 `证书管理`·例
- 231/3 `重配置`·例 · 232/3 `软件仓库`·版 · 233/2 `节点余量`·题
- 234/2 `移除dockershim`·版 · 235/3 `切换运行时`·版 · 236/3 `查询运行时`·例 · 237/3 `CNI迁移故障`·例 · 238/3 `接口依赖排查`·版 · 239/3 `采集与安全代理`·版 · 240/2 `证书生成`·例
- 241/2 `配额管理`·例 · 242/3 `默认内存`·例 · 243/3 `默认CPU`·例 · 244/3 `内存范围`·例 · 245/3 `CPU范围`·例 · 246/3 `资源配额`·例 · 247/3 `Pod数量`·例
- 248/2 `安装网络插件`·例 · 249/3 `Antrea`·题 · 250/3 `Calico`·题 · 251/3 `Cilium`·题 · 252/3 `Kube-router`·题 · 253/2 `集群停机`·例 · 254/2 `访问配置`·例
- 255/2 `特性开关`·版 · 256/2 `扩展资源`·例 · 257/2 `DNS伸缩`·例 · 258/2 `RWOP切换`·例 · 259/2 `默认存储类`·版 · 260/2 `CRI事件`·版 · 261/2 `更新回收策略`·例
- 262/2 `云控制器`·例 · 263/2 `拉取凭据插件`·例 · 264/2 `配额策略`·例 · 265/2 `CPU分配`·例 · 266/2 `内存管理`·例 · 267/2 `拓扑管理`·例 · 268/2 `DNS定制`·例
- 269/2 `DNS排错`·例 · 270/2 `网络策略`·例 · 271/2 `云控制器开发`·题 · 272/2 `API开关`·版 · 273/2 `静态加密`·例 · 274/2 `解密迁移`·例 · 275/2 `持久化压缩`·题
- 276/2 `关键组件`·例 · 277/2 `网络伪装`·例 · 278/2 `存储配额`·例 · 279/2 `多控制面迁往CCM`·版 · 280/2 `etcd维护`·例 · 281/2 `节点预留`·例 · 282/2 `非root组件`·题
- 283/2 `排水`·例 · 284/2 `集群安全`·例 · 285/2 `DRA加固`·例 · 286/2 `kubelet参数`·例 · 287/2 `共享集群`·例 · 288/2 `升级`·版 · 289/2 `级联删除`·例
- 290/2 `KMS`·题 · 291/2 `CoreDNS`·例 · 292/2 `本地DNS缓存`·题 · 293/2 `sysctl`·例 · 294/2 `发布签名`·版
- 295/1 **配置Pod**·例 · 296/2 `内存`·例 · 297/2 `CPU`·例
- 298/2 `分配设备`·例 · 299/3 `DRA安装`·例 · 300/3 `申请设备`·例 · 301/3 `设备元数据`·例 · 302/2 `Pod级预算`·例 · 303/2 `GMSA`·题 · 304/2 `容器调整`·版
- 305/2 `Pod调整`·版 · 306/2 `在线增减容器`·版 · 307/2 `独占核调整`·版 · 308/2 `Windows身份`·例 · 309/2 `Windows主机进程`·题 · 310/2 `QoS`·例 · 311/2 `扩展资源`·例
- 312/2 `数据卷`·例 · 313/2 `PID限制`·例 · 314/2 `投射卷`·例 · 315/2 `安全上下文`·例 · 316/2 `服务账号`·例 · 317/2 `私有镜像`·例 · 318/2 `探针`·例
- 319/2 `节点选择`·例 · 320/2 `亲和性`·例 · 321/2 `初始化`·例 · 322/2 `钩子`·例 · 323/2 `ConfigMap`·例 · 324/2 `共享PID空间`·例 · 325/2 `用户命名空间`·题
- 326/2 `镜像卷`·题 · 327/2 `emptyDir权限`·例 · 328/2 `绑定挂载选项`·例 · 329/2 `临时卷变更`·版 · 330/2 `静态Pod`·例 · 331/2 `Compose迁移`·例 · 332/2 `集群PSA`·例
- 333/2 `命名空间PSA`·例 · 334/2 `替换PSP`·版
- 335/1 **观测排障**·例 · 336/2 `日志`·例 · 337/2 `监控`·例
- 338/2 `应用排错`·例 · 339/3 `Pod`·例 · 340/3 `Service`·例 · 341/3 `StatefulSet`·例 · 342/3 `失败原因`·例 · 343/3 `init容器`·例 · 344/3 `调试运行中Pod`·例
- 345/3 `容器终端`·例
- 346/2 `集群排错`·例 · 347/3 `kubectl诊断`·例 · 348/3 `资源指标`·例 · 349/3 `监视工具`·例 · 350/3 `节点健康`·例 · 351/3 `crictl`·题 · 352/3 `拓扑异常`·例
- 353/3 `审计`·例 · 354/3 `节点调试`·例 · 355/3 `Telepresence`·题 · 356/3 `Windows排障`·题
- 357/1 **管理对象**·例 · 358/2 `声明式文件`·例 · 359/2 `Kustomize`·例 · 360/2 `命令式文件`·例 · 361/2 `命令式调用`·例 · 362/2 `Patch`·例 · 363/2 `版本迁移`·版
- 364/1 **管理Secret**·例 · 365/2 `命令`·例 · 366/2 `清单`·例 · 367/2 `Kustomize`·例
- 368/1 **注入数据**·例 · 369/2 `启动参数`·例 · 370/2 `变量依赖`·例 · 371/2 `环境变量`·例 · 372/2 `初始化变量`·例 · 373/2 `环境元数据`·例 · 374/2 `文件元数据`·例
- 375/2 `凭据注入`·例
- 376/1 **运行应用**·例 · 377/2 `无状态`·例 · 378/2 `手动伸缩`·例 · 379/2 `更新`·例 · 380/2 `单实例`·例 · 381/2 `有状态副本`·例 · 382/2 `有状态伸缩`·例
- 383/2 `删除StatefulSet`·例 · 384/2 `强删风险`·例 · 385/2 `HPA演进`·例 · 386/2 `干扰预算`·例 · 387/2 `API访问`·例
- 388/1 **批作业**·例 · 389/2 `定时`·例 · 390/2 `粗粒度队列`·例 · 391/2 `细粒度队列`·例 · 392/2 `索引任务`·例 · 393/2 `Pod间通信`·例 · 394/2 `模板展开`·例
- 395/2 `失败重试`·例
- 396/1 **应用入口**·例 · 397/2 `仪表盘`·版 · 398/2 `集群访问`·例 · 399/2 `单上下文`·例 · 400/2 `多上下文`·例 · 401/2 `端口转发`·例 · 402/2 `Service访问`·例
- 403/2 `前后端`·例 · 404/2 `外部均衡器`·例 · 405/2 `镜像清单`·例 · 406/2 `共享卷`·例 · 407/2 `DNS配置`·例 · 408/2 `服务访问`·例
- 409/1 **扩展集群**·例 · 410/2 `聚合层`·例 · 411/2 `CRD`·例 · 412/3 `自定义类型`·例 · 413/3 `多版本`·版 · 414/2 `扩展API`·例 · 415/2 `多调度器`·例
- 416/2 `HTTP代理`·题 · 417/2 `SOCKS5代理`·题 · 418/2 `Konnectivity`·题
- 419/1 **TLS**·例 · 420/2 `签发`·例 · 421/2 `kubelet轮转`·例 · 422/2 `TLS管理`·例 · 423/2 `手动轮换`·例
- 424/1 **守护进程**·例 · 425/2 `部署`·例 · 426/2 `滚更`·例 · 427/2 `回退`·例 · 428/2 `指定节点`·例
- 429/1 **网络**·例 · 430/2 `hosts扩展`·例 · 431/2 `服务网段扩容`·例 · 432/2 `默认服务CIDR`·例 · 433/2 `双栈校验`·例
- 434/1 **kuberc**·版
- 435/1 **kubectl插件**·题
- 436/1 **大页**·例
- 437/1 **GPU**·例

### 教程（45）

- 438/0 **教程**·例
- 439/1 **首次部署**·例
- 440/1 **六步入门**·例 · 441/2 `建群`·例 · 442/3 `建群验证`·例 · 443/2 `发布`·例 · 444/3 `创建对象`·例 · 445/2 `查看实例`·例 · 446/3 `观察节点`·例
- 447/2 `暴露`·例 · 448/3 `请求路径`·例 · 449/2 `扩容`·例 · 450/3 `副本校验`·例 · 451/2 `更新`·例 · 452/3 `滚动验证`·例
- 453/1 **配置教程**·例 · 454/2 `更新投射`·例 · 455/2 `Redis配置`·例 · 456/2 `采用边车`·例 · 457/2 `持久卷`·例
- 458/1 **安全教程**·例 · 459/2 `全局限制`·例 · 460/2 `命名空间限制`·例 · 461/2 `AppArmor`·例 · 462/2 `seccomp`·例
- 463/1 **无状态**·例 · 464/2 `灰度`·例 · 465/2 `公网地址`·例 · 466/2 `留言板`·例
- 467/1 **有状态**·例 · 468/2 `稳定身份`·例 · 469/2 `博客与数据库`·例 · 470/2 `Cassandra`·例 · 471/2 `ZooKeeper`·题
- 472/1 **集群实验**·例 · 473/2 `非root运行`·例 · 474/2 `Swap`·例 · 475/2 `Pod级资源管理`·例 · 476/2 `DRA驱动`·例 · 477/2 `准入策略`·例 · 478/2 `租户边界`·例
- 479/1 **服务教程**·例 · 480/2 `连通`·例 · 481/2 `源地址`·例 · 482/2 `终止端点`·例

### 参考（348）

- 483/0 **参考**·例
- 484/1 **术语**·题
- 485/1 **API概览**·例 · 486/2 `声明校验`·例 · 487/2 `对象操作`·例 · 488/2 `SSA`·例 · 489/2 `客户端`·例 · 490/2 `CEL`·题 · 491/2 `移除与迁移`·版
- 492/2 `健康端点`·例
- 493/1 **访问控制**·例 · 494/2 `认证`·例 · 495/2 `引导令牌`·例 · 496/2 `授权`·例 · 497/2 `RBAC`·例 · 498/2 `Node鉴权`·例 · 499/2 `Webhook鉴权`·例
- 500/2 `ABAC`·例 · 501/2 `准入`·例 · 502/2 `动态准入`·例 · 503/2 `管理账号`·例 · 504/2 `模拟身份`·例 · 505/2 `CSR`·例 · 506/2 `PSP对照`·版
- 507/2 `kubelet鉴权`·例 · 508/2 `TLS引导`·例 · 509/2 `静态准入`·例 · 510/2 `变更策略`·题 · 511/2 `校验策略`·题
- 512/1 **废弃策略**·版
- 513/1 **约定元数据**·例 · 514/2 `审计注解`·例
- 515/1 **资源API**·例 · 516/2 `组清单`·例
- 517/2 `Admissionregistration`·例 · 518/3 `MutatingAdmissionPolicy`·例 · 519/3 `MutatingAdmissionPolicyBinding`·例 · 520/3 `MutatingWebhookConfiguration`·例 · 521/3 `ValidatingAdmissionPolicy`·例 · 522/3 `ValidatingAdmissionPolicyBinding`·例 · 523/3 `ValidatingWebhookConfiguration`·例
- 524/2 `Apiextensions`·例 · 525/3 `CustomResourceDefinition`·例
- 526/2 `Apiregistration`·例 · 527/3 `APIService`·例
- 528/2 `Apiserverinternal`·例 · 529/3 `StorageVersion`·例
- 530/2 `Apps`·例 · 531/3 `ControllerRevision`·例 · 532/3 `DaemonSet`·例 · 533/3 `Deployment`·例 · 534/3 `ReplicaSet`·例 · 535/3 `StatefulSet`·例
- 536/2 `Autoscaling`·例 · 537/3 `HorizontalPodAutoscaler`·例
- 538/2 `Batch`·例 · 539/3 `CronJob`·例 · 540/3 `Job`·例
- 541/2 `Certificates`·例 · 542/3 `CertificateSigningRequest`·例 · 543/3 `ClusterTrustBundle`·例 · 544/3 `PodCertificateRequest`·例
- 545/2 `Coordination`·例 · 546/3 `Lease`·例 · 547/3 `LeaseCandidate`·例
- 548/2 `Discovery`·例 · 549/3 `EndpointSlice`·例
- 550/2 `Events`·例 · 551/3 `Event`·例
- 552/2 `Core`·例 · 553/3 `ComponentStatus`·例 · 554/3 `ConfigMap`·例 · 555/3 `Endpoints`·例 · 556/3 `Event`·例 · 557/3 `LimitRange`·例 · 558/3 `Namespace`·例
- 559/3 `Node`·例 · 560/3 `PersistentVolume`·例 · 561/3 `PersistentVolumeClaim`·例 · 562/3 `Pod`·例 · 563/3 `PodTemplate`·例 · 564/3 `ReplicationController`·例 · 565/3 `ResourceQuota`·例
- 566/3 `Secret`·例 · 567/3 `Service`·例 · 568/3 `ServiceAccount`·例
- 569/2 `Flowcontrol`·例 · 570/3 `FlowSchema`·例 · 571/3 `PriorityLevelConfiguration`·例
- 572/2 `Lifecycle`·例 · 573/3 `Eviction`·例 · 574/3 `EvictionRequest`·例
- 575/2 `Networking`·例 · 576/3 `IPAddress`·例 · 577/3 `Ingress`·例 · 578/3 `IngressClass`·例 · 579/3 `NetworkPolicy`·例 · 580/3 `ServiceCIDR`·例
- 581/2 `Node`·例 · 582/3 `RuntimeClass`·例
- 583/2 `Policy`·例 · 584/3 `PodDisruptionBudget`·例
- 585/2 `Rbac`·例 · 586/3 `ClusterRole`·例 · 587/3 `ClusterRoleBinding`·例 · 588/3 `Role`·例 · 589/3 `RoleBinding`·例
- 590/2 `Resource`·例 · 591/3 `DeviceClass`·例 · 592/3 `DeviceTaintRule`·例 · 593/3 `ResourceClaim`·例 · 594/3 `ResourceClaimTemplate`·例 · 595/3 `ResourcePoolStatusRequest`·例 · 596/3 `ResourceSlice`·例
- 597/2 `Scheduling`·例 · 598/3 `CompositePodGroup`·例 · 599/3 `PodGroup`·例 · 600/3 `PriorityClass`·例 · 601/3 `Workload`·例
- 602/2 `Storage`·例 · 603/3 `CSIDriver`·例 · 604/3 `CSINode`·例 · 605/3 `CSIStorageCapacity`·例 · 606/3 `StorageClass`·例 · 607/3 `VolumeAttachment`·例 · 608/3 `VolumeAttributesClass`·例
- 609/2 `Storagemigration`·例 · 610/3 `StorageVersionMigration`·例
- 611/1 **采集与探针**·例 · 612/2 `SLI`·例 · 613/2 `CRI指标`·例 · 614/2 `原生直方图`·题 · 615/2 `节点指标`·例 · 616/2 `PSI`·例 · 617/2 `z-pages`·题
- 618/2 `指标字典`·例
- 619/1 **安全通告**·例 · 620/2 `问题跟踪`·例 · 621/2 `披露`·例 · 622/2 `CVE`·题
- 623/1 **节点参考**·例 · 624/2 `进程检查点`·题 · 625/2 `内核条件`·版 · 626/2 `设备属性`·题 · 627/2 `CRI迁移`·例 · 628/2 `本机Pods接口`·例 · 629/2 `Pod级管理`·题
- 630/2 `标签`·例 · 631/2 `同步循环`·例 · 632/2 `本地状态`·例 · 633/2 `配置合并`·版 · 634/2 `设备插件协议`·版 · 635/2 `systemd看护`·版 · 636/2 `节点状态`·例
- 637/2 `seccomp`·例 · 638/2 `重启`·例 · 639/2 `Swap`·例
- 640/1 **网络参考**·例 · 641/2 `服务协议`·例 · 642/2 `端口`·例 · 643/2 `服务代理`·例
- 644/1 **存储参考**·例 · 645/2 `卷类型`·例
- 646/1 **安装命令**·例 · 647/2 `Kubeadm`·例 · 648/3 `kubeadm init`·例 · 649/3 `kubeadm join`·例 · 650/3 `kubeadm upgrade`·例 · 651/3 `kubeadm upgrade phases`·例 · 652/3 `kubeadm config`·例
- 653/3 `kubeadm reset`·例 · 654/3 `kubeadm token`·例 · 655/3 `kubeadm version`·例 · 656/3 `kubeadm alpha`·例 · 657/3 `kubeadm certs`·例 · 658/3 `kubeadm init phase`·例 · 659/3 `kubeadm join phase`·例
- 660/3 `kubeadm kubeconfig`·例 · 661/3 `kubeadm reset phase`·例 · 662/3 `实现细节`·例
- 663/1 **kubectl命令**·例 · 664/2 `导论`·例 · 665/2 `速查`·例 · 666/2 `生成参考`·例
- 667/3 `kubectl`·例 · 668/3 `annotate`·例 · 669/3 `api-resources`·例 · 670/3 `api-versions`·版 · 671/3 `apply`·版 · 672/4 `apply edit-last-applied`·版 · 673/4 `apply set-last-applied`·版
- 674/4 `apply view-last-applied`·版 · 675/3 `attach`·例 · 676/3 `auth`·例 · 677/4 `auth can-i`·例 · 678/4 `auth reconcile`·例 · 679/4 `auth whoami`·例 · 680/3 `autoscale`·例
- 681/3 `certificate`·例 · 682/4 `certificate approve`·例 · 683/4 `certificate deny`·例 · 684/3 `cluster-info`·例 · 685/4 `cluster-info dump`·例 · 686/3 `completion`·例 · 687/3 `config`·例
- 688/4 `config current-context`·例 · 689/4 `config delete-cluster`·例 · 690/4 `config delete-context`·例 · 691/4 `config delete-user`·例 · 692/4 `config get-clusters`·例 · 693/4 `config get-contexts`·例 · 694/4 `config get-users`·例
- 695/4 `config rename-context`·例 · 696/4 `config set`·例 · 697/4 `config set-cluster`·例 · 698/4 `config set-context`·例 · 699/4 `config set-credentials`·例 · 700/4 `config unset`·例 · 701/4 `config use-context`·例
- 702/4 `config view`·例 · 703/3 `cordon`·例 · 704/3 `cp`·例 · 705/3 `create`·例 · 706/4 `create clusterrole`·例 · 707/4 `create clusterrolebinding`·例 · 708/4 `create configmap`·例
- 709/4 `create cronjob`·例 · 710/4 `create deployment`·例 · 711/4 `create ingress`·例 · 712/4 `create job`·例 · 713/4 `create namespace`·例 · 714/4 `create poddisruptionbudget`·例 · 715/4 `create priorityclass`·例
- 716/4 `create quota`·例 · 717/4 `create role`·例 · 718/4 `create rolebinding`·例 · 719/4 `create secret`·例 · 720/4 `create secret docker-registry`·例 · 721/4 `create secret generic`·例 · 722/4 `create secret tls`·例
- 723/4 `create service`·例 · 724/4 `create service clusterip`·例 · 725/4 `create service externalname`·例 · 726/4 `create service loadbalancer`·例 · 727/4 `create service nodeport`·例 · 728/4 `create serviceaccount`·例 · 729/4 `create token`·例
- 730/3 `debug`·版 · 731/3 `delete`·例 · 732/3 `describe`·例 · 733/3 `diff`·例 · 734/3 `drain`·例 · 735/3 `edit`·例 · 736/3 `events`·版
- 737/3 `exec`·例 · 738/3 `explain`·例 · 739/3 `expose`·例 · 740/3 `get`·例 · 741/3 `kuberc`·例 · 742/4 `kuberc set`·例 · 743/4 `kuberc view`·例
- 744/3 `kustomize`·版 · 745/3 `label`·例 · 746/3 `logs`·例 · 747/3 `options`·例 · 748/3 `patch`·例 · 749/3 `plugin`·例 · 750/4 `plugin list`·例
- 751/3 `port-forward`·例 · 752/3 `proxy`·例 · 753/3 `replace`·版 · 754/3 `rollout`·版 · 755/4 `rollout history`·版 · 756/4 `rollout pause`·版 · 757/4 `rollout restart`·版
- 758/4 `rollout resume`·版 · 759/4 `rollout status`·版 · 760/4 `rollout undo`·版 · 761/3 `run`·版 · 762/3 `scale`·例 · 763/3 `set`·例 · 764/4 `set env`·例
- 765/4 `set image`·例 · 766/4 `set resources`·版 · 767/4 `set selector`·例 · 768/4 `set serviceaccount`·例 · 769/4 `set subject`·例 · 770/3 `taint`·例 · 771/3 `top`·例
- 772/4 `top node`·例 · 773/4 `top pod`·例 · 774/3 `uncordon`·例 · 775/3 `version`·版 · 776/3 `wait`·例 · 777/2 `Commands`·例 · 778/2 `综合命令用法`·例
- 779/2 `JSONPath`·例 · 780/2 `Docker操作对照`·例 · 781/2 `使用惯例`·例 · 782/2 `kuberc偏好`·例
- 783/1 **编码**·版 · 784/2 `KYAML`·版
- 785/1 **组件命令**·版 · 786/2 `现行门控`·版 · 787/2 `退役门控`·版 · 788/2 `kube-apiserver`·版 · 789/2 `kube-controller-manager`·版 · 790/2 `kube-proxy`·版 · 791/2 `kube-scheduler`·版
- 792/2 `kubelet`·版
- 793/1 **诊断**·版 · 794/2 `流控`·版
- 795/1 **配置接口**·版 · 796/2 `Client Authentication (v1)`·版 · 797/2 `Client Authentication (v1beta1)`·版 · 798/2 `Event Rate Limit (v1alpha1)`·版 · 799/2 `Image Policy API (v1alpha1)`·版 · 800/2 `kube-apiserver Admission (v1)`·版 · 801/2 `kube-apiserver Audit (v1)`·版
- 802/2 `kube-apiserver (v1)`·版 · 803/2 `kube-apiserver (v1alpha1)`·版 · 804/2 `kube-apiserver (v1beta1)`·版 · 805/2 `kube-controller-manager (v1alpha1)`·版 · 806/2 `kube-proxy (v1alpha1)`·版 · 807/2 `kube-scheduler (v1)`·版 · 808/2 `kubeadm (v1beta3)`·版
- 809/2 `kubeadm (v1beta4)`·版 · 810/2 `kubeconfig (v1)`·版 · 811/2 `Kubelet (v1)`·版 · 812/2 `Kubelet (v1alpha1)`·版 · 813/2 `Kubelet (v1beta1)`·版 · 814/2 `kubelet 凭据插件 (v1)`·版 · 815/2 `kuberc (v1)`·版
- 816/2 `kuberc (v1alpha1)`·版 · 817/2 `kuberc (v1beta1)`·版 · 818/2 `WebhookAdmission (v1)`·版
- 819/1 **外部API**·版 · 820/2 `Custom Metrics (v1beta2)`·版 · 821/2 `External Metrics (v1beta1)`·版 · 822/2 `Metrics (v1)`·版 · 823/2 `Metrics (v1beta1)`·版
- 824/1 **节点API**·版 · 825/2 `节点摘要 (v1alpha1)`·版
- 826/1 **调度参考**·版 · 827/2 `调度配置`·版 · 828/2 `调度策略`·版
- 829/1 **辅助工具**·版 · 830/2 `Docker与CRI命令对照`·版

### 文档贡献（41）

- 831/0 **文档贡献**·界
- 832/1 **参与方式**·界
- 833/1 **博客**·界 · 834/2 `稿件`·界 · 835/2 `规范`·界 · 836/2 `镜像`·界 · 837/2 `发布沟通`·界 · 838/2 `评审`·界
- 839/1 **修改建议**·界
- 840/1 **新内容**·界 · 841/2 `PR`·界 · 842/2 `预览`·界 · 843/2 `新特性`·界 · 844/2 `案例`·界
- 845/1 **审阅流程**·界 · 846/2 `审核`·界 · 847/2 `合并责任`·界
- 848/1 **翻译**·界
- 849/1 **工作组**·界 · 850/2 `职责`·界 · 851/2 `议题维护`·界 · 852/2 `PR维护`·界
- 853/1 **风格**·界 · 854/2 `内容`·界 · 855/2 `规范`·界 · 856/2 `图源`·界 · 857/2 `新主题`·界 · 858/2 `类型`·界 · 859/2 `编排`·界
- 860/2 `短代码`·界
- 861/1 **参考生成**·版 · 862/2 `引导`·版 · 863/2 `发布分支`·版 · 864/2 `上游代码`·版 · 865/2 `API字段生成`·版 · 866/2 `组件配置生成`·版 · 867/2 `命令生成`·版
- 868/2 `指标生成`·版 · 869/2 `组件参数生成`·版
- 870/1 **高级协作**·界
- 871/1 **访问统计**·界

### 站点测试（1）

- 872/0 **站点测试**·界

### 导航以下不能靠页名关闭的检查项

下面的未核单位是字段、选项或行为，不再算作新的侧栏位置。先用 K402、K403 演示的验证方法定位对应版本，再扩展原文。

| 路径 | 保留哪些更细的复查单位 | 如何决策 |
|---|---|---|
| kubectl / kubeadm | 每个子命令的别名、继承与局部参数、上下文、默认输出、退出状态、读写对象、dry-run 支持 | 查本机帮助，补省略参数与显式参数的输出差异；版本已变时优先改旧命令 |
| 组件参数 | 每个进程的命令行、配置 API、默认值来源、热更新或重启、托管面是否暴露 | 同名键逐项查优先级，特别是文件片段与启动实参；不默认都能覆盖 |
| API 字段 | 组、版本、Kind、作用域、必填、默认、枚举、空值、list 合并、子资源、存储转换、错误码 | 用一个读回对象和一个拒绝示例；从属资源由不同主体维护时分开讲 |
| 特性开关 | 引入、默认值、依赖、锁定、移除、回退的持久化影响 | 分控制面、节点和客户端查；已移除不代表行为消失 |
| 指标与调试 | 指标族、单位、标签、桶边界、隐藏/废弃版本、无数据与零值 | 核对实际暴露与采集，读一次计数和一个分布；不能从指标名推导因果 |
| 术语和任务例外 | 缩写、同名概念、跨平台差异、教程隐藏的云、插件和权限假设 | 已有机制只加反例；独立状态机或新通信接口才拆为新篇 |
| 参考生成 | API 和配置类型、命令树、组件帮助、指标登记、版本分支、生成输入和渲染输出 | 输入与目标版本不同时先纠正版本，生成文档与运行对象分别保留验证点 |

## ACK：产品入口、操作栏目与站内落点

[产品树](https://help.aliyun.com/zh/ack/) · 入口有的是目录壳，有的是合并后的概述；核的是技术能力和对应正文。目录壳只用来确定范围，不根据空页面推断功能。数字引用[对照表](./README.md)的稳定编号。对每一行还要按地域、产品形态、实际支持版本核对操作条件和异常，不能用 P01 覆盖其他产品线。

| 入口 | 向下一层查什么 | 问题与反例 |
|---|---|---|
| [P01 托管与专有集群](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/) | 集群形态、自动管理、凭据与控制面责任 | A294、A306：云任务成功而集群请求被拒 |
| [P02 ACK Edge](https://help.aliyun.com/zh/ack/ack-edge/) | 自治、托管与边缘组件、节点分段升级 | P08、P14、P15、A300：重连后配置仍旧 |
| [P03 灵骏集群](https://help.aliyun.com/zh/ack/ack-lingjun-managed-clusters/) | 节点池、通信插件、共享或独占、训练设备选路 | P09、A162–A167、A297：管理网通而集合通信慢 |
| [P04 云原生 AI 套件](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/) | AI作业、角色、数据集、预热、成员变化 | P10、A168–A184、A298：有卡却在等第一批数据 |
| [P05 ACK One](https://help.aliyun.com/zh/ack/distributed-cloud-container-platform-for-kubernetes/) | 多集群分发、入口、数据和写入隔离 | P11、A299：成员就绪但旧站仍可写 |
| [P06 Argo 工作流集群](https://help.aliyun.com/zh/ack/ack-argo-workflow-cluster/product-overview/) | 任务定义、并行实例、日志、持久化与回收 | P12、A301：状态在而输出已回收 |
| [P07 ACK Serverless](https://help.aliyun.com/zh/ack/serverless-kubernetes/) | 虚拟节点选择、实例供给、网络、卷与宿主依赖 | P13、P16、P17、A302：绑定后无实例 |
| [A01 集群](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/ack-cluster-overview/) | 创建、端点、控制面大小与可见性 | A201–A206、A306：端点和应用网络互相独立 |
| [A02 节点与节点池](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/nodes-and-node-pools/) | OS、普通与托管池、异构、混合、边缘、虚拟节点、实践与FAQ | A281–A293：节点数达标仍无容量 |
| [A03 工作负载](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/workloads/) | 镜像、模板与配置、工作负载排错 | A191、K393、K398：模板已更新未必产生新Pod |
| [A04 网络](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/network/) | CNI、服务、路由、DNS、负载均衡与出口 | A194–A200、A295：就绪探针与目标组探测不一致 |
| [A05 存储](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/csi-overview-1/) | 类型选择、CSI、拓扑、快照与挂接 | K398、A296：同名类不保证能读旧数据 |
| [A06 授权](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/authorization-overview/) | RAM、集群凭据、RBAC、策略 | A210–A222、A294：用户与工作负载不是同一主体 |
| [A07 组件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/component-overview) | 安装、自动维护、手工更新、卸载和回退 | A185、A223、A307：回退镜像不回退CRD |
| [A08 备份中心](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/backup-center-overview/) | 备份对象、卷数据、副本与跨集群重建 | A296：资源恢复成功但盘为空 |
| [A09 Knative](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/knative-overview/) | 修订、入口、扩缩、预热与冷启动 | A123–A142、A303：应用耗时短不代表用户等待短 |
| [A10 可观测性](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/observability-overview/) | 事件、日志、指标、追踪与采样 | A103–A105、A207–A209、A304：指标缺失不等于零 |
| [A11 AIOps 套件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/overview-of-the-aiops-suite/) | 检查、巡检与定点诊断 | A100–A102、A304：事后绿灯不能推翻早先异常 |
| [A12 成本套件](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/cost-management-suite-overview/) | 仅请求、已分配、利用率、产出和配额 | A311：物理闲置不代表还有调度额度 |
| [A13 弹性伸缩](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/auto-scaling-overview/) | 负载伸缩、节点伸缩、定时与预测、供应限制 | A112–A122、A290：数量与可用性时间差 |
| [A14 GPU](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/overview-5/) | GPU与其他设备、共享单位、互联、RDMA | A148–A160、A297：显存配额不表示整卡拓扑 |
| [A15 调度](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/scheduling-overview/) | 原生过滤、队列与拓扑感知、抢占 | K395、A298：入队不代表已选好节点 |
| [A16 服务网格](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/asm-overview/) | 注册、入口、gRPC、代理与可观测性 | A143–A147、A303：重试数不是请求数 |
| [A17 批量任务编排](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/batch-task-orchestration/) | 任务依赖、批处理与工作流清理 | A301：并行数受实际供应限制 |
| [A18 市场](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/marketplace/) | 仅ACR、模板、应用交付与供应链 | A185–A193、A310：主镜像可拉但初始化镜像不可拉 |
| [A19 Windows 容器](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/windows-containers/) | 节点池、工作负载、日志采集、DirectX | A308、K401：Linux检查不能直接复用 |
| [A20 安全沙箱](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/overview-10/) | 实例隔离、Kata差异、运行时和使用限制 | A305：选定handler不代表远程证明 |
| [A21 图形化应用](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/graphical-application/) | Linux图形、Unity渲染、编码和传输 | A309：有计算结果无画面 |
| [A22 ACK-TEE 机密计算](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/tee-based-confidential-computing/) | 机密计算、证明、凭据释放、沙箱组合 | A305：隔离与信任不是同一项保证 |
| [A276 ACK Agent Substrate](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/agent-substrate/) | 预览环境、模板、会话快照、工作空间、唤醒 | A276、A277、A305：重放进程不回滚外部写入 |

**横向复查。** 平台与 OS 生命周期、组件维护归属和兼容矩阵看 A306–A308；版本发布记录不能用最新上游默认值替代。镜像分发身份、摘要和冷启动看 A185–A193、A310。开发参考区分云操作请求与 Kubernetes API，支持文档只引用可观察限制和故障证据，不臆测托管内部实现。A12、A18 不引入价格条款。

### A02 的实践和 FAQ 分支

| 管理问题 | 对应阅读与核验 |
|---|---|
| 机型选择、多规格、属性匹配、部署集、抢占实例 | A291 §2，验共同规格下限、故障域、回收窗口 |
| 期望数开关及历史模式差异、游离节点、移除指定实例 | A291 §2，验成员归属与补机语义；A111 复核释放和保留 |
| 最大 Pod 数推导及调整、已有机器入池超时 | A290、A292，分名额、地址、网卡和 API 路径 |
| 改模板、换 OS、命名规则、GPU 内核升级、旧运行时故障 | A292 §3、K382–K384，分存量与新增机器验收 |
| 快照预置和按需拉取、kubelet 目录、数据盘自定义挂载 | A189–A190、A292，核实实际目录、格式化风险和首次读延迟 |
| 故障机迁移、跨区驱逐、专有控制面调整、云盒 | A293 §4，验预算、区域健康、多数派和本地资源依赖 |

## Agones：13 栏、91 个入口

[正式版 1.63.0](https://agones.dev/site/docs/) · 按[范围表](./scope.md)保留每个页面的独立链接。这里记录每栏要回查的内部机制。G01–G34 与 G35–G114 共同构成入口对照，不把同一个小节重复计作多篇文章。

| 栏目 | 项数 | 页内检查方向 | 读者回查 |
|---|---:|---|---|
| 平台定位 | 1 | Pod、实例、分配与游戏状态分属谁 | G01、G20、G100 |
| 预备知识 | 1 | 镜像、协议、地址、节点端口 | G21、G42 |
| 安装 | 17 | 平台、建群、Terraform、YAML、Helm、验收与升级 | G13–G16、G70–G79 |
| 初次使用 | 7 | 单进程、服组、策略、Webhook、Wasm、Go改造 | G17–G19、G47、G51–G52、G80 |
| 指南 | 24 | 阶段、云环境、九类SDK、本地、Windows、更新、健康、席位、探测、观测、API与诊断 | G27–G34、G42–G45、G66–G69、G81–G92 |
| 集成模式 | 7 | 分配、注册、灰度、复用、密度、玩家容量 | G35–G41、G50、G54、G58、G60 |
| 语言教程 | 4 | 构建、就绪、健康、停止和镜像入口 | G93–G96 |
| 对象参考 | 6 | 声明与状态、分配返回、自动伸缩、生成字段 | G22–G26、G35–G55、G104 |
| 示例 | 4 | 控制器、已有专服与外部客户端 | G97–G101 |
| 高级 | 10 | 架构、装箱、选主、驱逐、资源、调试、分配、跨集群、账号 | G38、G46、G55–G56、G61–G65、G102 |
| 常见问题 | 1 | 自定义状态、规模约束、镜像、地址、现有控制器差异 | G100、G108 |
| 第三方内容 | 6 | 演讲、文章、访谈、示例、库的协议和维护成本 | G109–G114 |
| 贡献 | 3 | 提案、实现、正式发布、生成物与版本条件 | G103–G107 |
