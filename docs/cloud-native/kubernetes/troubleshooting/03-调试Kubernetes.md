---
title: "调试集群中的 Pod"
sidebar_label: "03. 调试集群中的 Pod"
sidebar_position: 3
description: "详细介绍如何系统性地调试 Kubernetes 集群中的 Pod 问题，包括状态检查、节点诊断、资源配额验证和网络排障等完整流程。"
tags: [Kubernetes, 命令与调试, PartII, 学习路线]
---

# 调试集群中的 Pod

推理服务返回 503，控制台里一个副本显示 `Pending`，另一个显示 `Running`。哪个副本有问题？两个都可能。前者可能没有拿到节点，也可能已经在下载模型；后者可能在反复重启，或被同 Pod 的代理拖成了未就绪。

## 1. 调试流程概览 {/* #调试流程概览 */}

每次只问“上一层已经完成了吗”。下图中每个出口是下一份证据，不是要求立刻修改的参数。

```mermaid
flowchart TD
  A{"能查到目标 Pod 吗"} -->|否| B["确认上下文、命名空间、权限和属主事件"]
  A -->|是| C{"有 nodeName 吗"}
  C -->|否| D["调度门控、队列、节点过滤与卷拓扑"]
  C -->|是| E{"主容器曾经启动吗"}
  E -->|否| F["沙箱、挂载、镜像、Init 与原生 Sidecar"]
  E -->|是| G{"在反复退出吗"}
  G -->|是| H["上次退出、事件、旧实例日志和内存"]
  G -->|否| I{"Pod Ready 吗"}
  I -->|否| J["各容器探针与就绪门控"]
  I -->|是| K["端点、入口、连接和真实请求"]
```

如果已经有 `deletionTimestamp`，另查[退出与连接排空](../pods-workloads/10-Pod终止与EndpointSlice摘流.md)。如果是有完成条件的任务，先确认是否已经正常结束，不能把成功退出的 Pod 当作中断的常驻服务。

## 2. 基础状态检查 {/* #基础状态检查 */}

### 2.1 获取 Pod 状态 {/* #获取-pod-状态 */}

以下命令以 `demo/inference-0` 为例。输出均为示意，选取字段而非打印全部环境。找不到对象时区分 Forbidden、NotFound 和标签没有匹配项。

```bash
kubectl config current-context
kubectl get pods -n demo -o wide
kubectl get pod inference-0 -n demo -o json | jq '
  {uid:.metadata.uid,owner:.metadata.ownerReferences,
   deleting:.metadata.deletionTimestamp,node:.spec.nodeName,phase:.status.phase,
   conditions:[.status.conditions[]? | {type,status,reason,lastTransitionTime}],
   attempts:[(.status.initContainerStatuses[]?,.status.containerStatuses[]?) |
             {name,started,ready,state,lastState,restartCount}]}'
```

### 2.2 查看详细信息 {/* #查看详细信息 */}

```bash
kubectl describe pod inference-0 -n demo
kubectl events -n demo --for pod/inference-0
```

```text
UID  node       phase     PodScheduled   Initialized   Ready   最近线索
u1   -          Pending   False          -             -       FailedScheduling
u2   worker-b   Pending   True           False         False   prepare: Running
u3   worker-c   Running   True           True          False   engine: CrashLoopBackOff
```

这是三份独立快照，横线表示没有观测值。第一份还要找调度约束；第二份已有执行节点且准备进程在跑；第三份查引擎退出历史。`kubectl get` 的 STATUS 列是展示摘要，不是单独的 `status.phase`。事件按名称初筛，最终要[对齐同一个 UID](../commands/02-kubectl资源查询与事件诊断.md)。

## 3. Pending 状态问题排查 {/* #pending-状态问题排查 */}

### 3.1 节点状态检查 {/* #节点状态检查 */}

还没选到节点时，看 `PodScheduled` 原因、调度器名及 `schedulingGates`。已有节点时，才对照该机和相邻副本的时间线：

