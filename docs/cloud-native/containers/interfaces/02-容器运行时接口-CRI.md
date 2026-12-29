---
title: "容器运行时接口（CRI）"
sidebar_label: "02. 容器运行时接口（CRI）"
sidebar_position: 2
description: "容器运行时接口（CRI）是 Kubernetes 中定义容器和镜像服务的核心接口，基于 gRPC 协议，支持多种容器运行时后端如 containerd、CRI-O 等，为 Kubernetes 提供了灵活的容器运行时选择。"
tags: [Kubernetes, 开放接口, 学习路线]
---

# 容器运行时接口（CRI）

> CRI（Container Runtime Interface）为 Kubernetes 提供了标准化的容器运行时抽象层，支持多种运行时后端，极大提升了平台的灵活性和可扩展性。

## 1. 总览 {/* #总览 */}

容器运行时接口（CRI）是一个插件接口，使 kubelet 能够在无需重新编译 Kubernetes 组件的情况下，支持多种容器运行时。CRI 由 Protocol Buffer 定义和 gRPC API 组成，规定了 Kubernetes 与容器运行时实现之间的契约。

CRI **不是**通用的容器运行时 API，它专为 kubelet 与运行时通信以及节点级故障排查工具（如 `crictl`）设计。API 设计以 Kubernetes 为中心，可能包含 kubelet 所需的调用顺序或参数假设。

## 2. CRI 解决的问题 {/* #cri-解决的问题 */}

在 CRI 出现之前，集成新的容器运行时需要修改和重新编译 kubelet 代码。这种紧耦合导致：

- 难以支持多种容器运行时实现
- 难以尝试新运行时技术
- 运行时厂商难以独立开发
- Kubernetes 代码库中需维护运行时相关代码

CRI 引入了抽象层，将编排（kubelet）与容器生命周期管理（运行时实现）分离。

下图展示了 CRI 作为抽象层的演进过程：

```mermaid
graph TB
    subgraph "CRI 之前"
        KB1["Kubelet<br/>(含运行时代码)"]
        KB1 -->|"紧耦合"| RT1["容器运行时"]
    end

    subgraph "有了 CRI"
        KB2["Kubelet<br/>(运行时无关)"]
        CRI["CRI API<br/>Protocol Buffer 定义<br/>gRPC 接口"]
        RT2A["containerd"]
        RT2B["CRI-O"]
        RT2C["其他运行时"]

        KB2 -->|"gRPC 调用"| CRI
        CRI -->|"由实现"| RT2A
        CRI -->|"由实现"| RT2B
        CRI -->|"由实现"| RT2C
    end
```

![CRI 作为抽象层](/images/k8s/interfaces/cri/3f506382e51979972aa6a2c79d45c9d0.svg)

抽象层允许运行时实现独立演进，同时为 kubelet 保持稳定接口。

## 3. CRI 服务架构 {/* #cri-服务架构 */}

CRI 定义了两个主要的 gRPC 服务，各自职责如下：

### 3.1 RuntimeService {/* #runtimeservice */}

`RuntimeService` 管理 Pod 沙箱和容器的完整生命周期。Pod 沙箱是 Kubernetes Pod 的运行时表示，提供容器共享的环境（如网络、IPC 等）。

### 3.2 ImageService {/* #imageservice */}

`ImageService` 独立处理所有镜像相关操作，允许运行时分别使用不同后端存储镜像和运行容器。

下图展示了 CRI 的两大服务及其主要操作：

```mermaid
graph TB
    CRI["容器运行时接口"]

    subgraph RS["RuntimeService"]
        direction TB

        PS["Pod 沙箱操作<br/>RunPodSandbox<br/>StopPodSandbox<br/>RemovePodSandbox<br/>PodSandboxStatus<br/>ListPodSandbox<br/>UpdatePodSandboxResources"]

        CT["容器操作<br/>CreateContainer<br/>StartContainer<br/>StopContainer<br/>RemoveContainer<br/>ContainerStatus<br/>ListContainers<br/>UpdateContainerResources"]

        EX["执行操作<br/>ExecSync<br/>Exec<br/>Attach<br/>PortForward<br/>ReopenContainerLog<br/>CheckpointContainer"]

        OBS["可观测性<br/>ContainerStats<br/>ListContainerStats<br/>PodSandboxStats<br/>ListPodSandboxStats<br/>GetContainerEvents<br/>ListMetricDescriptors<br/>ListPodSandboxMetrics"]

        CFG["配置<br/>Version<br/>Status<br/>RuntimeConfig<br/>UpdateRuntimeConfig"]
    end

    subgraph IS["ImageService"]
        IMG["镜像操作<br/>ListImages<br/>ImageStatus<br/>PullImage<br/>RemoveImage<br/>ImageFsInfo"]
    end

    CRI --> RS
    CRI --> IS

    PS -.->|"容器运行于其中"| CT
```

