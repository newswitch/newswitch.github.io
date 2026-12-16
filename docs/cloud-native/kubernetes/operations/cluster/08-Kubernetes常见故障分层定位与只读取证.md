---
title: "Kubernetes 常见故障：分层定位与只读取证"
sidebar_label: "08. 常见故障分层定位与只读取证"
sidebar_position: 8
description: "从 API、Node、调度、运行时、存储、网络和 GPU 逐层收敛故障，用有限只读查询形成证据与下一步判断。"
tags: [Kubernetes, 故障排查, GPU, CNI, CSI]
---

# Kubernetes 常见故障：分层定位与只读取证

“Pod 起不来”可能发生在 API 拒绝请求、调度失败、镜像拉取、卷挂载、网络创建或应用启动阶段。不同阶段的责任组件和证据不同，先判断请求停在哪里，比同时重启 kubelet、CNI 和 Device Plugin 更有效。

## 1. 对象路径与排查顺序

```mermaid
flowchart TD
  A[API 接受对象了吗] --> B[是否已经分配 Node]
  B --> C[kubelet 与运行时能否创建容器]
  C --> D[卷 / 网络 / 设备是否就绪]
  D --> E[应用启动和探针是否成功]
  E --> F[Service / DNS / 网关是否正确接流]
```

这是一条定位顺序，不表示 CNI、CSI 和设备注入在所有运行时中都严格串行，也不表示每次故障都必须从头扫描整个集群。

## 2. 采集边界：先限定集群、对象和时间

示例 namespace 为 `app`、Pod 为 `order-api-abc`、节点为 `worker-01`，必须先替换真实对象。以下读取对象与有限日志，不会主动删除或重启资源，但仍受 RBAC、API 压力和日志敏感性限制。

```bash
kubectl config current-context
kubectl version --client
kubectl -n app get pod order-api-abc -o wide
kubectl -n app describe pod order-api-abc
kubectl -n app get events --field-selector involvedObject.name=order-api-abc \
  --sort-by=.metadata.creationTimestamp
```

对象名可能复用，Event 还要对照 `involvedObject.uid`。Event 有保留期和聚合语义，没看到历史事件不能证明它没发生；当前对象状态也不能完整还原过去。`kubectl exec/debug`、临时 Pod、port-forward 和进入宿主机都属于额外访问或变更，不包含在这个只读入口中。

## 3. API 入口：失败是否发生在对象创建之前

如果客户端报 Forbidden，先核对账户和对应动作权限，而不是怀疑节点资源。若超时，区分 kubeconfig 指向、证书、代理和 API 服务路径。

```bash
kubectl auth can-i get pods -n app
kubectl get --raw='/readyz'
```

`auth can-i` 会提交授权检查请求，但不修改业务对象；`readyz` 需要相应非资源 URL 权限。它们都失败时，要根据具体错误分支，而不是把 Forbidden 当成 unhealthy。

`readyz` 成功只说明命中的 API 实例在该时刻通过对应检查，不证明所有副本、Webhook、控制器和写路径都正常。控制面日志、etcd 与请求延迟应在明确权限和范围后继续收集。托管控制面可能需要使用云平台提供的诊断入口，不能假设能登录 master。

## 4. Pending：先看有没有 NodeName

教学事件：

```text
Warning  FailedScheduling  default-scheduler
0/4 nodes are available: 2 Insufficient nvidia.com/gpu,
2 node(s) had untolerated taint {dedicated: storage}.
```

它表示候选节点分别被不同约束排除，不是四台机器的 GPU 都坏了。还需检查 Pod requests、亲和性、污点、拓扑、Quota、PVC 绑定和调度器选择。

```bash
kubectl -n app get pod order-api-abc -o yaml
kubectl -n app get resourcequota,limitrange
kubectl get node worker-01 -o wide
kubectl describe node worker-01
```

requests 参与调度，不是当前监控利用率。节点 GPU 利用率低也不代表有可分配资源；设备可能已被其他 Pod 申请，或因健康状态未计入 Allocatable。DRA 等资源声明模型需另查 ResourceClaim 和驱动状态，不能只检查传统扩展资源数量。

如果已有 NodeName，仍显示 Pending/ContainerCreating，应转向 kubelet 和创建阶段，别继续只研究调度打分。

## 5. Node 与运行时：状态不是应用结论

Node Ready 主要描述节点与控制面及 kubelet 的相关状态，不保证所有磁盘、CNI 路径或 GPU 都健康。NotReady/Unknown 也可能来自心跳或 API 路径异常，不一定是整机断电。

在已授权节点终端查看：

```bash
systemctl status kubelet containerd --no-pager --full
journalctl -u kubelet --since '-10 min' --no-pager -n 150
crictl ps -a
```

