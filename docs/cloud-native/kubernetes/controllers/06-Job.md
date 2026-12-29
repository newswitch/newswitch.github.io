---
title: "Job"
sidebar_label: "06. Job"
sidebar_position: 6
description: "Job 是 Kubernetes 中用于批处理任务的控制器，负责管理一次性任务的执行，确保指定数量的 Pod 成功完成后结束。支持并行执行、失败重试和超时控制等特性。"
tags: [Kubernetes, 控制器, 学习路线]
---

# Job

> Job 以完成条件为目标。Pod 可以重试，业务写入必须能识别重复执行。

Job 适合有结束条件的批处理任务。完成后默认保留 Job 及其关联记录，直到显式清理、TTL 到期或上级控制器按历史策略回收。

## 1. Job 工作原理 {/* #job-工作原理 */}

Job 控制器会持续监控 Pod 的状态，直到指定数量的 Pod 成功完成。与长期运行的服务不同，Job 适用于以下场景：

- 数据处理和分析任务
- 批量计算作业
- 数据库迁移
- 定期清理任务

## 2. Job 规范配置 {/* #job-规范配置 */}

在实际使用中，合理配置 Job 资源对于任务的可靠性和资源利用率至关重要。

### 2.1 基本配置项 {/* #基本配置项 */}

- **spec.template**：Pod 模板，格式与 Pod 规范相同
- **restartPolicy**：仅支持 `Never` 或 `OnFailure`
- **spec.completions**：固定完成次数；和 parallelism 都未指定时两者默认 1。只显式设置 parallelism 而省略 completions，可采用工作队列语义。
- **spec.parallelism**：指定并行运行的 Pod 目标数量，默认为 1
- **spec.backoffLimit**：全局失败重试预算，一般默认 6；配置了 `backoffLimitPerIndex` 时，全局默认改为 2147483647，另按索引计算失败。
- **spec.activeDeadlineSeconds**：指定 Job 的最大运行时间，超时后终止
- **spec.ttlSecondsAfterFinished**：指定 Job 完成后的保留时间

### 2.2 完整示例 {/* #完整示例 */}

以下 YAML 示例展示了一个典型 Job 的配置方式：

```yaml
apiVersion: batch/v1
kind: Job
metadata:
  name: pi-calculation
  labels:
    app: pi-job
spec:
  completions: 3
  parallelism: 2
  backoffLimit: 4
  ttlSecondsAfterFinished: 300
  template:
    metadata:
      labels:
        app: pi-job
    spec:
      containers:
      - name: pi
        image: perl:5.34
        command: ["perl", "-Mbignum=bpi", "-wle", "print bpi(2000)"]
        resources:
          limits:
            cpu: 100m
            memory: 128Mi
          requests:
            cpu: 50m
            memory: 64Mi
      restartPolicy: Never
```

创建和查看 Job 的常用命令如下：

```bash
# 创建 Job
kubectl apply -f pi-job.yaml

# 查看 Job 状态
kubectl get jobs

# 查看 Pod 状态
kubectl get pods -l app=pi-job

# 查看日志
kubectl logs -l app=pi-job
```

## 3. Job 执行模式 {/* #job-执行模式 */}

Kubernetes Job 支持多种执行模式，满足不同批处理需求。

### 3.1 单次执行模式 {/* #单次执行模式 */}

- `completions: 1`, `parallelism: 1`
- 适用于单个任务的简单执行

### 3.2 并行执行模式 {/* #并行执行模式 */}

- `completions: N`, `parallelism: M`
- M 是并行目标，剩余任务数、调度容量和失败退避都会影响实际并发。

### 3.3 工作队列模式 {/* #工作队列模式 */}

- 不设置 `completions`，设置 `parallelism: N`
- 控制器不读取业务队列。当任一 Pod 成功结束后，控制器不再为该模式发起新的工作 Pod，待其余 Pod 结束后判断完成。消费者只应在满足业务退出协议后成功退出，短暂空队列不等于生产者已经结束。

### 3.4 同样有 12 份输入，为什么不能只改并发数

§2.2 里同一个 π 算了三次。`completions: 3` 只要求成功三次，没有给进程分配三份不同的数据。要先决定谁负责分工，再选并发。

