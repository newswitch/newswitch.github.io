---
title: "容器网络接口（CNI）"
sidebar_label: "03. 容器网络接口（CNI）"
sidebar_position: 3
description: "深入了解容器网络接口（CNI）的设计原理、接口定义、插件实现和使用方式，掌握 Kubernetes 网络管理的核心机制。"
tags: [Kubernetes, 开放接口, 学习路线]
---

# 容器网络接口（CNI）

> CNI（容器网络接口）为容器网络提供了标准化的接口和插件机制，极大地简化了容器编排平台的网络管理与扩展，是云原生网络生态的基础。

## 1. 概述 {/* #概述 */}

[容器网络接口（Container Network Interface，CNI）](https://github.com/containernetworking/cni) 是 CNCF 旗下的重要项目，提供了一套标准化的容器网络配置规范和库。CNI 专注于容器创建时的网络资源分配和容器删除时的网络资源释放，为容器编排平台提供了统一的网络管理接口。

本节将系统介绍 CNI 的核心组成、架构设计、关键概念、实现细节及其在生态系统中的应用。

## 2. 什么是 CNI？ {/* #什么是-cni */}

CNI 由三大核心组成部分构成：

- **规范**：定义容器运行时与网络插件之间的协议，包括网络配置格式、插件执行协议和结果类型。
- **库**：为应用集成 CNI 功能提供实现，主要 Go 语言库为 `libcni`。
- **插件**：实现 CNI 规范的程序，用于配置容器网络。

CNI 设计只关注网络设置、连接和资源清理，便于实现和与各种容器运行时集成。

## 3. 核心架构 {/* #核心架构 */}

CNI 架构设计简洁，容器运行时可直接实现 CNI 规范或通过 `libcni` 库调用插件，完成容器网络配置。

```mermaid
flowchart LR
    K["kubelet"] -->|"CRI：建立沙箱"| R["容器运行时"]
    R -->|"执行 CNI 插件"| P["主网络插件"]
    P -->|"按配置委派"| I["IPAM 插件"]
    I -->|"地址与路由"| P
    P -->|"返回网络结果"| R
```

上图是使用独立 IPAM 插件的一种实现。CRI 描述 kubelet 如何请求运行时建立沙箱，CNI 描述运行时如何配置网络。规范是双方遵守的约定，不是需要通过网络访问的服务。

### 3.1 关键组件及关系 {/* #关键组件及关系 */}

把同一条路径放大到 Go 代码层。实线表示运行时调用，虚线表示实现选择或规范约束：

```mermaid
flowchart TD
    Runtime["容器运行时"] -->|"可调用"| Lib["libcni 库"]
    Lib -->|"执行插件二进制"| Plugin["网络插件"]
    Runtime -->|"也可自行执行"| Plugin
    Plugin -.->|"可复用"| Skel["插件骨架 pkg/skel"]
    Lib -.->|"遵循"| Spec["CNI 规范 SPEC.md"]
    Plugin -.->|"遵循"| Spec
```

`libcni` 嵌在调用方进程里，插件可以是独立可执行文件。遇到“找不到插件”先查运行时的搜索路径和节点上的文件；若已有插件返回的 IPAM 错误，调用至少已经进入后面的执行步骤。

## 4. 关键概念 {/* #关键概念 */}

CNI 的核心概念包括网络配置、操作类型、插件执行流程和插件类型。

### 4.1 网络配置 {/* #网络配置 */}

CNI 使用 JSON 格式的网络配置，定义网络参数和插件设置。以下为示例配置：

```json
{
  "cniVersion": "1.1.0",
  "name": "example-network",
  "plugins": [
    {
      "type": "bridge",
      "bridge": "cni0",
      "ipam": {
        "type": "host-local",
        "subnet": "10.22.0.0/16"
      }
    }
  ]
}
```

网络配置由 CNI 运行时处理，并传递给各插件。

### 4.2 CNI 操作类型 {/* #cni-操作类型 */}

读插件日志时，先区分操作对象。插件、运行时和配置声明的规范版本共同决定可以使用哪些操作，不能假设每套环境都在定期执行 GC。

| 操作 | 目的 | 排查时要对应的对象 |
|---|---|---|
| ADD | 建立连接并返回结果 | 沙箱标识、目标网络命名空间与接口名 |
| DEL | 撤销连接并释放资源 | 原连接的标识和接口名，命名空间可能已经消失 |
| CHECK | 检查既有连接 | 已经成功添加的连接以及原网络配置 |
| GC | 清理不再有效的连接资源 | 网络范围内仍然有效的连接清单 |
| VERSION | 查询支持的规范版本 | 插件二进制与配置版本 |
| STATUS | 查询插件能否接受新的连接请求 | 插件及依赖的当前状态，不代表每个已有 Pod 可达 |

容器运行时通过环境变量和标准输入/输出调用插件操作。

### 4.3 插件执行流程 {/* #插件执行流程 */}

下图展示了 CNI 操作的典型流程，包括 IP 地址管理插件的委托调用：

```mermaid
sequenceDiagram
    participant Runtime as 容器运行时
    participant CNI as libcni
    participant Plugin as 网络插件
    participant IPAM as IPAM 插件

    Runtime->>CNI: AddNetworkList(config)
    CNI->>Plugin: 执行 ADD（exec）
    Plugin->>IPAM: 委托 IPAM 操作
    IPAM-->>Plugin: 返回 IP 信息
    Plugin-->>CNI: 返回结果
    CNI-->>Runtime: 返回结果

    Note over Runtime,Plugin: 沙箱网络清理时

    Runtime->>CNI: DelNetworkList(config)
    CNI->>Plugin: 执行 DEL（exec）
    Plugin->>IPAM: 委托清理
    IPAM-->>Plugin: 确认
    Plugin-->>CNI: 确认
    CNI-->>Runtime: 确认
```

### 4.4 插件类型 {/* #插件类型 */}

CNI 插件主要分为以下几类：

- **接口插件**：在容器内创建和配置网络接口（如 bridge、macvlan）。
- **链式插件**：对已有接口进行修改或扩展功能（如 portmap、bandwidth）。
- **IPAM 插件**：负责 IP 地址分配和管理，通常由接口插件委托调用。
- **Meta 插件**：顺序调用多个插件（如 flannel、multus）。

## 5. 实现细节 {/* #实现细节 */}

CNI 的实现细节主要体现在 `libcni` 库和插件返回的结构化结果类型。

### 5.1 libcni 库 {/* #libcni-库 */}

`libcni` 提供 Go API，供容器运行时与 CNI 插件交互，主要负责：

- 加载和解析网络配置
- 按需设置环境变量并执行插件
- 处理和缓存插件结果

核心接口如下：

```go
type CNI interface {
    AddNetworkList(net *NetworkConfigList, rt *RuntimeConf) (types.Result, error)
    DelNetworkList(net *NetworkConfigList, rt *RuntimeConf) error
    CheckNetworkList(net *NetworkConfigList, rt *RuntimeConf) error
    // 其他方法...
}
```

### 5.2 结果类型 {/* #结果类型 */}

CNI 操作返回结构化结果，定义于 `pkg/types`，主要类型包括：

- `Result`：插件执行结果接口
- `DNS`：DNS 配置信息
- `Route`：路由信息
- `Error`：标准化错误报告

下图为主要类型关系：

```mermaid
classDiagram
    class Result {
        <<interface>>
        +Version() string
        +GetAsVersion(version string) Result
        +Print() error
        +PrintTo(writer) error
    }

    class Current_Result {
        +CNIVersion string
        +Interfaces []*Interface
        +IPs []*IPConfig
        +Routes []*Route
        +DNS DNS
    }

    class PluginConf {
        +CNIVersion string
        +Name string
        +Type string
        +IPAM IPAM
        +DNS DNS
        +PrevResult Result
    }

    class NetConfList {
        +CNIVersion string
        +Name string
        +Plugins []*PluginConf
    }

    Result <|.. Current_Result : implements
    NetConfList --> PluginConf : contains
```

## 6. 生态系统与应用 {/* #生态系统与应用 */}

CNI 已被众多容器运行时和编排平台采用，包括：

- Kubernetes
- OpenShift
- Cloud Foundry
- Apache Mesos
- Amazon ECS
- Singularity

主流网络方案均实现了 CNI 插件，如：

- Calico
- Cilium
- Weave
- OVN-Kubernetes
- AWS VPC CNI
- Azure CNI

广泛的生态应用证明了 CNI 在容器网络标准化方面的成功。

## 7. 设计原则与规范 {/* #设计原则与规范 */}

CNI 的设计遵循以下核心原则：

### 7.1 生命周期管理 {/* #生命周期管理 */}

- **网络命名空间**：容器运行时必须在调用插件前为容器创建独立的网络命名空间。
- **网络确定**：运行时需确定容器所属网络及相应的插件执行顺序。
- **配置格式**：采用 JSON 格式存储网络配置，包含必需字段如 `name`、`type` 等。

### 7.2 执行顺序 {/* #执行顺序 */}

- **添加操作**：按配置顺序依次执行插件。
- **删除操作**：按添加操作的相反顺序执行插件。
- **幂等性**：`DEL` 必须能处理对同一连接的重复调用。

### 7.3 并发控制 {/* #并发控制 */}

- **容器隔离**：同一容器不允许并行操作。
- **容器间并行**：不同容器可以并行处理。
- **唯一标识**：每个容器通过 ContainerID 唯一标识。

## 8. CNI 插件实现 {/* #cni-插件实现 */}

CNI 插件的实现需满足如下要求：

- 必须为可执行文件，支持容器管理系统调用。
- 负责将网络接口插入容器网络命名空间。
- 在主机上执行必要的网络配置。
- 通过 IPAM 插件分配 IP 地址和配置路由。

## 9. IP 地址管理（IPAM） {/* #ip-地址管理ipam */}

为了解耦 IP 管理策略与 CNI 插件类型，CNI 引入了 IPAM（IP Address Management）插件：

- **职责分离**：CNI 插件专注网络接口管理，IPAM 插件专注 IP 分配。
- **灵活配置**：支持多种 IP 管理方案（DHCP、静态分配等）。
- **标准接口**：IPAM 插件遵循与 CNI 插件相同的调用约定。

IPAM 插件通过以下方式工作：

- 接收与 CNI 插件相同的环境变量。
- 通过 stdin 接收网络配置。
- 返回 IP/子网、网关和路由信息。
- 可执行文件位于 `CNI_PATH` 指定的路径中。

### 9.1 Pod 已经删了，谁负责把 IP 还回去

看一个普通的非 hostNetwork Pod。API 对象标记删除后，节点端终止 Pod，运行时清理沙箱时调用 CNI。添加时主插件可能委派 IPAM 申请地址；删除时要反向撤销插件链上的修改，并让管理地址的一方归还分配。**API Server 不直接操作节点的分配文件或云网卡。**

假设网络 N 上，旧沙箱 `s1` 的 `eth0` 使用地址 X。第一次清理已经释放 X，但返回结果丢失。新沙箱 `s2` 随后使用 X。这时旧的 `DEL(s1, eth0)` 被重试：

- 按 IP 字符串直接释放会误伤 `s2`。应核对网络、原沙箱标识、接口名及分配记录的归属。
- 接口已经不存在时，重复删除不能因此失败；仍要尽可能清理其余状态。例如原网络命名空间已销毁，主机上的 IPAM 记录却可能还在。
- 若地址服务本身无法访问，则要区分“资源已经清掉”和“清理结果未知”。后者需要查重试和后续对账，不能冒险把原地址再分给别人。

```bash
kubectl get pod infer-new -n demo -o wide
sudo crictl pods --name infer-new
sudo journalctl -u kubelet -u containerd --since '-20 min' --no-pager
```

后两条在对应节点执行，运行时名称按实际环境替换。用旧 Pod UID 找到原沙箱 ID，再关联插件日志的 ADD、DEL 与分配记录。当前同名 Pod 可能已是新实例；已删除的沙箱也未必能再列出。不要用手工删除 IPAM 文件来验证猜测。

依据：[Kubernetes 网络插件与运行时](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/network-plugins/)、[CNI 操作约定](https://www.cni.dev/docs/spec/)。地址归还给节点和归还给上游子网是不同阶段，继续看[IPAM 容量](../cni/05-Pod地址分配与IPAM容量.md)。

## 10. 常用插件生态 {/* #常用插件生态 */}

以下表格列举了常用 CNI 主插件、IPAM 插件和 Meta 插件，并简要说明其功能。

| 插件名称      | 功能描述                       |
|--------------|-------------------------------|
| **bridge**   | 创建 Linux 网桥，连接主机和容器 |
| **ipvlan**   | 创建 IPvlan 接口，支持 L2/L3 模式 |
| **macvlan**  | 创建 MACvlan 接口，分配独立 MAC 地址 |
| **ptp**      | 创建点对点 veth 对连接           |
| **host-device** | 将主机设备移入容器网络命名空间 |
| **vlan**     | 创建 VLAN 子接口                |

| 插件名称      | 功能描述                       |
|--------------|-------------------------------|
| **host-local** | 本地静态 IP 地址池管理         |
| **dhcp**     | 通过 DHCP 协议动态分配 IP       |
| **static**   | 静态 IP 地址分配               |

| 插件名称      | 功能描述                       |
|--------------|-------------------------------|
| **portmap**  | 基于 iptables 的端口映射        |
| **bandwidth**| 网络带宽限制                   |
| **firewall** | 基于 iptables 的防火墙规则      |
| **tuning**   | 网络接口参数调优               |

## 11. 配置示例 {/* #配置示例 */}

下面分别给出基本网桥配置和链式插件配置的 JSON 示例，并附简要说明。

### 11.1 基本网桥配置 {/* #基本网桥配置 */}

该配置用 bridge 插件连接网桥，并委派 `host-local` 分配地址。它只在本机记录分配状态；把相同地址段复制给多台机器，不会自动避免跨节点重复分配。

```json
{
  "cniVersion": "1.0.0",
  "name": "mynet",
  "type": "bridge",
  "bridge": "mynet0",
  "isDefaultGateway": true,
  "forceAddress": false,
  "ipMasq": true,
  "hairpinMode": true,
  "ipam": {
    "type": "host-local",
    "subnet": "10.10.0.0/16"
  }
}
```

### 11.2 链式插件配置 {/* #链式插件配置 */}

此处用 `plugins` 串联主插件与 `portmap`。ADD 先建立接口和地址，再按运行时传来的端口映射配置规则；DEL 反序撤销。声明 `portMappings` 能力不等于已经申请了任何宿主机端口。

```json
{
  "cniVersion": "1.0.0",
  "name": "mynet",
  "plugins": [
    {
      "type": "bridge",
      "bridge": "mynet0",
      "ipam": {
        "type": "host-local",
        "subnet": "10.10.0.0/16"
      }
    },
    {
      "type": "portmap",
      "capabilities": {"portMappings": true}
    }
  ]
}
```

## 12. 最佳实践 {/* #最佳实践 */}

CNI 插件的选择和故障排查是实际运维中的重点，建议如下：

### 12.1 插件选择 {/* #插件选择 */}

- **生产环境**：推荐使用成熟的网络方案如 Calico、Flannel、Cilium。
- **开发测试**：可使用简单的 bridge + host-local 组合。
- **高性能需求**：考虑使用 SR-IOV 或 DPDK 相关插件。

### 12.2 故障排查 {/* #故障排查 */}

- **日志检查**：查看 kubelet 和 CNI 插件日志。
- **网络验证**：使用 `cni` 命令行工具测试配置。
- **网络连通性**：检查路由表和 iptables 规则。

## 13. 总结 {/* #总结 */}

CNI 作为容器网络的事实标准，极大地推动了云原生网络生态的发展。其模块化、标准化的设计理念，使得容器网络方案具备高度的可扩展性和可插拔性。理解 CNI 的架构和实现，有助于深入掌握 Kubernetes 等平台的网络原理，并为实际生产环境中的网络方案选型和故障排查提供坚实基础。

## 14. 参考资料 {/* #参考文献 */}

1. [CNI 官方规范 - github.com](https://github.com/containernetworking/cni/blob/main/SPEC.md)
2. [CNI 插件仓库 - github.com](https://github.com/containernetworking/plugins)
3. [CNI 扩展约定 - github.com](https://github.com/containernetworking/cni/blob/main/CONVENTIONS.md)
4. [CNCF CNI 项目主页 - cni.dev](https://www.cni.dev/)