运行时可能不是 containerd，CRI endpoint 应核对本机配置。`ImagePullBackOff` 优先查镜像名、架构、凭据、DNS 和仓库响应；`CrashLoopBackOff` 是容器多次退出后的退避状态，不是具体根因。

```bash
kubectl -n app logs order-api-abc -c api --since=10m --tail=200 --timestamps
kubectl -n app logs order-api-abc -c api --previous --tail=100 --timestamps
```

OOMKilled、退出码、探针失败和进程日志要相互印证。退出码 137 说明与 SIGKILL 常见对应，但不能脱离终止原因就断言 OOM。

## 6. 存储：Bound 不等于 Mounted，更不等于数据正确

```bash
kubectl -n app get pvc
kubectl -n app describe pvc order-data
kubectl -n app describe pod order-api-abc
```

需要额外集群权限时再查看相关 PV、StorageClass、VolumeAttachment 和 CSI 组件日志。分清动态供给、绑定、Attach、Stage/Publish、文件系统权限和应用恢复阶段。

`WaitForFirstConsumer` 下，PVC Pending 可能是等待调度决策，不一定是存储坏了；多重挂载错误也不能通过直接删除 VolumeAttachment 当作常规修复。先确认原节点、卷是否仍被使用和存储提供者的隔离流程。

接口细节见 [CSI](../../../../storage/kubernetes/interfaces/04-容器存储接口-CSI.md)。

## 7. 网络：从后端就绪到实际访问路径

```bash
kubectl -n app get svc order-api -o yaml
kubectl -n app get endpointslices -l kubernetes.io/service-name=order-api -o yaml
kubectl -n app get networkpolicy
```

先看 selector、端口映射、EndpointSlice 地址与就绪条件。Service 没有后端时优先检查工作负载和就绪，不应立即重启 kube-proxy。

Pod IP 直连成功、Service 失败，可以缩小范围，但两次测试还要匹配来源、后端、端口、协议和报文大小。不能因此完全排除 NetworkPolicy、跨节点路径、MTU 或特定端点问题。Service 实现可能是 iptables、IPVS、nftables 或 eBPF，不能默认所有集群都有相同的 KUBE 链。

DNS 故障应区分应用查询名、搜索域、CoreDNS、上游解析和网络；“Pod Running”不证明其 DNS 查询正常。

## 8. GPU：资源注册、注入、运行与通信分开

```text
硬件/驱动可见
 → Device Plugin 或资源驱动注册
 → 调度分配
 → 容器设备与库注入
 → 框架初始化及模型加载
 → 多卡通信与业务服务
```

`nvidia-smi` 成功只能覆盖其中部分路径；Pod 分配到 GPU 也不说明框架和 NCCL 初始化成功。节点查询会接触驱动，故障设备可能使查询挂起，应限时、限次并保留内核日志。

继续阅读 [GPU Pending](../../../../gpu/cluster/troubleshooting/01-GPU%20Pod%20一直%20Pending%20的排查流程.md)、[设备注入](../../../../gpu/cluster/troubleshooting/04-Pod%20分配%20GPU%20后看不到%20GPU.md)、[Xid 证据链](../../../../gpu/cluster/troubleshooting/06-NVIDIA%20Xid%20错误排查.md)。NPU 同样需要分层，但设备驱动、资源名和通信工具不能照抄 NVIDIA 命令。

## 9. 输出分级结论，不自动生成修复动作

一份有用结果应包括：受影响对象及 UID、故障窗口、停在哪一层、直接证据、反例/未证实部分、下一条最小查询。工具缺失和权限不足应标成“未知”，不能当作“健康”。

```text
结论：Pod 已调度到 worker-01，容器尚未创建。
证据：持续 FailedMount，目标 PVC 已 Bound，CSI node 日志仍缺失。
范围：不是无候选节点；尚不能确认是节点挂载还是存储端故障。
下一步：按卷 ID 获取目标 CSI node 的限时日志，并对照存储端。
禁止推断：不因 PVC Bound 就认定存储正常，不自动删 Pod/卷对象。
```

## 10. 自检与答案

1. **权限不足时能否把缺失结果标绿？** 不能，应记录未能观察，保留诊断缺口。
2. **Pod Running 是否代表服务可用？** 不代表，还要看 Ready、真实请求路径和应用语义。
3. **查询所有 namespace 是否总比查单个更好？** 不是，范围过大会增加权限、负载和敏感信息暴露，先从目标开始。

参考：[Debug Pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/)、[Troubleshooting Clusters](https://kubernetes.io/docs/tasks/debug/debug-cluster/)。命令细节见 [Pod 调试与现场取证](../../commands/04-kubectl-Pod调试与现场取证.md)。
