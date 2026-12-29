---
title: "kubectl logs、exec、debug、cp 与 port-forward：Pod 调试和取证"
sidebar_label: "04. kubectl logs、exec、debug、cp 与 port-forward：Pod 调试和取证"
sidebar_position: 4
description: "系统使用 kubectl logs、exec、attach、debug、cp、port-forward 和 proxy，处理多容器、崩溃实例、临时容器与节点调试。"
tags: [Kubernetes, kubectl, logs, exec, debug, Pod 排障]
---

# kubectl logs、exec、debug、cp 与 port-forward：Pod 调试和取证

Pod 调试的核心是保持对象身份与时间线：Pod 名可能复用，容器会重启，日志会轮转。先记录 namespace、Pod UID、Node、容器名、restartCount、current/last state，再进入现场。

## 1. logs：当前与前一实例 `[R]`

```bash
kubectl logs pod/inference -n ai-prod -c server --timestamps
kubectl logs pod/inference -n ai-prod -c server --previous --timestamps
kubectl logs pod/inference -n ai-prod -c server --since=30m --tail=500
kubectl logs -n ai-prod -l app=inference --all-containers --prefix --max-log-requests=10
kubectl logs -f pod/inference -n ai-prod -c server
```

常用参数：`-c/--container`、`-f/--follow`、`-p/--previous`、`--since`、`--since-time`、`--tail`、`--limit-bytes`、`--timestamps`、`--all-containers`、`--prefix`、`--max-log-requests`、`--pod-running-timeout`。日志来自 kubelet/CRI 日志，不等于应用全部日志；应用写文件、日志轮转或节点失联时可能取不到。

### 1.1 第四次启动时，能否读到第一次失败

```bash
kubectl get pod inference -n ai-prod -o json | jq '
  {uid:.metadata.uid, node:.spec.nodeName,
   all:[(.status.initContainerStatuses[]?,.status.containerStatuses[]?,
         .status.ephemeralContainerStatuses[]?) |
     {name,restartCount,current:.state,previous:.lastState.terminated}]}'
kubectl logs inference -n ai-prod -c server --previous --timestamps --tail=80
```

```text
Pod UID   容器        重启计数  当前             上一次
u17       prepare     0        Terminated:0     -
u17       server      3        Running          Error:42 at 02:04:11Z
u17       proxy       0        Running          -
```

本例中 `server` 正在第四次运行。`--previous` 取同一 Pod 内该容器的**上一次已终止实例**，不是第一次，也不是任意历史。已结束但没重启过的 `prepare` 直接用 `-c prepare`，不要加 `--previous`。如果当前状态仍是 `terminated`，首先读 `state.terminated` 和该实例日志，不要只查 `lastState`。同名新 Pod 无法用这个参数读取旧 UID。

