---
title: "OpenYurt：零侵入式云原生边缘平台"
sidebar_label: "04. OpenYurt：零侵入式云原生边缘平台"
sidebar_position: 4
description: "OpenYurt 是阿里巴巴开源的零侵入式云原生边缘平台，支持 Kubernetes 集群一键扩展到边缘，具备边缘自治、节点池、流量闭环等特性。"
tags: [Kubernetes, 边缘计算, PartIII, 学习路线]
---

# OpenYurt：零侵入式云原生边缘平台

门店与中心断网半小时，原有进程还在接单。如果这时 kubelet 重启，谁告诉它应该恢复哪些容器？如果中心又补了一个副本，两边会不会同时写一笔订单？

## 1. 项目简介 {/* #项目简介 */}

[OpenYurt](https://github.com/openyurtio/openyurt) 是阿里巴巴云原生团队于 2020 年 5 月开源的边缘计算平台，目前已加入 CNCF（Cloud Native Computing Foundation，云原生计算基金会）沙箱项目。它号称业界首个**零侵入式**的云原生边缘平台，强调“**Kubernetes 零修改**”和“**云边端一体化**”设计理念。

OpenYurt 基于原生 Kubernetes（K8s, Kubernetes）架构，通过附加组件的方式赋予边缘能力，用户可以一键将现有 Kubernetes 集群转换为 OpenYurt 边缘集群，同样也能平滑回退。这种非侵入性使得 OpenYurt 可以紧跟上游 Kubernetes 版本演进，而无需像某些定制发行版那样重做适配。

OpenYurt 致力于提供从云到边再到端的统一基础设施，让用户以一致的方式管理海量分布在不同地域的边缘节点和设备。

OpenYurt 名称中的“Yurt”原意为蒙古包，寓意将分散的边缘节点像帐篷一样连接成一个整体的“游牧部落”。在架构上，OpenYurt 保留了标准 Kubernetes 的控制平面在云端、节点在边缘的模式：云端仍运行标准的 kube-apiserver、etcd、scheduler、controller-manager 等组件，边缘节点运行标准 kubelet 和 kube-proxy。

OpenYurt 通过增加一系列云边组件，使得边缘节点即使在网络不稳定时也能正常运行，并提供对边缘场景有用的增强能力。其关键设计包括边缘侧的 YurtHub 组件和云端的 YurtControllerManager（后改进为 Yurt-Manager）等。

## 2. 系统架构总览 {/* #系统架构总览 */}

下图以包含池长、隧道组件的架构为例，体现云端控制面与边缘节点池的协作关系。组件会随版本变化，读图时首先关注节点上 kubelet 到 YurtHub 再到 API Server 的请求路径。

```mermaid
graph TB
    subgraph "云端环境"
        KAS[kubernetes-apiserver]
        YM[yurt-manager<br/>控制器与 Webhook]
        YTS[yurt-tunnel-server<br/>可选组件]
    end

    subgraph "边缘环境 - 节点池A"
        subgraph "边缘节点1（池长）"
            YH1[yurthub<br/>API 代理与缓存]
            YC1[yurt-coordinator<br/>池长]
            Kubelet1[kubelet]
        end

        subgraph "边缘节点2"
            YH2[yurthub<br/>API 代理与缓存]
            Kubelet2[kubelet]
        end
    end

    subgraph "边缘环境 - 节点池B"
        subgraph "边缘节点3"
            YH3[yurthub<br/>API 代理与缓存]
            YID[yurt-iot-dock<br/>IoT 管理]
            Kubelet3[kubelet]
        end
    end

    KAS --> YM
    YM -.->|管理节点池| YH1
    YM -.->|管理节点池| YH2
    YM -.->|管理节点池| YH3

    Kubelet1 --> YH1
    Kubelet2 --> YH2
    Kubelet3 --> YH3

    YH1 -.->|API 请求| KAS
    YH2 -.->|API 请求| KAS
    YH3 -.->|API 请求| KAS

    YH1 <--> YC1
    YH2 -.->|池内数据| YC1
```

![OpenYurt 高层系统架构](/images/k8s/edge-computing/openyurt/06ce6af1c4e546b0aff8a89bea7be70f.svg)

如图所示，OpenYurt 采用典型的云 - 边架构，云端 Kubernetes 控制面统一管理多个物理分布的边缘节点池。每个边缘节点运行 `yurthub` 作为本地 API 代理与缓存，保障网络分区时的自治能力。

## 3. 主要组件与核心关系 {/* #主要组件与核心关系 */}

下图展示了 OpenYurt 中央控制器（yurt-manager）、自定义资源（CRD, Custom Resource Definition）及节点侧组件的关系。该图有助于理解控制器、CRD 以及节点功能模块之间的协作方式。

```mermaid
graph LR
    subgraph "yurt-manager 进程"
        NPC[NodePoolController]
        YASC[YurtAppSetController]
        YSSC[YurtStaticSetController]
        PAC[PlatformAdminController]
        PSC[PoolServiceController]
        Webhooks[AdmissionWebhooks]
    end

    subgraph "节点组件"
        YH[yurthub<br/>pkg/yurthub]
        YC[yurt-coordinator<br/>cmd/yurt-coordinator]
        YID[yurt-iot-dock<br/>cmd/yurt-iot-dock]
    end

    subgraph "自定义资源"
        NP[NodePool<br/>apps.openyurt.io/v1beta1]
        YAS[YurtAppSet<br/>apps.openyurt.io/v1beta1]
        YSS[YurtStaticSet<br/>apps.openyurt.io/v1alpha1]
        PA[PlatformAdmin<br/>iot.openyurt.io/v1alpha2]
        PS[PoolService<br/>net.openyurt.io/v1alpha1]
    end

    NPC --> NP
    YASC --> YAS
    YSSC --> YSS
    PAC --> PA
    PSC --> PS

    YSS -.->|管理 StaticPods| YH
    PA -.->|部署| YID
    NP -.->|分组| YH
    NP -.->|分组| YC

    YH <--> YC
```

![OpenYurt 组件关系](/images/k8s/edge-computing/openyurt/ecac60dad959b620960473fc87a386d6.svg)

## 4. 组件部署架构 {/* #组件部署架构 */}

下图说明了各核心组件在 Kubernetes 集群中的部署方式。通过该图可以直观了解控制面与边缘节点池的组件分布及其协作关系。

```mermaid
graph TB
    subgraph "Kubernetes 集群"
        subgraph "控制面节点"
            YM_POD[yurt-manager Pod<br/>Deployment]
            KAPI[kube-apiserver]
        end

        subgraph "边缘节点池"
            subgraph "节点1（池长）"
                YH1_POD[yurthub 静态 Pod<br/>YurtStaticSet 管理]
                YC1_POD[yurt-coordinator Pod<br/>Deployment]
                KUBELET1[kubelet]
            end

            subgraph "节点2"
                YH2_POD[yurthub 静态 Pod<br/>YurtStaticSet 管理]
                KUBELET2[kubelet]
            end
        end
    end

    YM_POD -.->|管理 CRD| KAPI
    YM_POD -.->|创建 YurtStaticSet| YH1_POD
    YM_POD -.->|创建 YurtStaticSet| YH2_POD
    YM_POD -.->|管理 NodePool| YC1_POD

    KUBELET1 --> YH1_POD
    KUBELET2 --> YH2_POD

    YH1_POD -.->|池长选举| YC1_POD
    YH2_POD -.->|查询池数据| YC1_POD
```

![OpenYurt 组件部署架构](/images/k8s/edge-computing/openyurt/386e3c021b0fc71f19d83263c08be46b.svg)

## 5. 主要组件功能表 {/* #主要组件功能表 */}

下表总结了 OpenYurt 各核心组件的作用、部署方式及关键特性。通过该表可以快速了解各组件的定位和功能。

| 组件 | 主要作用 | 部署方式 | 关键特性 |
| --- | --- | --- | --- |
| **yurt-manager** | 中央控制器与 webhook 管理 | 云端（Deployment） | 节点池管理、应用编排、准入控制 |
| **yurthub** | 节点侧 API 代理与缓存 | 边缘（静态 Pod） | 请求代理、本地缓存、边缘自治 |
| **yurt-coordinator** | 池长选举与流量复用 | 边缘（Deployment） | 池长选举、池内数据共享 |
| **yurt-iot-dock** | IoT 设备管理 | 边缘（可选） | EdgeX 集成、设备生命周期管理 |

## 6. 版本兼容性 {/* #版本兼容性 */}

按[目标版本发布记录](https://github.com/openyurtio/openyurt/releases)核对 Kubernetes 版本、节点镜像、CRD 与 Webhook 是否匹配。不能把某一版验证过的 Kubernetes 版本理解为“所有更早版本都兼容”。先确定实际安装的组件，再核对该版[节点自治机制](https://openyurt.io/docs/user-manuals/node-management/configure-node-autonomy/)，尤其不能把旧架构图里的池长当成所有版本的必装项。

## 7. 关键特性与能力 {/* #关键特性与能力 */}

OpenYurt 具备以下核心特性，支撑其在边缘计算领域的广泛应用：

- **边缘自治**：通过 `yurthub` 本地缓存，节点在云端失联时可继续运行，保障业务连续性。
- **节点池分组**：支持将边缘节点按地理或业务逻辑分组，实现区域感知的应用部署。
- **流量复用**：通过 `yurt-coordinator` 池长机制，池内数据共享，减少云边流量。
- **IoT 集成**：原生支持 EdgeX Foundry，通过 `yurt-iot-dock` 和 PlatformAdmin CRD 管理边缘设备。
- **服务拓扑**：支持基于节点池的服务发现与流量路由，实现本地流量闭环。
- **零侵入架构**：不修改 Kubernetes 核心，支持一键集成与回退，兼容性强。
- **社区与生态**：CNCF 沙箱项目，社区活跃，生态丰富。

## 8. 典型应用场景 {/* #典型应用场景 */}

OpenYurt 适用于希望将现有 Kubernetes 集群扩展到边缘的用户，以及多场景融合的边缘计算需求。例如：

- 企业统一纳管门店节点，在断网时尽量保留能独立工作的本地服务。
- 运营商 MEC（Multi-access Edge Computing，多接入边缘计算）场景，边缘机房与中心云联动。
- 物联网、分布式云、制造、零售、医疗等行业的边缘节点统一管理与自治。

### 8.1 同一场断网，三种不同的失败

| 时间 | 现场 | 应该验证什么 |
|---|---|---|
| 09:00 | 门店断开上行，原进程仍能接单 | 本地数据库、域名解析和授权是否真的不依赖中心，不能只看进程存活 |
| 09:05 | kubelet 重启 | YurtHub 是否已有该 Pod 的期望配置，本地是否还有镜像和可挂载数据；缓存 API 对象不是缓存镜像 |
| 09:10 | 云端发布新版本 | 旧节点看不到新的期望状态。另查自治时长与驱逐行为，不能假定中心不会创建替代副本 |
| 09:30 | 连接恢复 | 比对两端的 Pod UID、镜像摘要、配置版本和最后一笔已确认写入，再放开跨站流量 |

```bash
kubectl get node edge-a -o wide
kubectl get lease edge-a -n kube-node-lease -o jsonpath='{.spec.renewTime}'
kubectl get pod -n shop -o custom-columns='NAME:.metadata.name,UID:.metadata.uid,NODE:.spec.nodeName,IMAGE:.status.containerStatuses[*].imageID'
```

这些命令读到的是中心的视角。若有心跳代理，需确认是谁在续租；断网期间不能用中心缓存的 Running 证明现场仍能接单。通过已授权的本地观测比对运行时、缓存代理日志和业务探测结果。

**问题：** 能将自治时长无限延长来保证可靠性吗？

**答案：** 长窗口有利于网络波动时保留工作负载，却也可能推迟真正硬件故障时的接替。涉及独占写入时要让存储或业务侧拒绝过期写入者，并用订单号去重。仅调心跳或驱逐时限无法排除双写。

### 8.2 门店断联后，为什么一边重启成功，另一边却补了副本

[ACK Edge 的节点自治说明](https://help.aliyun.com/zh/ack/ack-edge/user-guide/configure-node-autonomy)区分自治与非自治，文档所述接入流程默认非自治。这个产品设置不能用来推断任意 OpenYurt 集群的默认行为。迁移时先查当前节点实际策略、版本与例外，再分两列看证据：

| 时刻 | 边缘节点 | 中心控制面 |
|---|---|---|
| 断联前 | 记录运行中的 Pod UID、配置摘要、可用镜像和离线依赖 | 记录工作负载期望数、节点自治配置、容忍与副本放置约束 |
| 断联期间 | 核对原进程是否还在，本地重启后用的是哪份配置 | 确认心跳来自谁、是否出现删除时间、是否另有替代实例 |
| 恢复时 | 比对本地最后提交的业务序号和待同步记录 | 按 UID 区分旧实例归队与新实例接管，再确认持有写权限的一方 |

如果现场只提供一张“服务进程已经重启”的截图，能证明本地恢复发生过，却不能证明中心没有另派实例。反过来，中心没有发生驱逐，也不能保证应用离线后还能访问中心数据库。对允许断网采集的业务，可以按设备编号和单调序号去重；独占控制类任务则需要可验证的写入权，不能确认时停止危险写入。

### 8.3 控制面升级成功，为什么边缘节点池还不能算完成

在[ACK Edge 集群升级说明](https://help.aliyun.com/zh/ack/ack-edge/user-guide/upgrade-ack-edge-cluster)所述流程中，控制面、云端节点池和边缘节点池有各自的升级结果。前两者完成，不代表每个站点都收到了软件包并重启了正确的服务。自建环境中也要把这三份清单分开看。

先做版本核对。旧文档以 1.24 等版本演示，所列升级路径、版本跨度和脚本并不自动适用于其他版本。先取得目标产品实际开放的升级路径，再查上游的[版本偏差与插件兼容性](../../kubernetes/operations/cluster/07-Kubernetes生产集群升级前检查与故障回退.md)。任一侧不支持，先停止升级计划。

```bash
# 中心视角：Node 最后一次上报的信息
kubectl get nodes -o custom-columns='NODE:.metadata.name,KUBELET:.status.nodeInfo.kubeletVersion,CRI:.status.nodeInfo.containerRuntimeVersion,OS:.status.nodeInfo.osImage'
kubectl get pods -A --field-selector spec.nodeName=edge-a -o wide

# 站点视角：以 systemd、containerd 且已配置 crictl 端点的主机为例
systemctl show kubelet containerd -p Id -p ActiveState -p ExecMainStartTimestamp
crictl version
journalctl -u kubelet -u containerd --since '30 minutes ago' --no-pager
```

| 观察结果 | 解释与下一步 |
|---|---|
| 中心仍报旧版本，站点已重启 | 核实运行中的服务、实际 CRI 端点、最后心跳和节点身份，不能只读安装包版本 |
| kubelet 新版，业务仍在旧环境 | 查运行时、镜像摘要、Pod UID 和新建沙箱事件。老容器存活不能证明新容器能创建 |
| 节点 Ready，断联后无法重启服务 | 核对新运行时自己的镜像缓存、离线配置、证书和本地存储；只在原运行时缓存过镜像不够 |

历史迁移中，Kubernetes 移除内置 dockershim 与“不再能使用 Docker 构建的镜像”是两件事。运行时迁移改变的是 kubelet 连接的 CRI 服务，以及本机镜像、日志和容器状态的管理位置。迁移到自建环境时，按实际组件检查 YurtHub 等代理对 API 的访问与缓存，不能把产品升级脚本当作 OpenYurt 的通用命令。

### 8.4 灰度期间有一台断联，还能动第二台吗

设每个站点有 3 台能独立提供同一业务的节点，要求任意时刻至少 2 台**已验证可服务**。升级会让目标节点暂时退出。站点 A 已有 1 台失联且无法本地确认，站点 B 三台均健康。

| 站点 | 可确认服务数 | 还要保留 | 此刻最多新增退出 |
|---|---:|---:|---:|
| A | 2 | 2 | 0 |
| B | 3 | 2 | 1 |

先按每个站点计算 `max(0, 可确认服务数 − 最低服务数)`，再考虑共享出口、单写角色和剩余负载。这个算例假定节点等价、没有额外故障预留；若要求维护期间还能再坏一台，B 也不能直接升级。产品允许的[单批规模](https://help.aliyun.com/zh/ack/ack-edge/user-guide/upgrade-edge-node)不能替代现场可用性计算。

**问题：** B 的第一台升级过程中失联，中心任务超时，能按“失败未生效”重试并开始下一台吗？

**答案：** 不能。超时可能发生在已经替换运行时、尚未回传结果的阶段。先冻结该站点下一批，保留任务号、主机身份和当前阶段；从现场核对服务启动时间、新旧实例、写入权和最后成功请求。重连后再比对中心上报与本地结果，确认没有重复执行、能创建新容器且恢复到三台可服务，才重新计算下一批预算。

### 8.5 断网四小时，重连时哪份状态算数

以门店 A 为例。10:00 缓存的配置为 v7，10:05 云端改到 v8，10:10 边缘到云端仍不通。旧进程可能继续使用 v7；本地代理能否为重启提供对象视图取决于缓存范围。未缓存的镜像、需要在线交换的凭据和远端数据库不会因为有本地代理而出现。

| 时刻 | 云端看到 | 现场要验证 |
|---|---|---|
| 分区期间 | 状态过期，心跳缺失 | 本地进程是否前进、最后有效配置、离线写入序号 |
| 重连初期 | Node 恢复 Ready | 新期望是否到达，旧进程是否退出，镜像和证书能否续用 |
| 重连以后 | 副本与版本对齐 | 离线记录按设备与序号去重补交，实测本地读写与上游结果一致 |

在有权限的节点用 `crictl ps`、`journalctl -u kubelet --since '30 min ago'` 取本机证据；管理机用 `kubectl get node -o wide` 对照上报时间。不要用一条过期的集群状态替代现场判断。

ACK Edge 的控制面升级、边缘组件更新与节点升级分别核对支持组合。在可连通的试点站先验证升级、短暂离线、进程重建、重新同步四段；离线节点没有回报前，不能把控制面升级成功标成全部站点完成。OpenYurt 的组件名和支持矩阵不能直接套到托管服务上。

## 9. 总结 {/* #总结 */}

断连时有两份状态：中心最后观察到的节点，以及节点最后拿到的工作负载。缓存帮助节点恢复，自治策略影响中心何时替换副本；哪一边能写业务数据仍由应用和存储保证。
