---
title: "Kubernetes AI 多网络架构"
sidebar_label: "01. Kubernetes AI 多网络架构"
sidebar_position: 1
description: "理解默认 Pod 网络、Multus 辅助网络、NetworkAttachmentDefinition、IPAM 和 RDMA 资源的职责边界。"
tags: [Kubernetes, Multus, CNI, NetworkAttachmentDefinition, RDMA]
---

# Kubernetes AI 多网络架构

普通 Pod 通常只有默认网络接口 `eth0`。AI 训练可能还需要 Compute Rail、Storage 和
Management 网络。Multus 作为 Meta CNI 调用其他 CNI，为 Pod 附加额外接口。

## 1. 数据面

```mermaid
flowchart LR
    P["Training Pod"] --> E0["eth0<br/>Default CNI"]
    P --> N1["net1<br/>Compute Rail-A"]
    P --> N2["net2<br/>Compute Rail-B"]
    P --> NS["net3<br/>Storage"]
    E0 --> K["Kubernetes Service/API/DNS"]
    N1 --> F1["RDMA Fabric A"]
    N2 --> F2["RDMA Fabric B"]
    NS --> S["Storage Network"]
```

默认网络通常承载：

- Kubernetes Service；
- DNS；
- 控制面、日志和普通应用通信。

辅助网络通常承载：

- RoCE/InfiniBand；
- SR-IOV VF；
- Macvlan/Host Device；
- Storage 等专用平面。

## 2. Multus 的职责

Multus 不直接实现所有数据面，它根据 Pod Annotation/声明：

1. 先调用默认 CNI；
2. 读取 NetworkAttachmentDefinition（NAD）；
3. 调用对应辅助 CNI；
4. 把额外接口加入 Pod Network Namespace；
5. 记录网络状态。

因此故障可能位于 Multus、NAD、具体 CNI、IPAM、Device Plugin 或底层 NIC。

## 3. NetworkAttachmentDefinition

概念示例：

```yaml
apiVersion: k8s.cni.cncf.io/v1
kind: NetworkAttachmentDefinition
metadata:
  name: compute-rail-a
  namespace: ai
spec:
  config: |
    {
      "cniVersion": "0.3.1",
      "type": "macvlan",
      "master": "ens5f0np0",
      "mode": "bridge",
      "ipam": {
        "type": "whereabouts",
        "range": "10.100.0.0/24"
      }
    }
```

版本、CNI 类型和参数以当前组件文档为准。不要直接在生产复制示例地址和接口名。

Pod 请求：

```yaml
metadata:
  annotations:
    k8s.v1.cni.cncf.io/networks: ai/compute-rail-a
```

若同时需要多个 Rail，应为每个接口定义明确名称、资源和路由。

## 4. 接口与 RDMA 资源是两件事

Pod 有 `net1` 不等于拥有 RDMA Device；请求 RDMA Extended Resource 也不等于接口已配置。

在传统 Device Plugin 与 Multus 组合中，要把两份申请对起来。它们是依赖关系，不是一条“先建网卡，再分设备”的统一调用栈：

```mermaid
flowchart TD
    A["设备插件上报资源池"] --> B["调度器检查 Pod 请求与节点余量"]
    B --> C["节点侧分配设备 ID"]
    D["Pod 网络注解"] --> E["Multus 读取 NAD"]
    E --> F["辅助 CNI 配置接口与地址"]
    C -->|"使用 VF 时提供设备标识"| F
    C --> G["容器运行时交付设备与权限"]
    F --> H["训练容器内检查 netdev、verbs 与地址"]
    G --> H
    H --> I["核对跨机 Channel 与端口流量"]
```

左边解决**这个容器能用哪个设备**，右边解决**这个 Pod 在哪个网络上有什么地址**。一个 Pod 的训练容器和日志边车通常看得见同一张网卡，但边车未必能打开训练容器分到的设备文件。在边车里运行 `ibv_devinfo` 失败，不能代替训练容器的结果。

先选择与现场相符的模型：

| 方式 | 分的是什么 | 不能由它推出什么 |
| --- | --- | --- |
| [共享 HCA](./02-共享RDMA与主机网络.md) | 主机通道适配器（HCA）的使用名额，可能配合主机网络或独立子接口 | 独占带宽、专属物理端口或一定出现 `net1` |
| [SR-IOV 虚拟功能](./03-SR-IOV-RDMA独占数据路径.md) | 一块网卡分出的 PCI 功能（VF） | 独占整张物理网卡，或 VF 一定支持 RDMA |
| [云端设备交付](../../../cloud-native/public-cloud/alibaba-cloud/ack/02-从ACK手册到自建集群.md) | 对应节点池和组件公布的设备或逻辑单位 | 一定由 Multus 创建接口，或换个集群仍能沿用同一个资源名 |

