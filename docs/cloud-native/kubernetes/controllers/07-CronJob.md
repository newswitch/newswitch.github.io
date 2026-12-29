---
title: "CronJob"
sidebar_label: "07. CronJob"
sidebar_position: 7
description: "从 Cron 表达式、时区与错过计划开始，区分 CronJob 创建、Job 执行、Pod 重试和业务结果。"
tags: [Kubernetes, 控制器, 学习路线]
---

# CronJob

每天 02:00 生成一份报表，02:05 仍没有文件。应该查 Cron 表达式，还是查容器日志？先确认哪一次计划产生了哪个 [Job](./06-Job.md)。CronJob 控制器只负责按日历创建 Job，并不在那个时刻直接执行脚本。

## 1. 前提条件 {/* #前提条件 */}

CronJob 自 Kubernetes v1.21 起已成为稳定版本（`batch/v1`），在所有受支持的 Kubernetes 版本中均可直接使用。

## 2. 典型用例 {/* #典型用例 */}

CronJob 适用于多种自动化场景，常见用例如下：

- 按周期创建有限任务，例如每天生成报表、按周归档数据。
- 只需现在执行一次，直接创建 Job；只打算在将来某一天执行一次，需要一次性触发机制。五段式表达式没有年份，指定月和日也会在以后年份再次匹配。

## 3. CronJob 规格说明 {/* #cronjob-规格说明 */}

CronJob 资源定义包含必需字段和可选字段，先从左到右读 `分钟 小时 月内日 月 星期`。`0 2 * * 1-5` 表示周一到周五的 02:00；`*/15 * * * *` 匹配每小时的 00、15、30、45 分，不是上次任务结束后再等 15 分钟。

### 3.1 必需字段 {/* #必需字段 */}

