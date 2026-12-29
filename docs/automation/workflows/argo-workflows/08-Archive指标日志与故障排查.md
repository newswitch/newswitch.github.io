---
title: "Argo Workflows Archive、指标、日志与故障排查"
sidebar_label: "08. 可观测、归档与排障"
sidebar_position: 8
description: "建立 Workflow Archive、指标、日志、容量与从控制面到 Pod 和 Artifact 的分层故障排查方法。"
tags: [Argo Workflows, Archive, Prometheus, 日志, 故障排查]
---

# Argo Workflows Archive、指标、日志与故障排查

## 1. 三类证据

| 证据 | 保存什么 | 生命周期 |
| --- | --- | --- |
| Workflow 对象 | 当前 Spec、Status、节点图 | 受 TTL/集群清理控制 |
| Archive 数据库 | 历史元数据和查询索引 | 独立保留与备份 |
| Pod 日志/Artifact | 执行输出和业务制品 | 日志平台/对象存储策略 |

Archive 不会自动备份 Artifact，Workflow TTL 也不会自动清理所有外部对象。

## 2. 关键指标

- Workflow 提交、成功、失败、Error 和耗时分布；
- 队列等待、Pod Pending、运行时间和重试次数；
- Controller Queue 深度、处理延迟、API 错误和内存；
- 活跃 Workflow/节点数、Workflow 对象大小；
- Artifact 上传下载成功率、吞吐和延迟；
- 按团队/模板/GPU 类型的资源与成本。

业务指标要区分排队、数据准备、计算和落盘，否则“总耗时变慢”无法定位。

## 3. 故障分层

```text
Workflow 未推进
├── Spec/模板/参数校验
├── Controller队列/API权限/容量
├── Pod未创建或调度Pending
├── 镜像、Secret、网络、容器运行失败
├── 主程序业务失败/超时/OOM
├── Executor输出或Artifact失败
└── 下游依赖、锁、退出处理失败
```

## 4. 排查步骤

1. 记录 Workflow UID、Namespace、模板版本和时间。
2. 查看 Workflow Node 状态、Message 和 Events。
3. 确认是否生成 Pod，再查看 Pod Events 与各容器状态。
4. 分别读取主容器、Wait/Executor 和 Init 日志。
5. 检查 ServiceAccount/RBAC、对象存储、Secret 和网络。
6. 对比同模板最近成功运行的输入、镜像 Digest 和节点。

### 4.1 界面停在 Running，怎样找到真正的失败尝试

以 `batch` 中一次报表任务为例。使用实际 Workflow 名称，先从运行图定位节点，再看它是否真的对应一个 Pod。DAG、循环和重试父节点可能只有逻辑状态。

```bash
wf=report-01
argo get "$wf" -n batch
kubectl get workflows.argoproj.io "$wf" -n batch -o json | jq '
  {uid:.metadata.uid, phase:.status.phase,
   compressed:(.status.compressedNodes != null),
   offload:.status.offloadNodeStatusVersion,
   nodes:[.status.nodes[]? |
     {id,displayName,type,phase,message,startedAt,finishedAt}]}'
kubectl get pods -n batch -l "workflows.argoproj.io/workflow=$wf" -o wide
```

```text
map(2)       Retry   Running
map(2)(0)    Pod     Failed     exit code 75
map(2)(1)    Pod     Pending    ...
```

以上为简化示意。失败的是第一次尝试，重试父节点还在等第二次。先在实际 Pod 上确认节点标识和属主，查 Pending 的事件，再回读第一次尝试的日志。不能只搜索 Workflow 的最终阶段。

```bash
kubectl describe pod report-worker-abc -n batch
kubectl logs report-worker-abc -n batch -c main --timestamps
kubectl logs report-worker-abc -n batch -c wait --timestamps
```