第 3 节只创建 Macvlan 接口。要用于 RoCE，还要确认它所依赖的物理口与共享插件选择的口相符，且驱动能为这个接口提供可用地址。普通以太网接口不会因为增加一条资源声明就具有 RDMA 能力。详见 [Kubernetes 设备插件接口](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/) 和 [Multus 网络选择约定](https://github.com/k8snetworkplumbingwg/multus-cni/blob/master/docs/how-to-use.md)。

### 4.1 从灵骏节点迁到自建 GPU 集群，什么必须重查

看[灵骏节点使用 RDMA 的示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/ack-managed-cluster-pro-version-lingjun-node-uses-rdma)时，把节点网络前提、设备插件和资源名分开记录。示例中的 `rdma/hca` 是该环境发布的资源名，不能假定另一套插件也这样命名；特定节点池的 IP 协议要求也不是所有 RDMA 网络的要求。

```bash
kubectl get node gpu-a -o jsonpath='{.status.allocatable}'
kubectl describe pod -n train worker-0
```

在已有授权的工作进程环境中，再对照以下读数。镜像可能未带这些工具；缺少命令不是硬件不存在。

```bash
ip -br address
rdma link show
nvidia-smi topo -m
```

假设 A、B 两台机器各运行八个进程。A 的通信日志显示使用 RDMA，B 只有 Socket 传输。按顺序验证：

1. B 节点的确上报了作业申请的资源，Pod 事件没有分配或准入失败。可分配数量不等于物理端口数量，插件可能允许共享。
2. B 的进程能看到正确设备及对应活动端口。结合拓扑矩阵核对每个本地 rank 绑定的 GPU、NIC 和 NUMA 域。最靠近 GPU 的端口未必与对端在同一个可达网络。
3. 将数据端口与通信库实际选择的传输、对端路径及端口计数增量对齐。初始化阶段出现 Socket 可能只是引导连接；用实际集合通信阶段的数据量确认，不能靠一行日志判定回退。

即便网络正确，某一台机器的数据输入变慢也会让其他 rank 在集合通信处等待。下一步对照[数据缓存与慢分片](../../../storage/training-data-plane/05-JuiceFS-Alluxio-Fluid与分布式数据缓存.md)。

### 4.2 按同一个 Pod 核对申请、回执和实际接口

训练任务 `train/worker-0` 在两个节点间通信。下面以使用 Multus 的集群为例，命令在有查询权限的终端执行。先确认命名空间和 UID，防止把重建后的同名 Pod 与旧日志拼在一起。

```bash
kubectl -n train get pod worker-0 -o jsonpath='{.metadata.uid}{" "}{.spec.nodeName}{"\n"}{range .spec.containers[*]}{.name}{" "}{.resources.limits}{"\n"}{end}'
kubectl -n train get pod worker-0 -o jsonpath='{.metadata.annotations.k8s\.v1\.cni\.cncf\.io/networks}{"\n"}'
kubectl -n train get pod worker-0 -o jsonpath='{.metadata.annotations.k8s\.v1\.cni\.cncf\.io/network-status}{"\n"}'
kubectl -n train get network-attachment-definitions.k8s.cni.cncf.io roce-a -o yaml
```

节选并整理成如下形式（教学示例，省略默认网络）：

```text
UID=a1…   node=gpu-a
trainer   {"example.com/roce_rail_a":"1","nvidia.com/gpu":"1"}
logger    {}
networks        train/roce-a
network-status  [{"name":"train/roce-a","interface":"net1","ips":["192.0.2.11"]}]
```

- `networks` 表达想要的网络，`network-status` 是插件写回的结果。它们是[注解](https://kubernetes.io/docs/concepts/overview/working-with-objects/annotations/)而非 Kubernetes 内置的设备健康条件。只有请求、没有回执时，先看沙箱事件、NAD 是否位于正确的命名空间、插件是否配置为写回；不用 Multus 的环境可能根本没有这两个键。
- [JSONPath](https://kubernetes.io/docs/reference/kubectl/jsonpath/) 里的 `\.` 表示键名里的点。取到的是注解字符串，内容即便长得像 JSON 数组也不是对象字段；需要程序读取时要再解析一次。空输出先核对完整注解键，不能直接推断没有网卡。
- `example.com/roce_rail_a` 是示例池名。若使用 VF，接着核对 [NAD 与 VF 资源池](./03-SR-IOV-RDMA独占数据路径.md)，再查实际绑定的设备。`network-status` 只说明插件报告过什么，不反映链路是否刚刚掉线。

### 4.3 双栈的第二个地址就是第二张网卡吗

```bash
kubectl -n train get pod worker-0 -o jsonpath='{range .status.podIPs[*]}{.ip}{"\n"}{end}'
kubectl -n train exec worker-0 -c trainer -- ip -br address
```

```text
# Pod API
10.244.3.17
2001:db8:1::17
# trainer 所在的网络命名空间（节选）
eth0   UP   10.244.3.17/24 2001:db8:1::17/64
net1   UP   192.0.2.11/24
```

两个 Pod IP 都在 `eth0`。上面是[双栈 Pod 的校验](https://kubernetes.io/docs/tasks/network/validate-dual-stack/)，不是接口枚举。反过来，单栈 Pod 也可以通过附加网络拿到多张网卡。把 `podIPs[1]` 当成训练地址，双栈时可能选到管理网 IPv6，单栈时则可能根本没有第二项。

### 4.4 让进程报告自己的身份，而不是猜训练地址

使用 [Downward API](https://kubernetes.io/docs/concepts/workloads/pods/downward-api/) 可以免去业务容器查询 API Server 的权限。下面两段分别放到训练容器和 Pod 中，是字段片段，不是一份独立清单。

```yaml
# spec.containers 中 trainer 的字段
env:
  - name: POD_UID
    valueFrom:
      fieldRef:
        fieldPath: metadata.uid
  - name: NODE_NAME
    valueFrom:
      fieldRef:
        fieldPath: spec.nodeName
  - name: POD_IPS
    valueFrom:
      fieldRef:
        fieldPath: status.podIPs
volumeMounts:
  - name: pod-net
    mountPath: /etc/pod-net
    readOnly: true
```

```yaml
# spec 下
volumes:
  - name: pod-net
    downwardAPI:
      items:
        - path: attachments
          fieldRef:
            fieldPath: metadata.annotations['k8s.v1.cni.cncf.io/network-status']
```

[环境变量](https://kubernetes.io/docs/tasks/inject-data-application/environment-variable-expose-pod-information/)适合在进程启动时记录节点、Pod UID 和主网络地址。若插件在进程启动后才更新注解，旧环境变量不会跟着刷新；[投射文件](https://kubernetes.io/docs/tasks/inject-data-application/downward-api-volume-expose-pod-information/)可以在 kubelet 同步后重读，更新并非实时，且不要用 `subPath` 期待刷新。注解未就绪时应区分“还没拿到数据”和“确认无需辅助网络”，设置等待上限并报告原因。即使文件更新，也不会自动把已经建立的通信连接迁到另一张网卡。

## 5. IPAM

常见方式：

- Whereabouts 等集群范围 IPAM；
- DHCP；
- Static（实验/严格管理场景）；
- 云/平台专用 IPAM；
- IPoIB 相关插件。

设计：

- 每 Rail CIDR 是否独立；
- IP 是否在节点重启后释放；
- 重复地址检测；
- Prefix 与路由传播；
- IPv4/IPv6；
- IPAM 数据库故障；
- SoT 与实际分配对账。

## 6. 路由

辅助 CNI 可能添加连接路由或默认路由。多个 Default Route 会让 Bootstrap、存储或监控走错接口。

Pod 内检查：

```bash
ip -br link
ip -br addr
ip route
ip rule
ip route get 10.244.4.18
ip route get 192.0.2.12 from 192.0.2.11
```

通常应让默认网络保留默认路由，Compute Rail 使用明确 Prefix 路由；具体取决于平台。

例如，第一条查询到对端主地址，第二条模拟从本地训练地址发往对端训练地址。以下为简化输出：

```text
10.244.4.18 via 10.244.3.1 dev eth0 src 10.244.3.17
192.0.2.12 from 192.0.2.11 dev net1
```

第二条若也返回 `eth0`，应检查地址前缀、策略路由的源地址匹配和对应表；反向也要在对端查。`ip route get` 是本地内核的选路查询，不发送测试报文，不能证明对端响应、RoCE GID 选择正确或 NCCL 使用了该口。原生 IB 的 verbs 路径也不能靠 IPoIB 的路由判断。

## 7. MTU

逐层检查：

```text
Pod Interface
→ VF/PF/Macvlan
→ Host Netdev/VLAN
→ ToR
→ Fabric
→ Remote Pod
```

默认 CNI Overlay 的 MTU 与辅助 RoCE 网络 MTU 可以不同。不要从 `eth0` 的 MTU 推断 `net1`。

## 8. DNS 与 Service

Kubernetes Service/DNS 主要基于默认网络。辅助接口不会自动：

- 出现在 Service Endpoint 的目标路径；
- 获得 NetworkPolicy 保护；
- 注册独立 DNS；
- 选择为 NCCL Bootstrap/Data Interface。

需要明确训练框架用哪个地址交换 Rank，以及 NCCL 用哪个 HCA/接口。

## 9. NetworkPolicy 边界

许多默认 CNI 的 NetworkPolicy 只管默认网络，不一定覆盖 Multus 辅助网络。RDMA Fabric 的隔离可能依赖：

- VLAN/VRF/PKey；
- 交换 ACL；
- SR-IOV VF/硬件策略；
- Node/Namespace Admission；
- 作业资源权限。

在安全设计中明确每个接口由谁实施策略。

## 10. Pod 验证

```bash
kubectl -n train describe pod worker-0
kubectl -n train exec worker-0 -c trainer -- ip -br addr
kubectl -n train exec worker-0 -c trainer -- ip route
kubectl -n train exec worker-0 -c trainer -- rdma link show
kubectl -n train exec worker-0 -c trainer -- ibv_devices
```

同时检查 Node：

- Multus/CNI 日志；
- Kubelet Event；
- Device Plugin Registration；
- PF/VF/Netdev；
- Network Namespace；
- IPAM 分配。

### 10.1 如何从两次端口采样识别训练瓶颈

参考 [ACK 的 RDMA 观测示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/best-practices-for-ack-rdma-network-observability)，将监控产品里的面板还原为四件事：采集对象、计量单位、时间差和对应作业。自建时即使使用不同采集器，也能按这四项比对。

假设同一节点有两条 200 Gbit/s 链路，采集器给出每个物理端口的累计发送**字节**。以下只比较同一次 20 秒集合通信窗口，GB 采用十进制：

```text
端口         起点       终点      增量       平均发送速率
port-1      800 GB    1160 GB    360 GB     144 Gbit/s
port-2      310 GB     330 GB     20 GB       8 Gbit/s
```

计算为 `(终点 − 起点) × 8 / 秒数`。如果读到的是设备原始计数而不是导出器的字节指标，先查单位；设备重置或者计数回绕后不要直接相减。不要把同一端口上的物理计数、虚拟功能计数和 Pod 计数再次相加。

**问题：** 第二个端口只有 8 Gbit/s，是不是链路坏了？

**答案：** 这只能说明发送分布不对称。先对照训练 rank、GPU 与 HCA 的映射，核对哪个端口被选中、是否预期双轨并行，再看接收方向、对端计数、错误和重传增量。若通信库只选择第一条链路，第二条链路可能从未被要求承载同等流量。若两端都在等待慢 rank，单看低吞吐也不能定位到网卡。

继续用[两种计数器的换算](./05-AI网络可观测性指标体系.md)检查监控口径，再用[两节点通信日志](./07-训练网络全链路故障排查.md)验证同一时间段里哪些连接实际使用了端口。

## 11. 常见故障

| 现象 | 优先检查 |
|---|---|
| Pod 卡在 ContainerCreating | Multus/CNI/IPAM/Device Plugin Event |
| 有 net1 无 RDMA Device | Extended Resource 和设备挂载 |
| 有 RDMA Device 无 IP | NAD/CNI/IPAM |
| Pod 间 ping 通，RDMA 不通 | GID、RDMA Namespace、QoS |
| Bootstrap 走 Compute 网 | Default Route/接口选择 |
| 重建 Pod 后 IP 冲突 | IPAM 释放与状态 |
| NetworkPolicy 无效 | 辅助网络是否受默认 CNI 管理 |

## 12. 实验

1. 部署默认 CNI 与 Multus。
2. 创建 Rail-A/Rail-B 两个 NAD。
3. Pod 请求两个辅助接口。
4. 验证接口名、IP、路由和 MTU。
5. 验证 RDMA Device/Netdev 映射。
6. 删除并重建 Pod，检查 IPAM 释放。
7. 故意写错 Master/Resource，观察 Event 和日志。
8. 验证默认 NetworkPolicy 是否覆盖辅助网络。

## 13. 掌握标准

能够把 Pod 的每张接口映射到 NAD、CNI、IPAM、Device Plugin、Host NIC 和 Fabric；
能解释为什么“Pod 有第二张网卡”不等于“Pod 已获得可用 RDMA”。

## 14. 参考资料 {/* #参考资料 */}

- [Multus CNI](https://github.com/k8snetworkplumbingwg/multus-cni)
- [NVIDIA Network Operator](https://docs.nvidia.com/networking/display/kubernetes2640/)
