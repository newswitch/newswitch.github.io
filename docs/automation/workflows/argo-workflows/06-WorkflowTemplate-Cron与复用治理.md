---
title: "Argo WorkflowTemplate、Cron 与复用治理"
sidebar_label: "06. 模板、Cron 与治理"
sidebar_position: 6
description: "用 WorkflowTemplate、ClusterWorkflowTemplate、CronWorkflow、模板版本和策略构建平台化工作流。"
tags: [Argo Workflows, WorkflowTemplate, CronWorkflow, 治理, 平台工程]
---

# Argo WorkflowTemplate、Cron 与复用治理

## 1. 三种复用对象

| 对象 | 范围 | 适用场景 |
| --- | --- | --- |
| WorkflowTemplate | Namespace | 团队内部模板 |
| ClusterWorkflowTemplate | 集群 | 平台共享能力，权限更敏感 |
| CronWorkflow | 定时创建 Workflow | 周期任务和数据处理 |

模板是 API 合约，不是复制粘贴片段。输入类型、默认值、输出、错误语义、资源上限和版本兼容都要稳定。

## 2. 分层设计

```text
平台原子模板：安全容器、Artifact、通知、通用训练/扫描
→ 团队流程模板：组合业务 DAG
→ Workflow：只提供版本化参数和运行上下文
```

平台模板不应获得所有租户 Secret；调用方身份和目标资源仍需最小权限。

## 3. 版本管理

模板 YAML 进入 Git，使用语义版本或不可变提交引用。先在测试 Namespace 运行契约测试，再逐步升级调用方。直接修改共享模板可能让重提的历史 Workflow 行为变化。

保存渲染后的最终 Spec、模板版本和镜像 Digest，以便重现运行。

## 4. CronWorkflow

周期任务必须考虑：时区、夏令时、错过调度、并发策略、截止时间、暂停和重复执行。任务自身仍要按业务窗口幂等；Cron 控制器“只创建一次”不能证明外部操作只发生一次。

### 4.1 Argo 4.x 不再接受旧的单数 schedule

4.0 移除了此前弃用的 CronWorkflow `schedule` 字段，现行模板使用 `schedules` 列表。
例如同一天内两个执行窗口，可以在 `spec` 中表达为：

```yaml
spec:
  schedules:
    - "0 2 * * *"
    - "0 14 * * *"
  timezone: Asia/Shanghai
  concurrencyPolicy: Forbid
```

这只是 Cron 部分，不是完整可提交资源；仍需 `workflowSpec` 或对应模板引用。
旧 Python SDK 也已从项目移除，官方推荐 Hera；升级控制器不等于旧 SDK 自动获得新字段支持。
应检查最终生成的 YAML，而不仅看 Python 调用是否成功。
[4.0 移除项](https://github.com/argoproj/argo-workflows/blob/v4.1.7/docs/upgrading.md#upgrading-to-v40)。

### 4.2 把每日 02:00 的 CronJob 改成 CronWorkflow

原来只运行一个容器，现在要在成功提取两份数据后汇总。假设已在 `batch` 中发布了名为 `report-v3` 的 WorkflowTemplate，内含入口及执行身份。下面按 Argo Workflows 4.1 的资源结构示意：

```yaml
apiVersion: argoproj.io/v1alpha1
kind: CronWorkflow
metadata:
  name: daily-report
  namespace: batch
spec:
  schedules: ["0 2 * * *"]
  timezone: Asia/Shanghai
  concurrencyPolicy: Forbid
  startingDeadlineSeconds: 600
  workflowSpec:
    workflowTemplateRef:
      name: report-v3
```

| 要核对的维度 | Kubernetes CronJob | Argo CronWorkflow |
|---|---|---|
| 从日历生成什么 | `jobTemplate` → Job | `workflowSpec` → Workflow |
| 日历与时区 | `schedule`、`timeZone` | 非空 `schedules`、`timezone` |
| 错过计划的宽限 | 不设置时不按该字段截短回看范围 | 默认 0，不为控制器中断提供额外补跑宽限 |
| 重试发生在哪里 | Job 的 Pod 和索引预算 | 具体模板的 `retryStrategy` |

假设日历控制器在 02:00 不可用，02:08 恢复，最近一次计划距今 480 秒，仍在 600 秒内；到 02:12 则已过期。按 [CronWorkflow 恢复规则](https://github.com/argoproj/argo-workflows/blob/v4.1.7/docs/cron-workflows.md)，多次漏触发也不能当作自动逐次回填。检查 `suspend`、并发策略、`when` 是否允许本次运行、`stopStrategy.expression` 是否已要求停止后续调度。使用夏令时区还要考虑某个当地时刻不存在或出现两次。

迁移当晚先核对旧入口的在途任务。两个控制器各自的 `Forbid` 不能相互排斥；不管哪条路径，都要把原业务日期和输入快照交给[同一提交协议](../../../cloud-native/kubernetes/controllers/12-批任务从触发到结果提交.md)。

## 5. 治理门禁

- 镜像只来自受信 Harbor 并按 Digest；
- CPU/内存/GPU 请求与上限合法；
- 禁止特权、HostPath、HostNetwork 和任意 ServiceAccount；
- 并行度、重试、TTL 和 Artifact 生命周期有上限；
- Secret 从 Vault/Workload Identity 获取；
- 模板发布有 Owner、变更记录和弃用窗口。