| 方案 | 如何认领 12 份输入 | 什么算完成 | 代价 |
|---|---|---|---|
| [展开为多个 Job](https://kubernetes.io/docs/tasks/job/parallel-processing-expansion/) | 提交端为每份输入渲染一份带参数的 Job | 外部汇总 12 个 Job 及结果 | 可分别给资源、重试和权限；对象更多，要另管整体并发 |
| [Indexed Job](https://kubernetes.io/docs/tasks/job/indexed-parallel-processing-static/) | 一个 Job，索引 0–11 映射到冻结清单的 12 行 | 默认每个索引至少成功一次 | 无需队列，但最大分片可能拖慢全批 |
| [粗粒度队列](https://kubernetes.io/docs/tasks/job/coarse-parallel-processing-work-queue/) | 固定 12 次完成，每个成功 Pod 处理一个条目 | 成功次数达到 12 | 每项都付启动开销，成功数不证明条目各不相同 |
| [细粒度队列](https://kubernetes.io/docs/tasks/job/fine-parallel-processing-work-queue/) | 省略完成数，4 个消费者各自循环领取 | 应用先判断全局结束，再按 §3.3 退出 | 可摊薄启动成本，要处理租约、重投和退出协议 |

例如用 4 个并发处理同一快照，下面为 Job 的 `spec` 片段，只演示读取索引：

```yaml
completionMode: Indexed
completions: 12
parallelism: 4
template:
  spec:
    restartPolicy: Never
    containers:
      - name: worker
        image: busybox:1.37
        command: ["sh", "-c", "echo snapshot=v7 shard=$JOB_COMPLETION_INDEX"]
```

索引 5 的新 Pod 仍读第 6 行。若它每次启动都重新列举一个持续变化的对象存储目录，插入一个文件就可能让同一索引指向不同输入。固定的是索引，不是目录内容。给分片清单一个不可变版本才能让重试重现原工作。

### 3.5 队列深度为零，为什么还差两份

12 条消息，10 条结果已提交，另 2 条已被领取但还没确认。此时若空闲消费者看到可领取数为零就成功退出，控制器可能不再补充消费者；最后两台一旦失败，即使消息租约到期也可能没人接手。

结束判断至少要联合检查：生产端已封账、没有可领取或在途项、预期结果逐项可核对。不同队列的延迟重投和死信还要单独计算。若协议不能给出可靠的结束信号，可由独立协调器核对结果，或使用固定清单。一直有新数据的常驻消费者更接近 Deployment。

## 4. 最佳实践 {/* #最佳实践 */}

在生产环境中，建议遵循以下最佳实践以提升 Job 的可靠性和可维护性。

### 4.1 资源管理 {/* #资源管理 */}

- 为 Job Pod 设置资源限制和请求
- 使用 `ttlSecondsAfterFinished` 自动清理完成的 Job
- 合理设置 `backoffLimit` 避免无限重试

### 4.2 错误处理 {/* #错误处理 */}

- 选择合适的 `restartPolicy`
- 设置 `activeDeadlineSeconds` 避免任务无限运行
- 在应用代码中实现幂等性

### 4.3 监控和日志 {/* #监控和日志 */}

- 使用标签选择器管理相关 Pod
- 配置日志收集确保任务输出可追溯
- 监控 Job 的完成状态和执行时间

### 4.4 三个分片只坏了一个，为什么整个 Job 失败

下面是[索引作业](https://kubernetes.io/docs/concepts/workloads/controllers/job/)的 spec 字段示意，省略了镜像等必填内容。假设应用约定退出码 42 表示输入损坏，重跑同一输入没有意义。

```yaml
spec:
  completionMode: Indexed
  completions: 3
  parallelism: 2
  backoffLimitPerIndex: 1
  ttlSecondsAfterFinished: 3600
  podFailurePolicy:
    rules:
      - action: FailIndex
        onExitCodes:
          containerName: worker
          operator: In
          values: [42]
  template:
    spec:
      restartPolicy: Never
      # 省略 containers，其中业务容器命名为 worker
```

- 索引 0 一次成功。索引 1 首次异常退出且未命中规则，计一次失败，还能再尝试一次。若第二次成功，该索引完成。
- 索引 2 返回 42，命中 FailIndex，直接将这个索引标为失败。没有设置提前成功策略时，其他索引即使全部完成，作业最终仍失败。
- `parallelism` 限制并发，不代表哪两个索引一定先跑。每索引重试上限也不等于每个容器的 restartCount。检查目标版本是否支持这些字段，另核对全局重试、失败索引数和运行时限。

```bash
kubectl get job shards -n demo -o custom-columns='SUCCESS:.status.completedIndexes,FAILED:.status.failedIndexes,ACTIVE:.status.active'
kubectl get pod -n demo -l batch.kubernetes.io/job-name=shards -o wide
```

预期最终成功集合为 0、1，失败集合为 2；控制器可能用区间编码。TTL 从作业结束后计算，清理是异步的，应在清理前保留失败索引、退出原因和输出清单。

**问题：** 业务已写入结果，进程还没报告成功就失联，补跑会重复写吗？

**答案：** 可能。固定分片用业务批次、输入版本和索引作为提交键，写临时结果后以条件提交发布。共享工作队列模式则按消息 ID 去重，提交结果后再确认消费。两种模式都不应让新 Pod UID 成为业务结果的唯一标识。

### 4.5 失败已经确定，为什么仍有进程在写

以启用默认相关特性的 Kubernetes v1.31 及以后内置 Job 控制器为例。某个 Pod 命中 FailJob 规则时，判定失败和所有 Pod 都已结束是两个时刻：

```text
10:00:00   FailureTarget=True   开始终止其余 Pod
10:00:05   另一个 Pod 正在退出，可能还在提交最后一批数据
10:00:25   Failed=True          控制器观察到该 Job 的 Pod 均已终止
```

```bash
kubectl get job pi-calculation -o json |
  jq '{uid:.metadata.uid,active:.status.active,done:.status.succeeded,
       failedPods:.status.failed,conditions:[.status.conditions[]? | [.type,.status,.reason]]}'
kubectl get pods -l batch.kubernetes.io/job-name=pi-calculation -o wide
```

`status.failed` 是失败 Pod 计数，不等于 Job 终态 Failed；一次失败仍可能被重试弥补。成功一侧也可能先看到 SuccessCriteriaMet，再看到 Complete。只查 Pod 列表还要按 owner UID 排除同名旧作业。

**问题：** 一看到 FailureTarget 就启动下一批，会怎样？

**答案：** 新旧任务可能同时占用 GPU、锁或写入目标。提前补跑能缩短等待，但必须有容量余量与并发写入保护；独占任务先核实旧写入权已失效。终态也不能代替外部事务提交凭证。对照 [Job API](https://kubernetes.io/docs/reference/kubernetes-api/batch/job-v1/) 和[等待命令](../commands/06-kubectl权限指标等待与原始API.md)。

### 4.6 谁在重试，谁来决定停止

先找 Pod UID，再看主容器的退出状态。`OnFailure` 可由 kubelet 在原 Pod 里重启容器，`restartCount` 增加；`Never` 下，业务容器失败且 Pod 进入失败终态后，通常由 Job 控制器决定是否新建另一个 Pod。前者可查 `kubectl logs --previous`，后者要找旧 Pod 的名字。`OnFailure` 下，仍处于 Pending 或 Running 的 Pod 内重启次数也参与 Job 退避上限判断。

在 §4.4 的 `podFailurePolicy.rules` 里按顺序放入以下规则（要求 `restartPolicy: Never`）：

```yaml
- action: FailIndex
  onExitCodes:
    containerName: worker
    operator: In
    values: [42]
- action: Ignore
  onPodConditions:
    - type: DisruptionTarget
- action: FailJob
  onExitCodes:
    containerName: worker
    operator: In
    values: [43]
```

控制器对失败终态的 Pod **从上到下取第一条匹配规则**。这里约定 42 是单片损坏，43 是全局配置错误。`FailIndex` 需要逐索引退避；`Ignore` 表示该次中断不消耗失败预算，仍需要重建工作，并非把它计为成功。其余按默认 `Count` 处理。

**如果同时出现 43 和中断条件呢？** 上述顺序先命中 `Ignore`，错误会被暂时掩盖。若 43 必须立即停止全批，应把它移到中断规则前。退出码含义要和应用约定，不要按数字猜测故障。

```bash
kubectl get pods -n demo -l batch.kubernetes.io/job-name=shards -o json | jq '
  .items[] | {uid:.metadata.uid, phase:.status.phase,
  disruption:[.status.conditions[]? | select(.type=="DisruptionTarget")],
  worker:[.status.containerStatuses[]? | select(.name=="worker") |
  {restartCount, current:.state.terminated, previous:.lastState.terminated}]}'
```

还要区分“何时补位”和“如何算失败”。在支持 `podReplacementPolicy` 的版本，未设失败策略时默认 `TerminatingOrFailed`，旧 Pod 有删除时间戳就可能补位，短暂占用超过并行目标。配置了 `podFailurePolicy` 时只支持并默认 `Failed`，等旧 Pod 进入失败终态再替换。后者减少重叠，但长退出期也会延长等待。

### 4.7 成功两个分片，能否提前结束

对 6 个独立候选解，只要求高质量组 0、2、3 中任意两个成功，可在 Indexed Job 中设置：

```yaml
successPolicy:
  rules:
    - succeededIndexes: "0,2-3"
      succeededCount: 2
```

假设成功顺序是 1、3、4、0。前三次成功只有 3 落入集合，直到 0 成功才满足规则。控制器会终止剩余工作；如果同时满足终止性失败策略，失败优先。这里的成功只代表进程按约定退出，质量检查必须在退出前完成。对每天缺一片就算错账的报表，不能用提前成功掩盖缺失。

### 4.8 挂起不是进程暂停，TTL 不是执行时限

```text
02:00   Job 创建，suspend=true；暂无工作 Pod
02:10   恢复，activeDeadlineSeconds=600 开始计时
02:16   再次挂起，控制器开始终止活跃 Pod
02:20   恢复，startTime 重设，重新计算 600 秒
02:30   假如仍未完成且没有再次挂起，触及期限，开始终止
02:31   假如此时才写入 Failed，TTL 300 秒从这里计算
02:36   具备清理条件；并不承诺恰好此刻删除完毕
```

Job 的时限包含恢复后等待节点、拉镜像和失败退避的时间。达到期限即使还剩重试预算也会停止。挂起期间能否看到旧的 `status.startTime` 与版本和特性门控有关；恢复时重设，不是继续使用剩下的 240 秒。若要求从计划时间起 20 分钟内交付，应独立记录绝对截止时间，不能只靠这个可重置的计时器。

挂起运行中的 Job 会终止活跃 Pod，并按终止宽限期处理。能否恢复进度取决于程序有没有保存检查点。[完成后清理控制器](https://kubernetes.io/docs/concepts/workloads/controllers/ttlafterfinished/)针对成功或失败的 Job 及其依赖执行级联清理；终结器和控制器延迟会影响实际删除时间。TTL 不是日志归档。完整对照见[批任务从触发到结果提交](./12-批任务从触发到结果提交.md)。

## 5. 与 Bare Pod 的对比 {/* #与-bare-pod-的对比 */}

下表对比了 Bare Pod（裸 Pod）与 Job 控制器的主要区别，帮助理解为何推荐使用 Job 管理一次性任务。

| 特性           | Bare Pod             | Job                      |
|----------------|---------------------|--------------------------|
| 节点故障恢复   | ❌ 不会重新调度      | 按失败预算和替换策略处理         |
| 失败重试       | 容器可按重启策略重启；无控制器补建 Pod      | 受策略和期限约束           |
| 并行执行       | ❌ 需要手动管理      | ✅ 内置并行控制           |
| 完成状态跟踪   | ❌ 需要外部监控      | ✅ 自动状态管理           |

因此，即使应用只需要运行一个 Pod，也推荐使用 Job 而不是 Bare Pod。

## 6. 总结 {/* #总结 */}

Job 控制器为 Kubernetes 提供了强大的批处理能力，支持任务的自动调度、重试、并行和清理。通过合理配置和最佳实践，可以显著提升批处理任务的可靠性和资源利用率。建议在所有一次性任务场景下优先使用 Job 控制器，避免直接使用 Bare Pod。

## 7. 参考资料 {/* #参考文献 */}

- [Job 官方文档 - kubernetes.io](https://kubernetes.io/docs/concepts/workloads/controllers/job/)
- [按错误分类处理失败 Pod](https://kubernetes.io/docs/tasks/job/pod-failure-policy/)
