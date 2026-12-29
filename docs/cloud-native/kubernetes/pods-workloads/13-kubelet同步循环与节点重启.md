---
title: "kubelet 同步循环：容器已经退出，为什么 Pod 还在 Running"
sidebar_label: "13. kubelet 同步循环与节点重启"
sidebar_position: 13
description: "从一次容器退出跟踪 PLEG、Pod Worker、CRI 和状态回写，区分 kubelet、运行时与主机重启，并用三种视角交叉验证。"
tags: [Kubernetes, kubelet, CRI, PLEG, Pod]
---

# kubelet 同步循环：容器已经退出，为什么 Pod 还在 Running

假设一个 Deployment 只需要一个副本。节点上，业务容器已经退出；另一台机器上，`kubectl get pod` 仍显示 `Running`。几秒后服务恢复了，Pod 的 UID 却没有变化。谁发现了退出？谁启动了新进程？为什么没有重新调度？

先分清两个目标。ReplicaSet 控制器关心的是**还有几个符合要求的活跃 Pod 对象**；节点上的 kubelet 关心的是**分配到本机的这个 Pod，哪些容器此刻应该运行**。一个容器退出，不一定使这个 Pod 成为终态，更不一定让 ReplicaSet 少一个副本。

下文以 Linux 节点、普通 API Pod、一个业务容器、`restartPolicy: Always` 为例。源码入口采用 Kubernetes v1.38.0，函数名不是跨版本的接口承诺。

## 1. 从节点绑定到第一个进程

调度器通过 API 完成绑定。`spec.nodeName` 有值说明目标节点已经确定，调度器不会登录节点执行容器命令。kubelet 从 API 获得分配给自己的 Pod，结合本机已有状态决定下一步。静态 Pod 还有本地配置来源，不依赖这次绑定。

```mermaid
flowchart TD
    A["API 中分配给本机的 Pod"] --> B["同步循环：哪个 Pod 需要处理"]
    C["探针结果、定时检查"] --> B
    B --> D["按 UID 派给 Pod Worker"]
    D --> E["对比声明与本地状态"]
    E -->|需要变更| F["通过 CRI 请求运行时"]
    F --> G["沙箱和容器的实际状态"]
    G --> H["PLEG 发现变化"]
    H --> B
    E --> I["状态管理器缓存本地结果"]
    I --> J["异步更新 API 中的 Pod status"]
```

这里的 Worker 是 kubelet 进程中的工作协程，不是另一台工作节点。以 UID 分开处理，同一个 Pod 的同步工作按序执行，不同 Pod 可以并行。连续更新可以合并，不能用“收到了三条事件”推断“启动了三次容器”。

首次启动时要先通过节点侧准入、满足卷等前置依赖。需要新沙箱时，kubelet 通过 CRI（容器运行时接口）请求运行时创建 Pod 沙箱。常见 Linux 网络配置下，运行时调用 CNI 插件准备网络；镜像可用后，按依赖启动初始化容器和业务容器。**后续同步会重新计算差异，已经满足的步骤无需重做。** 这也解释了为什么只重启一个应用进程，通常不必重新分配 Pod IP。

- 已绑定却未接纳：看[节点拓扑准入](../scheduling/16-从节点绑定到NUMA拓扑准入.md)，不要反复调调度器权重。
- 已接纳但没进入业务容器：分开查挂载、沙箱、[镜像拉取](../../containers/images/05-从镜像拉取到容器启动与节点缓存.md)与 [Init 容器](./03-Init容器.md)。
- 已有进程但不接流：查[探针与就绪条件](./09-存活与就绪探针.md)，再查端点和实际转发。

## 2. 没人修改 YAML，为什么又开始同步

PLEG 是 Pod 生命周期事件生成器。以常见的轮询实现为例，它周期性地从运行时获取容器状态，与上一次记录比较，把“某容器退出了”等变化送回同步循环。使用事件方式时，获取变化的路径会不同。**事件负责唤醒检查，不直接决定要不要重启。**

| 时刻（示意） | 现场发生什么 | 哪个判断还不能做 |
|---|---|---|
| 10:00:00 | Pod UID 为 U1，沙箱 S1，业务容器 C1 | 仅凭 Running 不能确认此刻可接流 |
| 10:00:01 | C1 退出，运行时已有退出记录 | API 仍可能保留上一次上报 |
| 10:00:02 | PLEG 发现差异，U1 再次排入同步 | 还要看重启策略、退避和是否正在删除 |
| 10:00:04 | S1 可复用，运行时按请求创建 C2 | 新进程启动不等于探针通过 |
| 稍后 | 状态更新，C2 通过就绪检查，端点随之更新 | 旧连接不因此自动恢复 |