![CRI 的两大服务及其操作](/images/k8s/interfaces/cri/b9f14183ba0ee7115706e4b5a0d623ba.svg)

RuntimeService 与 ImageService 的分离为运行时管理镜像和容器提供了灵活性。

## 4. 技术基础 {/* #技术基础 */}

CRI 基于两项核心技术：

- **Protocol Buffers**：高效、语言无关的接口定义和序列化机制
- **gRPC**：基于 HTTP/2 的高性能 RPC 框架

下图展示了 gRPC 与 Protocol Buffers 在 CRI 中的作用和调用关系：

```mermaid
graph BT
    subgraph "消费者"
        KUBELET("kubelet")
        CRICTL("crictl CLI")
    end

    subgraph "CRI API 层"
        GRPC_DEF("gRPC 服务定义<br/>RuntimeService<br/>ImageService")
        PB_MSG("Protocol Buffer 消息<br/>PodSandboxConfig<br/>ContainerConfig<br/>ContainerStatus<br/>...")
    end

    subgraph "运行时实现"
        CONTAINERD("containerd CRI 插件")
        CRIO("CRI-O")
        OTHER("其他运行时")
    end

    KUBELET -->|"gRPC 客户端调用"| GRPC_DEF
    CRICTL -->|"gRPC 客户端调用"| GRPC_DEF

    GRPC_DEF -->|"序列化使用"| PB_MSG

    GRPC_DEF -->|"由实现"| CONTAINERD
    GRPC_DEF -->|"由实现"| CRIO
    GRPC_DEF -->|"由实现"| OTHER
```

![gRPC 与 Protocol Buffers 在 CRI 中的作用](/images/k8s/interfaces/cri/a9ffe9bc753405c70dcc0584acc64bc7.svg)

## 5. 关键概念 {/* #关键概念 */}

### 5.1 Pod 沙箱 {/* #pod-沙箱 */}

Pod 沙箱是 Kubernetes Pod 的运行时表示，提供容器共享的执行环境，包括：

- 网络命名空间与 IP 地址
- IPC 命名空间
- PID 命名空间配置
- 用户命名空间映射（用户隔离）
- Pod 级资源约束

`RunPodSandbox` RPC 创建并启动 Pod 沙箱，确保其就绪后才能在其中创建容器。

### 5.2 容器生命周期 {/* #容器生命周期 */}

容器在 Pod 沙箱内创建，生命周期如下：

1. **创建**：`CreateContainer` 在沙箱内分配容器资源
2. **启动**：`StartContainer` 启动容器
3. **停止**：`StopContainer` 优雅停止容器（带超时）
4. **删除**：`RemoveContainer` 删除容器并释放资源