```bash
kubectl get pod inference-0 -n demo -o json | jq '
  .spec | {nodeName,schedulerName,schedulingGates}'
kubectl describe node worker-b
kubectl get pods -n demo --field-selector spec.nodeName=worker-b -o wide
```

同节点多种新 Pod 都报 `FailedCreatePodSandBox`，优先对照运行时和 CNI；如果仅这个副本拉私有镜像失败，先比对镜像引用、账号与拉取事件。Node Ready 不能证明这些环节都健康。

### 3.2 资源配额验证 {/* #资源配额验证 */}

```bash
kubectl get sts,deploy,rs,job -n demo
kubectl describe statefulset inference -n demo
kubectl describe resourcequota -n demo
kubectl describe limitrange -n demo
```

若根本没有期望中的 Pod，看直接创建它的控制器：StatefulSet 看自身，Deployment 还要查 ReplicaSet。准入拒绝经常出现在父对象的 `FailedCreate` 中，不会为一个没创建成功的 Pod 留下容器日志。[批任务](../controllers/12-批任务从触发到结果提交.md)还可能被队列挂起。

### 3.3 调度约束检查 {/* #调度约束检查 */}

假设事件写着 `0/4 nodes are available`，两台不满足节点亲和，另外两台没有足够 GPU。先把条件按节点列成交集。整集群空闲四张卡不证明某个符合标签的节点上有两张。调度看请求与可分配资源，不能拿 `kubectl top` 当前用量替代。多个失败原因也可能来自同一节点，不要把计数机械相加。

### 3.4 存储问题排查 {/* #存储问题排查 */}

```bash
kubectl get pvc -n demo
kubectl describe pvc weights -n demo
```

等待首次消费者的卷要结合调度一起读。已经绑定的 PVC 仍可能在某台节点挂载失败；卷挂好后，普通 Init 还可能一直解压。沿“卷绑定 → 节点挂载 → Init 完成 → 主程序实际读取”查，尤其留意[共享卷内的相对路径](../pods-workloads/03-Init容器.md)。

## 4. 运行时问题诊断 {/* #运行时问题诊断 */}

### 4.1 应用日志分析 {/* #应用日志分析 */}

```bash
kubectl logs inference-0 -n demo -c prepare --timestamps --tail=40
kubectl logs inference-0 -n demo -c engine --timestamps --tail=40
kubectl logs inference-0 -n demo -c engine --previous --timestamps --tail=40
```

先看状态再选命令。准备进程未退出时，没有 engine 日志是合理的。引擎已重启时，当前实例启动成功也不能解释前一次失败。镜像里没有 shell 不会阻止读取已经采集的标准输出。

### 4.2 容器状态检查 {/* #容器状态检查 */}

```text
02:00:03  prepare    terminated  exitCode=0
02:00:05  engine     started     containerID=c1
02:01:00  kubelet    Unhealthy   Startup probe failed
02:01:05  kubelet    Killing     Container engine failed startup probe
02:01:06  engine     terminated  exitCode=137
02:01:18  engine     running     containerID=c2   restartCount=1
```

假设这些记录都属于 u3。本次有明确的启动探针失败和停止事件；137 本身不能证明 OOM。再看 c1 的日志是否一直在加载、探测路径是否正确、相同版本正常冷启动需要多久。若只有第一条 Unhealthy 而缺少停止事件，就还不能下同样的判断。区分[启动与存活探针](../pods-workloads/09-存活与就绪探针.md)、[整组重启](../pods-workloads/06-Pod生命周期.md)和[内存事件](../pods-workloads/11-节点压力驱逐与OOM辨别.md)。

## 5. 网络连接排障 {/* #网络连接排障 */}

### 5.1 服务配置验证 {/* #服务配置验证 */}

```bash
kubectl get svc inference -n demo -o yaml
kubectl get endpointslices.discovery.k8s.io -n demo \
  -l kubernetes.io/service-name=inference -o json | jq '
  .items[] | {ports,endpoints:[.endpoints[] |
    {addresses,uid:.targetRef.uid,conditions}]}'
```