有两种不同原因会看到 Running。第一，API 状态回写有延迟。第二，即便已经回写，**处在重启过程的容器也可以属于 Running 阶段的 Pod**。要看 `containerStatuses` 中的 `state`、`lastState`、`ready` 和 `restartCount`，详见[生命周期](./06-Pod生命周期.md)。

把条件改成 `restartPolicy: Never` 的独立 Pod，进程以非零状态退出后，kubelet 不会按上面的路径再拉起 C2。如果换成 Job，则由 Job 控制器结合失败策略与重试预算决定是否另建 Pod。若是 Pod 本身正在删除，同一 UID 会进入终止和清理路径，而不是无限维持旧进程。

## 3. 同一时刻，三处读数为什么对不上

先记下命名空间、Pod UID、节点和观察时间。下面是只读查询，示例名称需要替换；节点命令仅在有授权、已配置对应 CRI 端点的机器上使用。

```bash
kubectl -n demo get pod api-7db-x -o json | jq '{
  uid:.metadata.uid, node:.spec.nodeName, phase:.status.phase,
  containers:[.status.containerStatuses[]? |
    {name,containerID,ready,restartCount,state,lastState}]
}'
# 在上面查到的节点，用 Pod UID 排除同名旧实例
crictl pods --label io.kubernetes.pod.uid=实际UID
crictl ps -a --pod 实际沙箱ID
journalctl -u kubelet --since "10 minutes ago" --no-pager
```

假设 API 显示 C1，CRI 列出了退出的 C1 和运行的 C2。先比完整 ID（API 常带 `containerd://` 前缀），再连续取样。旧容器可能已被垃圾回收；看不到旧 ID 不能证明没重启过。如果差异持续存在，再问 kubelet 是否已获知 C2、能否写回 API。若本节点所有 Pod 都长时间看不见变化，检查 CRI 响应、PLEG 健康和共享的磁盘压力，参考[三台节点同时 NotReady](../../../sre/incidents/10-三台节点同时NotReady-从Lease-PLEG到containerd运行时故障.md)。

### 3.1 节点本地查询为什么不能替代 API Server

| 读数 | 数据来源 | 能回答的问题 |
|---|---|---|
| `kubectl get pod` | API Server 返回的对象 | 控制面目前能读到的声明、状态是什么 |
| Kubelet Pods API | 本机 kubelet 的缓存和协调结果 | 本机代理已认识哪些 Pod、看到什么状态 |
| `crictl` | CRI 运行时 | 当前端点能列出哪些沙箱和容器 |

上游 v1.38 文档将 Kubelet Pods API 标为自 v1.37 起 Beta、默认启用。它是 Linux 本地 Unix 套接字上的 gRPC 服务，默认路径 `/var/lib/kubelet/pods-api/pods-api.sock`，访问受文件权限限制。不要为了查状态把宿主机管理套接字开放给普通业务 Pod。它不是对 API Server 发一次 `kubectl get --raw`，也不是运行时的 CRI 套接字。

节点采集器可用 `ListPods` 枚举、`GetPod` 按 UID 查询、`WatchPods` 订阅变化；只要 IP 和阶段时可用字段掩码缩小响应。选择它能减少对控制面的重复查询，但必须处理三个边界：

1. **刚重启**：来源尚未完成初始同步时，返回 `FAILED_PRECONDITION`。应标记“未知”并稍后重试，不能把整机库存清零。
2. **请求过密**：文档给出的 List/Get 默认限速为每秒 100 次、突发 10，超限为 `RESOURCE_EXHAUSTED`。用缓存、退避和抖动替代每个采集任务同时轮询。
3. **订阅者太慢**：Watch 不走上述查询限速，但连接可能被丢弃。检查 `kubelet_pod_watch_events_dropped_total` 的增量，重连并重新核对全量；用 UID 去重，周期校准，不假定本地流支持 API Server 的资源版本续传。

如果到控制面的网络中断，已同步的 kubelet 仍可能回答本地查询。这只能证明它目前知道什么，不能证明控制面没有发起删除，也不能授权新的有状态副本接管写入。

## 4. 重启 kubelet、重启运行时和重启主机差在哪

| 只改变一层 | 可能保持的状态 | 重点核对 |
|---|---|---|
| kubelet 进程重启 | 已运行容器通常继续工作 | 心跳暂停、缓存重建、重新准入、拉取中断和状态回写 |
| containerd 等运行时重启 | 取决于实现与配置，已有进程可能继续 | CRI 暂时不可用，exec 探针和容器操作可能失败，进行中的沙箱创建可能中断 |
| 主机重启 | API 中的 Pod 对象可能仍在，旧进程一定停止 | 启动标识、节点心跳、网络与挂载重建、原 UID 是否仍被分配在这里 |