[CRI 接口契约](https://github.com/kubernetes/cri-api/blob/master/pkg/apis/runtime/v1/api.proto) 对停止、移除等操作规定了幂等行为，不能外推到全部方法。创建超时可能是响应丢失；先核对现有沙箱、容器 ID 和尝试次数，再判断是否需要重建。

### 5.3 版本协商 {/* #版本协商 */}

CRI 通过 `Version` RPC 支持版本协商，返回：

- `version`：CRI API 版本（如 "v1"）
- `runtime_name`：容器运行时名称（如 "containerd"）
- `runtime_version`：运行时实现版本
- `runtime_api_version`：运行时支持的 CRI API 版本

kubelet 可据此校验与运行时的兼容性。

### 5.4 有镜像、没进程：请求停在哪个 RPC

假设两台节点都预拉了相同镜像，指定 `runtimeClassName: sandboxed` 的 Pod 只在一台失败。镜像缓存回答的是“有没有这些内容”，不回答“能不能用这个运行时启动”。普通 Linux Pod 的一条典型路径如下：

1. kubelet 解析 RuntimeClass 的 handler，请求 [CRI 运行时](https://kubernetes.io/docs/concepts/containers/cri/)执行 `RunPodSandbox`。运行时准备隔离环境，常见实现此时调用 CNI。未知 handler 和网络准备失败都可能停在这里。
2. 有了可用沙箱，kubelet 为各容器检查镜像，准备环境变量、卷和资源参数，经 `CreateContainer` 引用对应沙箱。缺少非可选 Secret 键时，kubelet 可能在调用前就报配置错误。
3. 运行时根据配置启动进程，Linux 上结合命名空间、cgroup 和选定的底层运行时实施隔离。网络通常共享，PID 默认不共享。cgroup v2 限制使用量，不负责让两个进程互相不可见。

```bash
kubectl get runtimeclass sandboxed -o jsonpath='{.handler}{"\n"}'
kubectl describe pod -n demo worker-0
# 以下在对应节点上，以已配置正确 CRI 端点的 crictl 查看
crictl pods --name worker-0
crictl ps -a --pod SANDBOX_ID
```

若事件明确指出 handler 未配置而本机无就绪沙箱，先比对目标节点的 CRI 配置和 RuntimeClass 调度约束。若已有沙箱、容器能创建但反复退出，转向退出码与进程日志。需要查 cgroup 时，从同一容器实例对应的宿主 PID 读取 `/proc/PID/cgroup`，再核对该路径及父级的 `cpu.max`、`memory.events`，不能从镜像大小推断内存限制。

### 5.5 同一节点换了 RuntimeClass，预热结果还能共用吗

[RuntimeClass](https://kubernetes.io/docs/concepts/containers/runtime-class/)把用户选择的类映射到节点运行时处理器。某些环境为普通进程容器与隔离沙箱使用不同的文件系统准备方式。若启用了上游镜像文档中所述的 `RuntimeClassInImageCriApi` 且运行时支持，镜像请求还可以携带处理器信息。不能假设所有集群默认都按处理器隔离，也不能假设一个处理器的缓存必然被另一个复用。

例如预热 Pod 用默认处理器，业务 Pod 用 `sandboxed`。先比对实际 RuntimeClass、所在节点和处理器支持，再看失败是在 `RunPodSandbox`、镜像请求还是 `CreateContainer`。若日志明确提示找不到 handler，仓库扩容没有用；若沙箱已就绪且又发生拉取，再核对[镜像引用、策略、凭据与快照路径](../images/05-从镜像拉取到容器启动与节点缓存.md)。

### 5.6 一个 Pod UID，为什么会有两个沙箱 ID

CRI 的 PodSandbox 是一组容器共享的运行环境，不等于一定运行着虚拟机。普通进程容器可用基础设施容器维持共享命名空间，虚拟机方案则可能为这个 Pod 准备一台客户机。Pod 对象、沙箱实例和业务容器实例有各自的标识，生命周期可以不同。

```mermaid
flowchart TD
    P["Pod UID 不变，已经绑定节点"] --> S["RunPodSandbox：获得 S1"]
    S --> C["创建并启动业务容器 C1"]
    C -->|进程退出且策略要求重启| R["复用就绪的 S1，新建 C2"]
    C -->|原沙箱丢失| D["原网络与容器环境不再可用"]
    D --> N["重建沙箱并配置网络：获得 S2"]
    N --> F["在 S2 内重新创建容器"]
```

例如虚拟机沙箱重启导致原运行环境消失，控制面中的 Pod 不一定被删除重建。只按 Pod 名字合并事件会把 S1、S2 的错误混在一起；只盯着某个容器的重启次数，又看不出底下的网络环境是否重建。

以下命令按已授权的目标节点与正确 CRI 端点查询。第一步在管理终端核对节点与 UID，第二步在该节点把实际 UID 设为 `POD_UID` 后查询。只打印必要字段，不需要导出整份运行配置。

```bash
kubectl -n demo get pod worker-0 -o json |
  jq '{uid:.metadata.uid, node:.spec.nodeName, runtimeClass:.spec.runtimeClassName}'

# 在对应节点上，POD_UID 是刚核实的对象 UID
crictl pods -o json |
  jq -r --arg uid "${POD_UID:?provide the Pod UID}" '
    .items[] | select(.metadata.uid == $uid) |
    [.metadata.attempt, .id, .state, .createdAt] | @tsv'
```

```text
0    S1    SANDBOX_NOTREADY    1760000000000000000
1    S2    SANDBOX_READY       1760000030000000000
```

这是缩写示例。两条创建记录相隔 30 秒，这个差值不等于业务停机时间。对当前实例用 `crictl ps -a --pod "$SANDBOX_ID"` 查看容器，按实际 ID 关联 kubelet、运行时与 CNI 日志。旧记录可能已被垃圾回收；只有一行不能证明从没发生过重建。

同一 UID 下沙箱变化，优先查节点、虚拟机、网络及运行时为何重建环境。若 UID 已变化，即使 StatefulSet 复用了 worker-0 这个名字，也要按新 Pod 重新查调度、卷和设备分配。详见[从 Pod 条件定位准备阶段](../../kubernetes/operations/cluster/08-Kubernetes常见故障分层定位与只读取证.md)。

## 6. 预期应用场景 {/* #预期应用场景 */}

CRI 专为以下两类场景设计：

### 6.1 kubelet 集成 {/* #1-kubelet-集成 */}

CRI 的主要消费者是 kubelet，使用该 API 实现：

- 管理 Pod 沙箱和容器生命周期
- 收集资源使用统计
- 在运行容器内执行命令
- 按约定的日志路径读取容器输出（常见的 kubelet 日志读取路径不等于 CRI 的 Exec 流）
- 端口转发调试

kubelet 期望特定的调用模式，并可能根据操作顺序优化。

### 6.2 节点级故障排查 {/* #2-节点级故障排查 */}

`crictl` 命令行工具通过 CRI 实现节点级调试与排查：

- 检查运行中的容器和 Pod 沙箱
- 执行调试命令
- 手动拉取镜像
- 查看容器日志
- 检查运行时状态

CRI **不适用于**：

- Kubernetes 之外的通用容器管理
- 直接应用级集成
- 构建替代编排系统

## 7. 主流 CRI 实现 {/* #主流-cri-实现 */}

本路线当前新建基线采用 Kubernetes 1.37.3 与 containerd 2.4.2，完整安装见
[kubeadm 高可用部署](../../kubernetes/operations/cluster/06-kubeadm高可用集群部署实战.md)。
CRI v1 是接口版本，不是 containerd 产品版本；现代 kubelet 需要 CRI v1，不能用旧 v1alpha2 兼容说法解释新节点注册。

| 运行时         | 维护者         | 特点                         | 使用场景                |
| -------------- | -------------- | ---------------------------- | ----------------------- |
| containerd     | CNCF           | 轻量级、高性能、生产就绪      | 云原生环境、生产部署     |
| CRI-O          | Red Hat/CNCF   | 专为 Kubernetes 设计、OCI 兼容 | OpenShift、企业环境      |

### 7.1 安全增强型运行时 {/* #安全增强型运行时 */}

虽然以下运行时不直接实现 CRI 接口，但通过适配器可以与 Kubernetes 集成：

- **[Kata Containers](https://katacontainers.io/)**：基于轻量级虚拟机的容器运行时，提供硬件级隔离
- **[gVisor](https://gvisor.dev/)**：用户空间内核的容器沙箱，提供系统调用级别的隔离

### 7.2 集成方式 {/* #集成方式 */}

以下示例展示了如何通过 RuntimeClass 集成 Kata Containers 等安全增强型运行时：

```yaml
# 通过 RuntimeClass 使用不同的容器运行时
apiVersion: node.k8s.io/v1
kind: RuntimeClass
metadata:
  name: kata-containers
handler: kata
---
apiVersion: v1
kind: Pod
metadata:
  name: secure-pod
spec:
  runtimeClassName: kata-containers
  containers:
  - name: app
    image: nginx
```

### 7.3 containerd 2.x 的配置位置

containerd 2.x 的 `version = 3` 配置中，CRI Runtime 与 Image 插件分开命名。下面是 runc 的局部 TOML，
不是可覆盖生产完整文件的模板：

```toml
version = 3
[plugins.'io.containerd.cri.v1.runtime'.containerd.runtimes.runc.options]
  SystemdCgroup = true
```

旧 1.x 文档使用 `io.containerd.grpc.v1.cri`。配置迁移不能只替换版本字段；应保留原镜像仓库、Runtime Handler、CDI、Snapshotter 与设备配置，
根据目标运行时生成有效配置后比较。不要把 `containerd config default` 直接重定向覆盖已有生产文件。

支持 `RuntimeConfig` RPC 的运行时可以向 kubelet 提供 cgroup driver 信息；它与内核 cgroup v1/v2 层级、CRI v1 协议是不同维度。
`SystemdCgroup=true` 不会把宿主机自动切到 cgroup v2。[运行时与 cgroup 配置](https://kubernetes.io/docs/setup/production-environment/container-runtimes/)。

### 7.4 cgroup v2、systemd 和 CRI v1 到底是什么关系

假设两台机器都运行 containerd，`crictl version` 都显示 `RuntimeApiVersion: v1`，为什么还要查控制组？因为这行只说明双方能用哪个版本的 CRI 对话。**如何建目录、把哪个进程放进去、由谁限制它**，还需要另外两层信息。

| 问题 | 看哪一层 | 示例与含义 |
|---|---|---|
| 内核在哪里给进程记账 | cgroup 文件系统 | v2 把 CPU、内存、PID 等控制器组织在同一棵树里，子组同时受祖先约束 |
| 用户态谁来管理这棵树 | cgroup driver | `cgroupfs` 直接管理目录；`systemd` 借 systemd 的单元与委托机制管理层级 |
| kubelet 如何知道运行时的选择 | CRI 的 `RuntimeConfig` RPC | 运行时可返回 Linux 的驱动配置；调用成功与否不同于镜像服务能否拉取镜像 |

可以把统一层级看成一组嵌套的预算。以 systemd 节点上常见的 Burstable Pod 为例，实际名称会因运行时和转义规则变化：

```text
kubepods.slice
└─ kubepods-burstable.slice
   └─ …pod<UID>.slice             Pod 及其后代共同受这一层约束
      ├─ cri-containerd-<A>.scope 业务容器的进程
      └─ cri-containerd-<B>.scope 代理容器的进程
```

kubelet 为 Pod 准备父级，并把父级信息及容器要求交给运行时；运行时栈再建立相应的子级、放入进程、落实限制。假设父级最多允许 512 个任务，两个子组各自都写着 `max`，两个容器也不能各自无限制创建线程。反过来，父级统计已包含后代，监控若把 Pod 和容器两层用量相加就会重复计算。

为什么 systemd 主机建议双方都用 `systemd`？如果系统服务管理器和运行时分别管理同一区域的层级，双方可能对进程归属、资源占用和目录生命周期有不同认识。内存紧张或组件重启时尤其难保持一致。统一驱动的代价是节点镜像、运行时和采集工具要一起验证，不能把在线切换当作普通的配置热更新。

### 7.5 配置写的是 cgroupfs，为什么进程却在 scope 里

按[容器运行时说明](https://kubernetes.io/docs/setup/production-environment/container-runtimes/)与 [v1.38.0 的 getCgroupDriverFromCRI](https://github.com/kubernetes/kubernetes/blob/v1.38.0/cmd/kubelet/app/server.go#L1386)看 kubelet 启动时的分支。`KubeletCgroupDriverFromCRI` 从 v1.34 起稳定；较旧版本、不同发行版要核对实际启用的能力。

| 运行时响应 | 这一版 kubelet 接下来做什么 | 哪个结论是错的 |
|---|---|---|
| `RuntimeConfig` 返回有效的 Linux 驱动 | 采用运行时给出的驱动，即使本地 `cgroupDriver` 写着另一个值 | 文件里写了什么就一定用什么 |
| 明确返回 `Unimplemented` | 保留本地驱动设置并记录兼容回退，可关注 `kubelet_cri_losing_support` | 只要实现了 CRI v1 就必然实现这个 RPC |
| 套接字不可达、请求持续超时 | 这一实现最多尝试三次；仍出错就向上返回错误 | 任何失败都会自动回退并正常启动 |

兼容回退不是长期承诺。旧运行时可能靠回退启动，但若本地设置与运行时不一致，创建或恢复沙箱仍可能失败。反过来，日志里没有回退字样也不能代替实际路径验证。

### 7.6 从主机读数确认进程归属

下面是授权节点上的只读检查，假设使用 systemd、containerd，`crictl` 已连接到 kubelet 使用的同一个端点。将 27182 换成已核实的业务容器主进程在宿主机上的 PID，不能直接使用容器内的 PID 1。

```bash
stat -fc %T /sys/fs/cgroup
cat /sys/fs/cgroup/cgroup.controllers
crictl version
journalctl -u kubelet -b --no-pager | grep -Ei 'RuntimeConfig|cgroup.?driver|falling back'
pid=27182
cat "/proc/$pid/cgroup"
```

可能看到下面几项，日志行在不同版本和日志级别下会不同：

```text
cgroup2fs
cpuset cpu io memory pids
RuntimeApiVersion: v1
0::/kubepods.slice/kubepods-burstable.slice/…pod….slice/cri-containerd-….scope
```

第一行确认主挂载的文件系统类型，第二行是根组可用的控制器。子组能否用某个控制器，还要逐级看父组的 `cgroup.subtree_control` 和目标文件是否存在。最后一行把这个 PID 与具体 Pod、容器关联起来，再用容器 ID 和进程启动时间排除旧实例。若主机已切到 v2，旧探针却还读取 `memory.usage_in_bytes`，图表断线可能是采集器读错接口；v2 对应的当前内存读数看 `memory.current`，不能把缺失值补成零。

**自检：** 新节点的 kubelet 与 containerd 都写了 systemd，为什么仍看不到预期路径？

**答案：** 先确定登录的是目标节点且处在宿主机 cgroup 命名空间；再看挂载、kubelet 实际连接的端点与启动日志、选中的运行时处理器和当前容器 PID。若发现是存量节点更换驱动，先用同基线新节点验证，再按工作负载约束迁移，避免旧沙箱和新层级混用。接着可沿这条路径看[同一节点上的 Swap 和 PID 限制](../../kubernetes/operations/cluster/12-Swap与PID资源边界.md)。

[统一层级与迁移要求](https://kubernetes.io/docs/concepts/architecture/cgroups/) · [驱动发现的版本边界](https://kubernetes.io/docs/reference/command-line-tools-reference/feature-gates/#KubeletCgroupDriverFromCRI)

## 8. 最佳实践 {/* #最佳实践 */}

### 8.1 选择容器运行时的考虑因素 {/* #选择容器运行时的考虑因素 */}

- **性能要求**：containerd 通常提供更好的性能
- **安全需求**：高安全要求场景考虑 Kata Containers 或 gVisor
- **生态兼容性**：CRI-O 与 OpenShift 生态集成更好
- **维护成本**：考虑团队的技术栈和维护能力

### 8.2 监控和故障排查 {/* #监控和故障排查 */}

在日常运维和故障排查中，建议结合 `crictl` 工具对容器运行时进行监控和诊断。常见操作包括：

- **查看运行时信息**：快速了解当前 CRI 运行时的详细状态
- **列出容器**：获取所有正在运行的容器列表
- **查看容器日志**：排查应用异常或启动失败原因
- **容器内执行命令**：进入容器内部进行实时调试

以下为常用 `crictl` 命令示例：

```bash
# 查看 CRI 运行时状态
crictl info

# 列出容器
crictl ps

# 查看容器日志
crictl logs <container-id>

# 执行容器命令
crictl exec -it <container-id> /bin/bash
```

## 9. 总结 {/* #总结 */}

| 方面       | 详情                                                         |
| ---------- | ------------------------------------------------------------ |
| 目的       | kubelet 插件接口，支持多种容器运行时                         |
| 技术       | Protocol Buffers v3 + gRPC                                   |
| 服务       | RuntimeService（40+ 方法）、ImageService（5 方法）           |
| 消费者     | kubelet、crictl                                              |
| 实现者     | containerd、CRI-O 及其他容器运行时                           |
| 设计理念   | 以 Kubernetes 为中心，非通用接口                             |
| 定义位置   | [api.proto](https://github.com/kubernetes/cri-api/blob/65157e11/pkg/apis/runtime/v1/api.proto) |

CRI 让 Kubernetes 生态支持多样化容器运行时实现，同时为 kubelet 保持稳定接口。这一架构决策使容器运行时技术能独立于 Kubernetes 编排逻辑持续演进。

## 10. 参考资料 {/* #参考文献 */}

- [Container Runtime Interface (CRI) - kubernetes.io](https://kubernetes.io/docs/concepts/architecture/cri/)
- [containerd 官方文档 - containerd.io](https://containerd.io/)
- [CRI-O 官方文档 - cri-o.io](https://cri-o.io/)
- [gVisor 官方文档 - gvisor.dev](https://gvisor.dev/docs/)