还有两个不易察觉的截断点：带标签选择器查询时，`--tail` 默认只取每份末尾 10 行；即使显式写 `--tail=-1`，也不能拼回已经轮转的旧文件。[容器日志架构](https://kubernetes.io/docs/concepts/cluster-administration/logging/)说明 kubelet 只提供最新日志文件的内容。故障要跨实例、跨节点追溯，应按集群、命名空间、UID、容器 ID 和时间查留存后端。

### 1.2 应用一秒就退出，怎样留下最后的错误

以下是普通 Init 的容器字段片段，假设配置缺失是不可继续的错误：

```yaml
name: validate
image: busybox:1.37
terminationMessagePath: /dev/termination-log
terminationMessagePolicy: FallbackToLogsOnError
command: ["sh", "-c"]
args:
  - |
    if [ ! -s /config/model.json ]; then
      echo "stage=validate reason=empty_manifest" > /dev/termination-log
      exit 42
    fi
```

示例省略配置卷。发生错误时，优先看对应的 `terminated.message`，预计读到 `stage=validate reason=empty_manifest`。默认 `File` 只读终止消息文件；示例策略在文件为空且容器异常退出时才回退到日志尾部。单容器文件消息最多 4096 字节，回退日志最多 2048 字节或 80 行，取较小范围；Pod 还有总量限制。突然被杀时程序可能根本来不及写文件。

把错误阶段、稳定错误码和脱敏关联 ID 放在前面，不放令牌、原始请求或整段堆栈。该消息可以随 Pod 状态被读取，不是私密日志。参考[终止消息机制](https://kubernetes.io/docs/tasks/debug/debug-application/determine-reason-pod-failure/)。

### 1.3 读日志时容器又重启了，怎样发现

查状态与取日志是两次独立请求。下面先后读两次普通业务容器的身份，夹住取日志的时刻。需要 `jq`，示例仅查询：

```bash
identity() {
  kubectl get pod infer-1 -n demo -o json |
    jq -er '.metadata.uid as $uid | .status.containerStatuses[]? |
      select(.name == "server") |
      [$uid, .restartCount, (.containerID // "?"),
       (.lastState.terminated.containerID // "?")] | @tsv'
}
identity
kubectl logs infer-1 -n demo -c server --previous --timestamps --prefix --tail=100
identity
```

```text
# UID  重启数   当前 ID          上一个 ID（省略中间的日志输出）
u21    1       containerd://c5  containerd://c4
u21    2       containerd://c6  containerd://c5
```

这批输出不能直接标为 `c4`：取日志时“上一个”可能已经变成 `c5`。若 UID 改变，则连 Pod 都换了。[日志前缀](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_logs/)只提供 Pod 和容器名称。两次身份相同只能降低误配风险，状态上报也可能滞后；缺字段、取数失败或结果冲突时，优先核对采集时保留的完整 ID 和运行时间段。不要把 `?` 当成可连接不同记录的键。见[从入口请求反查容器实例](../../../sre/observability/kubernetes/13-从入口请求到容器实例与推理任务的日志追踪.md)。

## 2. exec 与 attach `[A]`

```bash
kubectl exec -it pod/inference -n ai-prod -c server -- sh
kubectl exec pod/inference -n ai-prod -c server -- cat /proc/1/status
kubectl attach pod/inference -n ai-prod -c server -it
```

`--` 分隔 kubectl 参数和容器命令。`exec` 启动新进程，`attach` 连接已有主进程的标准流。不要默认容器有 Bash、curl 或包管理器；也不要在线安装工具污染不可变镜像。

## 3. debug：临时容器、复制 Pod 与节点

### 3.1 先选现场，再决定用哪种命令

| 故障 | 要保留的现场 | 选择与限制 |
|---|---|---|
| 主进程仍运行，镜像有诊断程序 | 同一容器的文件系统和运行环境 | `exec`，不要求一定有 shell；不是只读查询 |
| 镜像没有工具，需要验证原 Pod 网络 | 原 Pod 的网络命名空间 | 临时容器；不能默认看到业务容器的文件系统 |
| 主进程启动即退出 | 相同配置下可停留的环境 | 先看上次退出，再考虑隔离副本；它没有原进程或原 `emptyDir` |
| 同节点多份应用同时异常 | 节点运行时和系统日志 | 先查节点与事件，再由获授权人员做节点级诊断 |

```bash
kubectl auth can-i get pods --subresource=log -n ai-prod
kubectl auth can-i create pods --subresource=exec -n ai-prod
kubectl auth can-i update pods --subresource=ephemeralcontainers -n ai-prod
kubectl auth can-i patch pods --subresource=ephemeralcontainers -n ai-prod
kubectl auth can-i create pods -n ai-prod
```

这些是不同操作的预检，不用为了读日志申请全部权限。还要按客户端实际发出的请求核对动词和子资源；交互连接可能另需 attach 等权限。授权返回 yes 也不保证镜像准入、Pod 安全策略和运行时都支持。

### 3.2 临时容器加入成功，为什么看不见原进程

下列命令会修改运行中的 Pod。仅作语法示意，需授权并把变量设为审核过、支持非 root 运行的调试镜像及固定摘要：

```bash
kubectl debug pod/inference -n ai-prod -it --image="$DEBUG_IMAGE" \
  --container=inspect --target=server --profile=restricted -- sh
```

这里利用共享网络观察本地监听。`--target=server` 请求进入目标的**进程**命名空间，需要容器运行时支持、目标进程仍在且权限允许。它不是把两个根文件系统合并。即使看到了进程，也不代表已经拥有读取其环境和数据的权限。启用 `shareProcessNamespace` 的 Pod 中，PID 1 也可能不是业务进程，不能按固定 PID 判断。

[临时容器](https://kubernetes.io/docs/concepts/workloads/pods/ephemeral-containers/)通过专用子资源加入，不能单独更新或删除，退出不自动重启，也不能单独声明资源请求与限制。启动新工具仍会消耗节点资源，内存紧张时可能改变现场。静态 Pod 不支持这种方式。

```bash
kubectl get pod inference -n ai-prod -o json | jq '
  {shared:.spec.shareProcessNamespace,
   debug:[.status.ephemeralContainerStatuses[]? | {name,state}]}'
```

调试容器本身退出、目标应用已重启、运行时不支持进程定位，是三种不同情况。参见[共享进程命名空间](https://kubernetes.io/docs/tasks/configure-pod-container/share-process-namespace/)。

### 3.3 副本会不会再做一次生产写入

[复制 Pod](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_debug/)生成新 UID。常见版本默认 `--keep-init-containers=true`，原来做数据库迁移的 Init 可能再次运行；未改动的其他业务容器仍可能消费消息。即使新 Pod 自带全新临时卷，它仍可能引用原 PVC、账号、凭据和外部服务。

```bash
kubectl debug --help | grep -E 'copy-to|keep-init-containers|keep-labels|set-image'
```

如果目标是研究启动配置，优先提取脱敏参数，在隔离环境构造最小副本。确认没有生产卷写入、消费者身份、入口流量或外部注册后，才考虑下面这种交互方式。若原镜像无 shell，替换命令为 `sh` 仍会失败；换镜像时要记录与原镜像的差异。

```bash
kubectl debug pod/demo -n isolated -it --copy-to=demo-inspect \
  --container=server --keep-init-containers=false -- sh
```

跳过 Init 也改变了实验条件，特别是原生 Sidecar 同样声明在 `initContainers` 内。副本能启动不能证明原来的代理和卷没有问题。节点级调试则是在目标节点另建有宿主机访问能力的 Pod，风险和作用域都更大。使用前核对[节点调试边界](https://kubernetes.io/docs/tasks/debug/debug-cluster/kubectl-node-debug/)，结束后由负责方核实调试副本与工具 Pod 已回收。

## 4. cp：通过 tar 传输 `[R/W]`

```bash
kubectl cp ai-prod/inference:/tmp/report.txt ./evidence/report.txt -c server
kubectl cp ./config.yaml ai-prod/inference:/tmp/config.yaml -c server
```

`kubectl cp` 依赖容器内 `tar`，符号链接、权限、特殊文件和大目录存在安全/兼容边界。复制证据优先单个只读文件并校验哈希；向业务容器写文件会改变现场，正式配置应走镜像、ConfigMap/Secret 或交付系统。

## 5. port-forward 与 proxy `[A]`

```bash
kubectl port-forward -n ai-prod pod/inference 18080:8080 --address=127.0.0.1
kubectl port-forward -n ai-prod service/inference 18080:80
kubectl proxy --port=8001 --address=127.0.0.1 --accept-hosts='^localhost$'
```

Port Forward 是调试隧道，不是生产入口；连接中断时不会自动形成高可用。默认只绑定 Loopback，扩大 `--address` 会把内部服务暴露到其他网络。`kubectl proxy` 使用当前凭证代理 API，同样只应绑定本机。

## 6. 取证顺序

```bash
kubectl get pod inference -n ai-prod -o json > pod.json
kubectl describe pod inference -n ai-prod > pod.describe.txt
kubectl logs inference -n ai-prod -c server --timestamps > current.log
kubectl logs inference -n ai-prod -c server --previous --timestamps > previous.log
kubectl events -n ai-prod --for pod/inference > events.txt
```

输出可能含敏感信息，存入访问受控目录。重启、删除、`exec` 修改、复制文件之前先采集。

## 7. 常见失败

| 现象 | 排查 |
|---|---|
| logs 指定错误容器 | 查看 `spec.containers/initContainers/ephemeralContainers` |
| previous 不存在 | 容器尚未重启、已换 Pod UID 或旧实例已清理；轮转另会导致内容不全 |
| exec 报容器不存在 | 使用 Container Name，不是镜像名；确认当前实例状态 |
| debug 看不到进程 | Runtime/Process Namespace、`--target` 支持和安全策略 |
| cp 报 tar not found | 用 exec + 受控编码/流式方式，或调试容器读取共享卷 |
| port-forward 断开 | Pod 重建、目标端口未监听、API/kubelet 隧道中断 |

### 7.1 删除后又出现的 Pod 不一定有 ReplicaSet

控制面机器重启后，API 里出现带节点名后缀的 kube-apiserver。先看它是不是 kubelet 为[静态 Pod](https://kubernetes.io/docs/tasks/configure-pod-container/static-pod/)创建的镜像对象。这里的 mirror 是 API 中的投影，不是下载的容器镜像。

```bash
kubectl get pod -n kube-system kube-apiserver-cp-a -o go-template='{{index .metadata.annotations "kubernetes.io/config.mirror"}}{{"\n"}}'
```

名称按现场替换。若输出配置摘要，说明应继续检查该节点 kubelet 的配置来源。在有权限的 Linux 节点上，通过 `systemctl cat kubelet` 确认实际启动参数，在对应配置文件中核对 `staticPodPath`，并用 `crictl pods` 与 `crictl ps -a` 对照本地状态。不要把备用清单也放进被监视的目录。

独立运行的 kubelet 可直接管理本机静态 Pod；API 不可达或无权创建镜像对象时，中心可能什么也看不到。反过来，删除 API 里的镜像对象并不删除节点上的配置。静态 Pod 也不能像普通 Pod 那样依赖 API 中的 ServiceAccount、Secret、ConfigMap 或使用临时调试容器。判断控制面是否真的退出要结合本地运行时和 kubelet 日志。

## 8. 掌握标准

能取到当前和上一实例日志；能解释 exec/attach/debug 的进程和权限差异；能在不修改业务镜像的情况下使用临时容器；能证明调试操作的身份、时间、目标 UID 和影响。

## 9. 官方参考 {/* #官方参考 */}

- [kubectl logs](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_logs/)
- [kubectl exec](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_exec/)
- [Debug Running Pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-running-pod/)
- [kubectl port-forward](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_port-forward/)