- **`.spec.schedule`**：调度配置，指定任务运行周期，格式遵循 [Cron](https://en.wikipedia.org/wiki/Cron) 语法
- **`.spec.jobTemplate`**：Job 模板，指定需要运行的任务，格式同 [Job](./06-Job.md)

### 3.2 可选字段 {/* #可选字段 */}

- **`.spec.startingDeadlineSeconds`**：相对计划时刻允许晚启动的秒数。错过窗口时控制器可以跳过本次执行，不一定有 Failed 状态的 Job。它不是任务的运行时限；运行时限另看 Job 的 `activeDeadlineSeconds`。未指定时不按此字段截短回看窗口。
- **`.spec.concurrencyPolicy`**：并发策略，指定如何处理 CronJob 创建的 Job 的并发执行：
  - `Allow`（默认）：允许并发运行 Job
  - `Forbid`：发现上一次仍活跃时暂不创建新 Job，之后还要看补调度窗口
  - `Replace`：请求删除当前活跃 Job，创建替代 Job；删除和进程退出并不原子

并发策略仅适用于同一个 CronJob 创建的 Job。不同 CronJob 之间创建的 Job 总是允许并发运行。

- **`.spec.suspend`**：挂起标志，设置为 `true` 时，后续所有执行都会被挂起。对已开始执行的 Job 不起作用。默认值为 `false`
- **`.spec.successfulJobsHistoryLimit`** 和 **`.spec.failedJobsHistoryLimit`**：历史记录限制，指定保留多少个完成和失败的 Job。默认值分别为 `3` 和 `1`，设置为 `0` 表示完成后不保留相关类型的 Job

## 4. 创建 CronJob {/* #创建-cronjob */}

可以通过 YAML 文件或 kubectl 命令创建 CronJob 资源。

### 4.1 使用 YAML 文件 {/* #使用-yaml-文件 */}

下面的 `daily-report` 只输出时间，便于验证触发关系；实际报表程序还要显式选择业务日期和输入快照。假定已有 `demo` 命名空间。注意三个不同的层次：

```yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: daily-report
  namespace: demo
spec:
  schedule: "0 2 * * *"
  timeZone: Asia/Shanghai
  concurrencyPolicy: Forbid
  startingDeadlineSeconds: 600
  jobTemplate:
    spec:
      activeDeadlineSeconds: 900
      backoffLimit: 2
      ttlSecondsAfterFinished: 86400
      template:
        spec:
          restartPolicy: Never
          containers:
            - name: worker
              image: busybox:1.37
              command: ["date", "-u"]
```

最外层控制日历，`jobTemplate.spec` 决定当次 Job 的执行预算，`template.spec` 才是每个 Pod 的进程。更新模板影响以后创建的 Job，不能修复昨天那份实例。

### 4.2 使用 kubectl 命令 {/* #使用-kubectl-命令 */}

```bash
# 在本地生成最小清单，不会自动带上 4.1 的时区、并发和时限
kubectl create cronjob daily-report -n demo --schedule="0 2 * * *" \
  --image=busybox:1.37 --dry-run=client -o yaml -- date -u

# 如果集群里已有 CronJob，读出当前模板，预览一份单独的 Job
kubectl create job report-preview -n demo --from=cronjob/daily-report \
  --dry-run=client -o yaml
```

第二条命令需要读取集群。预览里有 `backoffLimit`，却没有日历和 `concurrencyPolicy`，因为输出是 Job。它既不回放旧模板，也不自动传入漏掉的业务日期。真正补数前要比对镜像、输入、写入键和在途任务。

## 5. 管理 CronJob {/* #管理-cronjob */}

### 5.1 查看 CronJob 状态 {/* #查看-cronjob-状态 */}

```bash
kubectl get cronjob daily-report -n demo -o json | jq '
  {zone:.spec.timeZone, paused:.spec.suspend, active:.status.active,
   scheduled:.status.lastScheduleTime, succeeded:.status.lastSuccessfulTime}'
kubectl describe cronjob daily-report -n demo
```

`lastScheduleTime` 是最近一次成功调度对应的计划时间，`lastSuccessfulTime` 是最近成功完成 Job 的时间。后者可能属于更早的批次；允许并发时甚至会有后创建的 Job 先完成。不能用两者相减求本次耗时。

### 5.2 查看相关 Job 和 Pod {/* #查看相关-job-和-pod */}

```bash
owner=$(kubectl get cronjob daily-report -n demo -o jsonpath='{.metadata.uid}')
kubectl get jobs -n demo -o json | jq -r --arg uid "$owner" '
  .items | sort_by(.metadata.creationTimestamp)[] |
  select(any(.metadata.ownerReferences[]?; .uid==$uid and .controller==true)) |
  [.metadata.name, .metadata.annotations["batch.kubernetes.io/cronjob-scheduled-timestamp"],
   .metadata.creationTimestamp, .status.startTime, .status.completionTime] | @tsv'
```

示意输出（换行展示同一行的五列，均按 UTC）：

```text
daily-report-29728440
2026-07-10T18:00:00Z
2026-07-10T18:01:10Z
2026-07-10T18:03:10Z
2026-07-10T18:07:15Z
```

自 v1.32 起，控制器在**子 Job** 上写入计划时间注解；不是 Pod 环境变量。上海时间 7 月 11 日 02:00 的任务晚了 70 秒才创建。再过 120 秒才有当前的 Job 开始时间，要查挂起和恢复记录，不能直接归因于镜像下载。失败的 Job 不一定有 `completionTime`，终态看 `conditions`。

```bash
kubectl get pods -n demo -l batch.kubernetes.io/job-name=daily-report-29728440 -o wide
```

## 6. CronJob 限制和注意事项 {/* #cronjob-限制和注意事项 */}

### 6.1 调度可靠性 {/* #调度可靠性 */}

[CronJob 控制器](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/)按计划尝试创建 Job。时钟、控制器中断、错过的计划和并发策略都可能影响创建；程序不能假定一定且只执行一次。暂停不是删除，恢复后还要结合错过的时间和启动期限判断是否补跑。

### 6.2 时区处理 {/* #时区处理 */}

未指定时区时，以负责调度的 kube-controller-manager 的本地时区解释表达式。对按业务日期结算的任务，在支持的版本明确设置时区，以下为 spec 片段：

```yaml
schedule: "0 2 * * *"
timeZone: Asia/Shanghai
concurrencyPolicy: Forbid
startingDeadlineSeconds: 600
```

时区只决定日历的解释，不会改变容器的时钟显示。不要把 `TZ=` 或 `CRON_TZ=` 拼进 Kubernetes 的 `schedule` 字段。

如果 02:00 控制器不可用，到 02:12 才恢复，那么当日这次已超过 600 秒的补启动窗口。若 Job 在 02:02 已经被创建，却因为挂载失败到 02:12 才能运行，不能用同一字段解释运行耗时。

### 6.3 Job 管理职责 {/* #job-管理职责 */}

CronJob 追踪其创建的 Job，Job 再负责 Pod 的重试与完成判断。一次业务批次可能对应多个 Pod UID，不能把 Pod 替换误认为计划多触发了一次。

### 6.4 定时触发、任务重试与业务去重

凌晨报表依赖两份输入，处理完成后要发布到外部仓库。单次脚本可由 CronJob 创建 Job；若需要分别跟踪两个输入任务的依赖与重试，也可以采用 [Argo CronWorkflow](https://argo-workflows.readthedocs.io/en/latest/cron-workflows/) 触发 Workflow，再由 DAG 控制前后顺序。这是两种触发入口，不要无意中把同一份计划配两次。

| 问题 | 看哪里 | 它不承诺什么 |
|---|---|---|
| 什么时候启动 | 时区、计划时间、启动期限、暂停与并发策略 | Forbid 不能约束另一个 CronJob 或手工提交的任务 |
| 哪一步能开始 | 工作流的依赖条件、上游结果与输出版本 | 允许执行不等于节点有资源 |
| 谁能重跑 | Job 的退避与失败策略，或工作流的[步骤重试](https://argo-workflows.readthedocs.io/en/latest/retries/) | 失败状态不代表上一次没有写入 |
| 谁保证只发一份 | 业务唯一键、条件写入或事务提交记录 | 删除 Pod 或修改调度策略不能撤销外部操作 |

**问题：** 发布已完成，但回执丢失，下一次重试如何处理？

**答案：** 用业务日期、数据版本与输出类型组成固定提交键，先读提交记录并核对摘要。已经成功且内容一致就复用；不一致则留待核实。多个执行者并发时，最终发布还需唯一约束或条件提交，单独的“先查后写”仍有竞态。

### 6.5 02:00 没触发，02:08 还能补吗

假设每天 02:00 执行，窗口 600 秒。昨天的任务还在运行，今天 02:00 因 `Forbid` 没有新 Job。如果 02:08 控制器再次检查，旧 Job 已结束，本次仍可能被补建；若直到 02:12 才满足条件，则已经错过。把并发策略改为 `Replace` 也不会撤销旧进程已写的文件。

再换成每分钟一次，最后一次调度为 00:00，控制器在 02:03:20 恢复：

| 配置 | 回看区间 | 判断 |
|---|---|---|
| 未设期限 | 00:01 至 02:03，共 123 次 | 按 Kubernetes v1.38 文档，超过 100 次会有 `TooManyMissedTimes` 警告，仍尝试最近一次，而非重放 123 次 |
| 期限 600 秒 | 从 01:53:20 回看，匹配 01:54 至 02:03 | 最近一次仍为 02:03，窗口内有十次不代表会连建十个 Job |
| 期限 5 秒 | 最近一次已经过去 20 秒 | 已过期；即使平时控制器约每 10 秒检查一次，这样的短窗口也有漏跑风险 |

以上假设没有其他并发和准入限制。老版本要对照对应版本的控制器行为。`suspend: true` 期间的计划也会计入错过的次数，恢复前先列出业务缺口。若每天必须有一份结果，应按业务日历对账，不能依赖恢复后的第一次调度补齐全部历史。

### 6.6 为什么历史上限为三份却只看见一份

每天一个成功 Job，默认最多留三份；如果同时按 §4.1 设置了 24 小时 TTL，前天的实例早已具备清理条件。前者按同类记录数量，后者按每个 Job 的终态时间计时。控制器异步清理，数量不是保底值，TTL 也不是精确删除时刻。用[批任务时间线](./12-批任务从触发到结果提交.md)区分未创建、被清理和已发布。

## 7. 删除 CronJob {/* #删除-cronjob */}

### 7.1 删除 CronJob 资源 {/* #删除-cronjob-资源 */}

默认的后台级联删除通常会沿 CronJob → Job → Pod 处理依赖，不保证同时消失。若只是停止未来调度，先区分暂停和删除；若明确使用孤立策略保留 Job，原 Job 仍可能继续工作。

### 7.2 清理相关资源 {/* #清理相关资源 */}

先记下当前 CronJob 的 UID，再核对 Job 的所有者。对象已经删除时用留存记录里的原 UID，不能取刚刚重建的同名对象替代。

```bash
kubectl get cronjob daily-report -n demo -o jsonpath='{.metadata.uid}{"\n"}'
kubectl get jobs -n demo -o json | jq --arg owner '替换为所查UID' '
  .items[] | select(any(.metadata.ownerReferences[]?; .kind=="CronJob" and .uid==$owner))
  | {name:.metadata.name,active:.status.active,conditions:.status.conditions}'
```

### 7.3 历史保留与清理范围 {/* #批量清理脚本 */}

优先设置成功和失败的历史保留数量，按需要为 Job 模板配置 `ttlSecondsAfterFinished`。两种机制都可能触发清理，应提前持久化日志和提交记录。孤立后引用可能已被移除，不能只按名称前缀批量处理。

## 8. 最佳实践 {/* #最佳实践 */}

- 为 Job 模板中的容器设置适当的资源请求和限制
- 合理设置 `restartPolicy` 和 `backoffLimit`，配置重试策略
- 监控 CronJob 的执行状态和失败情况，及时告警
- 确保容器日志能够被适当收集和保存
- 保证 Job 执行幂等，避免重复执行造成问题
- 定期清理历史 Job，避免资源累积

### 8.1 节点失联后，谁负责补，补的是哪个身份

假设 10:00 节点 A 与控制面失联，但原进程可能仍能访问数据库。控制器看见的是对象和心跳，不是机房里的电源开关。

| 期望由谁维护 | 会补什么 | 不能据此作的承诺 |
|---|---|---|
| Deployment / RS | 让符合模板的副本数收敛，替补有新 UID | 原地址、内存和连接不变 |
| [StatefulSet](./03-StatefulSet.md) | 序号对应稳定身份，通常复用原 PVC | 强删同名 Pod 不等于旧写入者断电；卷可跨区挂载也需另证 |
| [DaemonSet](./04-DaemonSet.md) | 在每个合格节点维持实例 | A 上少一个，不会在已满足的 B 上再补一个；还要看容忍与节点选择 |
| [Job](./06-Job.md) | 按完成数、索引、失败策略和重试预算补工作 | 业务副作用恰好一次 |
| CronJob | 在合适的计划时刻创建 Job，之后由 Job 管 Pod | 每个时间点一定发生、上一轮的写入一定停止 |

10:01 计划再次到来，若上一轮 Job 仍被视作活跃，`Forbid` 会跳过这次并发启动；`Replace` 发起替换不代表旧进程已不能访问数据库。管理机用 `kubectl get jobs,pods -o yaml` 比较 owner UID、计划时间、完成索引和终止状态。结算任务按业务日期与分片做唯一提交；有排他写要求时另外做存储侧隔离。

**换一台 Windows 节点能不能接走它？** [混合集群](../operations/cluster/13-Windows与Linux混合集群.md) 中控制器语义仍在，但要重新检查镜像与宿主版本、节点选择、污点、CNI 和 CSI 的平台支持。Linux 的特权 DaemonSet、cgroup 路径、seccomp 或 shell 探针不能靠修改 `spec.os.name` 迁过去。

## 9. 总结 {/* #总结 */}

按顺序回答三个问题：日历应触发几次，实际有哪些 Job UID，业务提交表中还有哪些日期缺失？三份清单的差异，才决定接下来查控制器、查执行失败，还是补数据。

参考：[CronJob 语义与限制](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/) · [CronJob API](https://kubernetes.io/docs/reference/kubernetes-api/batch/cron-job-v1/) · [生成单次 Job](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_create/kubectl_create_job/)。