单独重启 kubelet 时，上游当前行为会保留运行中容器的就绪信息，避免健康后端集体摘流；老版本及门控设置可能不同。这并不保证节点全程 Ready。初始化产生的批量请求、暂缓的垃圾回收和节点压力驱逐、重新准入都可能放大高负载节点的抖动。只改了 kubelet 配置，也不能假设已有容器自动采用全部新参数。启动时到底读了哪些值，参见 [kubelet 配置来源、合并和运行验证](../operations/cluster/15-kubelet配置来源合并与生效验证.md)。

主机重启前后，先比较 `bootID`，再比较 Pod UID、容器 ID。节点若长时间不可用，控制器可能已经在别处补了新 Pod；已被删除的独立 Pod 没有控制器补建。涉及单写存储时，再读[失联节点与写入隔离](../operations/cluster/11-节点心跳关机与有状态接替.md)。

```bash
kubectl get node worker-a -o jsonpath='{.status.nodeInfo.bootID}{"\n"}'
kubectl -n kube-node-lease get lease worker-a -o jsonpath='{.spec.renewTime}{"\n"}'
# 同一台 Linux 主机上，以下命令假定使用 systemd 和 containerd
cat /proc/sys/kernel/random/boot_id
systemctl show kubelet containerd -p Id -p ActiveEnterTimestamp -p NRestarts
```

API 中的启动标识也可能滞后；`NRestarts` 是服务管理器的计数，不能替代重启历史或容器重启次数。

### 4.1 自己被卡住的 kubelet，谁负责拉起

在 Linux 上，systemd 可以独立监督 kubelet 进程。即使版本支持 watchdog，也要看服务单元是否设置 `WatchdogSec`。例如设为 30 秒时，正常情况下 kubelet 大约每 15 秒通过 `sd_notify` 发送一次保活。如果超过期限没有收到保活，systemd 会终止它；是否重新拉起还受 `Restart` 策略与启动速率限制影响。未设置或设为零时，该单元不启用此监督。

```bash
systemctl show kubelet -p WatchdogUSec -p Restart -p RestartUSec -p Result
journalctl -u kubelet --since "30 minutes ago" --no-pager
```

**反例：** 主机本地一直正常保活，到 API 的链路却断了。systemd 没有理由仅凭远端 Lease 变旧就重启 kubelet。反过来，本地 watchdog 拉起进程，也不能修复满盘或不可用的运行时。托管节点池另有[检测与修复策略](../../public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md)，排查时要分别核对谁执行了动作。

## 5. 读源码时跟着一个 UID 走

| 想验证什么 | v1.38.0 源码入口 | 阅读时留意 |
|---|---|---|
| 为什么没有新 YAML 也能唤起处理 | [kubelet.go](https://github.com/kubernetes/kubernetes/blob/v1.38.0/pkg/kubelet/kubelet.go) 的 `syncLoopIteration` | 配置、定时、探针和 PLEG 输入分别走哪个分支 |
| 为什么删除中的 Pod 不按普通重启处理 | [pod_workers.go](https://github.com/kubernetes/kubernetes/blob/v1.38.0/pkg/kubelet/pod_workers.go) 的 `UpdatePod` 与 `podWorkerLoop` | 按 UID 记录待处理工作，区分同步、终止和清理 |
| 为什么不是每次都重建沙箱 | [kuberuntime_manager.go](https://github.com/kubernetes/kubernetes/blob/v1.38.0/pkg/kubelet/kuberuntime/kuberuntime_manager.go) 的 `computePodActions` | 比较沙箱变化和单容器变化分别生成的动作 |
| 为什么本地和 API 状态会短暂分离 | [status_manager.go](https://github.com/kubernetes/kubernetes/blob/v1.38.0/pkg/kubelet/status/status_manager.go) 的 `syncBatch` 与 `syncPod` | 本地缓存如何挑出需要上报的状态，再更新远端 |

回到开头：U1 没变、C1 换成 C2，只能证明同一个 Pod 里的容器实例换了。要断言“进程自行崩溃”，还要排除存活探针失败、节点重启等原因，核对退出信息、事件、上次日志和节点时间线。

上游对照：[同步循环](https://kubernetes.io/docs/reference/node/kubelet-sync-loop/) · [本地 Pods API](https://kubernetes.io/docs/reference/node/kubelet-pods-api/) · [节点重启](https://kubernetes.io/docs/reference/node/what-happens-on-restart/) · [systemd 监督](https://kubernetes.io/docs/reference/node/systemd-watchdog/)。