示例 Pod 名需替换。若 `main` 成功而 `wait` 失败，查制品写入与任务结果回传，不要先认定计算必须重做。若 API 中 `nodes` 为空，检查是否出现 [压缩或节点状态卸载](https://argo-workflows.readthedocs.io/en/latest/offloading-large-workflows/)；通过配置好相应后端的 Argo Server 查询。运行中状态卸载和终态归档解决不同问题。

## 5. 容量与保留

估算每日 Workflow/节点/日志/Artifact 数量、平均大小和保留期。对高基数标签、超大 Status、海量小 Workflow 和长时间日志建立限制。归档数据库慢可能反向影响查询甚至控制面，应独立监控连接池和索引。

### 5.1 昨晚的任务还能查到，为什么打不开日志

假设集群保存 Workflow 历史 30 天，终态 Pod 一小时后回收，日志后端保留七天，模型产物保留九十天。第十天能查到任务耗时、能下载模型、却看不到标准输出，是符合这组配置的结果。延长 Workflow 历史并不会让已经过期的日志重新出现。

```bash
kubectl get workflow report-01 -n batch -o json |
  jq '{uid:.metadata.uid,phase:.status.phase,finished:.status.finishedAt,ttl:.spec.ttlStrategy,podGC:.spec.podGC}'
kubectl get pods -n batch -l workflows.argoproj.io/workflow=report-01
```

这些命令只适用于在线对象。若 Workflow 已被回收，改用归档中的 UID 和执行时间查对应的日志、容器与制品路径。区分四种结果：当时没有采集、已经采集但查询键错误、记录过期、当前身份无权读取。

[托管工作流的日志说明](https://help.aliyun.com/zh/ack/ack-argo-workflow-cluster/user-guide/configure-log-service)还列出一个实现差异：在该文档的配置中，启用指定的 OSS 制品仓库并设置 `archiveLogs: true` 时，SLS 收集不生效。这不是所有开源 Argo 集群的通用行为。迁移时分别记录工作流元数据、日志和制品的实际去向、保留期限和读取身份。

**问题：** 第二天需要复盘失败步骤，必须让所有已完成 Pod 保存两天吗？

**答案：** 不需要。先验证 Pod 清理后仍能从独立存储按 Workflow UID、节点、重试次序和容器找到完整日志，核对最后几行是否赶在回收前送达。若仍依赖本机日志，就要先补采集路径，而不是只调整历史数据库。

### 5.2 恢复归档库后，还能重现那次结果吗

按 [ACK 持久化示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/persist-workflows)，控制器将工作流记录存到数据库。`archive: true` 负责打开归档，`archiveTTL: 30d` 描述这份示例的归档保留期。它与 Workflow 的 `ttlStrategy` 不是同一个字段。迁到自建环境时，至少用同一 UID 对照以下三份证据：

1. 在归档中查到模板、阶段和结束时间，确认不是一个同名的新 Workflow。
2. 在日志后端按原时间范围、Pod 和容器找出那次失败尝试。仅有归档行不能恢复未采集的标准输出。
3. 用清单里的版本、路径和摘要校验输入与制品。若对象路径已经被覆盖，恢复元数据不能把原内容变回来。

[argo retry](https://argo-workflows.readthedocs.io/en/latest/cli/argo_retry/) 默认针对原有失败 Workflow 的失败步骤，保留该对象；[argo resubmit](https://argo-workflows.readthedocs.io/en/latest/cli/argo_resubmit/) 是另一次提交。不要假设仅剩归档的记录还能直接按在线对象操作。重新提交前要核对模板是否漂移、成功步骤能否复用、业务是否已发布。

## 6. Runbook 输出

每类告警给出影响、快速判断、证据命令、止损、恢复验证和升级联系人。不要让“重新提交 Workflow”成为默认操作，它可能重复外部副作用。

## 7. 任务并发没跑满，旧任务的日志也没了

设 DAG 有 20 个同时满足依赖的分支，每个分支仅产生一个 Pod。工作流并行上限 8，当前可用配额只够 6 个，而目标虚拟节点对应的子网只剩 4 个实例地址。假设一个实例独占一个地址且没有其他限制，**最多有 4 个能同时获得地址**。控制器已创建的等待对象也可能占并发位，不能把 `parallelism` 当成完成速率。参见 [并行容量](./07-资源调度GPU与并行容量.md)。

```bash
argo get batch-42 -n jobs
kubectl get pods -n jobs -l workflows.argoproj.io/workflow=batch-42 -o wide
kubectl get events -n jobs --sort-by=.metadata.creationTimestamp
```

在已配置访问的管理机上先找“无节点记录、已建 Pod、已绑定、实例就绪、命令执行”中的最后一步。ACK Argo 工作流集群与 ACK Serverless 是不同交付方式；上述算例适用于确实把任务交给虚拟节点的架构，不代表二者必然相连。[虚拟节点](../../../cloud-native/serverless-edge/serverless/07-Virtual-Kubelet与虚拟节点.md) 接受绑定后还要等待供应与卷接入。ECI 相关限制下不能依赖宿主目录、主机网络、特权容器和每节点 DaemonSet；若任务依赖本地采集器，需换成受支持的日志路径或边车。

工作流结束后分三张清单查：归档数据库存工作流状态，日志系统存标准输出，制品仓库存文件。ACK 的 SLS 采集若已启用且记录未过期，Pod 删后仍可能按工作流查日志；工作流本身也删除后，已持久化的记录可按支持的下载入口或直接到日志服务追查。按 Workflow UID、节点、重试序号和时间查，不能只搜同名任务。**无记录不等于没执行**：还要排除采集启动太晚、过滤错、保留到期和查询权限。