检查所有分片中的目标 UID、端口和就绪条件，再回查真实 Pod。地址不存在时先查服务选择器、命名空间和实际标签；地址存在但 `ready=false`，继续确认是否正在终止、是否有[辅助容器未就绪](../pods-workloads/05-Sidecar容器.md)或外部就绪门控尚未通过。还要核对 `publishNotReadyAddresses` 是否改变了常规语义。

### 5.2 Ingress 配置检查 {/* #ingress-配置检查 */}

```bash
kubectl get ingress -n demo
kubectl describe ingress inference -n demo
```

核对入口类、域名、路径、后端 Service 名和服务端口。用同一请求 ID 对照入口访问日志和应用日志。入口没有选出上游就返回 503，与选中了某个 Pod、该应用自己返回 503，排查方向不同。只看到状态码不能认定是 Ingress。

### 5.3 网络策略分析 {/* #网络策略分析 */}

```bash
kubectl get networkpolicy -n demo
kubectl get pod inference-0 -n demo --show-labels
```

分别看真实调用端的出站和服务端的入站。先确认网络插件是否实施策略、两端是否被选中；临时测试 Pod 的命名空间与标签可能不同。

### 5.4 网络连通性测试 {/* #网络连通性测试 */}

在已有、授权的调用环境里，从同一来源对比相同请求。下面只访问示例中的只读状态接口，保留相同 Host 和超时；地址、端口以现场为准。

```bash
curl -sS --max-time 3 -H 'Host: inference.demo' -o /dev/null -w '%{http_code}\n' http://10.2.0.8:8080/ready
curl -sS --max-time 3 -H 'Host: inference.demo' -o /dev/null -w '%{http_code}\n' http://inference.demo.svc:80/ready
```

第一条成功只证明一个后端的这一条路径。第二条还包含 DNS 和 Service 后端选择。先核对解析、所选端点和客户端来源，不要从一次直连成功就认定是转发故障。健康端点返回 200 也不等于一次推理能按时完成。

## 6. 高级调试技巧 {/* #高级调试技巧 */}

### 6.1 进入容器调试 {/* #进入容器调试 */}

```bash
kubectl exec -n demo inference-0 -c engine -- sh
```

这会在目标容器启动新进程，需要授权，容器必须仍在运行且有对应程序。镜像无工具、原进程已经退出和节点运行时失联要分别处理；见 [exec、临时容器、调试副本的差别](../commands/04-kubectl-Pod调试与现场取证.md)。

### 6.2 端口转发 {/* #端口转发 */}

```bash
kubectl port-forward -n demo pod/inference-0 18080:8080 --address=127.0.0.1
```

仅在授权后建立临时通道，结束时关闭。它没有走真实客户端的入口和负载均衡路径，不能单独用来验收外部访问。

### 6.3 资源使用监控 {/* #资源使用监控 */}

```bash
kubectl top pod inference-0 -n demo --containers
kubectl top node worker-c
```

这些是近期采样，不是持续记录。Pod 很快退出时可能没有任何样本。看资源压力时要对齐时间窗口、上一个容器的生命周期和节点症状。

## 7. 最佳实践建议 {/* #最佳实践建议 */}

把现场记录成一条能被别人复核的结论。例如：“u3 的 c1 在启动探针失败后被停止，c2 正在重新加载；尚不清楚是模型初始化慢还是探针地址错误。下一步核对实际路径和应用监听日志。” 不要把原因未明的现象直接翻译成扩容或重启。

## 8. 总结 {/* #总结 */}

**问题：** 如果 u3 的 c2 已经 Ready，能否解释另一份副本 u2 为什么没启动？

**答案：** 不能。u2 已有节点，但 prepare 尚未完成。应比较两份副本的准备阶段耗时、输入版本、卷路径和节点事件。若多份异常跟随同一节点，再查[集群与节点诊断](../operations/cluster/08-Kubernetes常见故障分层定位与只读取证.md)。

## 9. 参考资料 {/* #参考文献 */}

[应用调试入口](https://kubernetes.io/docs/tasks/debug/debug-application/) · [调试 Pod](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/) · [ACK Pod 排障](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/pod-troubleshooting-1)
