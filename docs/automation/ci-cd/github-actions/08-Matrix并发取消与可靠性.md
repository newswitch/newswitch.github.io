---
title: "GitHub Actions Matrix、并发、取消与可靠性"
sidebar_label: "08. Matrix、并发与可靠性"
sidebar_position: 8
description: "控制 Matrix 组合、Job DAG、并发组、超时、取消、有限重试和外部副作用，避免流水线放大故障。"
tags: [GitHub Actions, Matrix, Concurrency, Retry, 可靠性]
---

# GitHub Actions Matrix、并发、取消与可靠性

## 1. Matrix 是任务生成器

Matrix 适合测试多个 OS、语言版本或部署目标，但维度相乘会迅速放大 Job 数量、排队、API 调用和成本。

```text
3 个 OS × 4 个版本 × 2 个架构 = 24 个 Job
```

使用 `include/exclude` 精确建模，对外部生成的 Matrix 做 Schema 和数量上限，不能让输入创建无限 Job。

## 2. Fail-fast 的取舍

快速验证可在首个失败后取消其他组合；兼容性报告可能需要收集全部结果。允许失败的实验版本应显式标记，不能让真实失败变成整个 Workflow 成功。

## 3. 并发组

| 场景 | 推荐行为 |
| --- | --- |
| 同一 PR 验证 | 新提交取消旧 Run |
| 生产环境发布 | 串行，谨慎取消 |
| 数据库迁移 | 外部锁 + 状态查询，不盲目取消 |
| 定时巡检 | 防重叠并保留一次完整结果 |

并发组表达式先规范化，防止大小写、斜杠和超长分支名造成意外分组。

## 4. 超时与取消

Job 设置总超时，内部命令设置连接、请求和操作超时。Runner 收到取消后，脚本要停止创建新副作用、终止子进程、保存必要证据并释放锁。不要依赖 Workflow 的最终清理 Step 作为唯一资源回收方式。

## 5. 重试分类

- 网络 502/503/429：有限次数、指数退避、抖动和服务端提示；
- 编译/测试确定性失败：不重试掩盖；
- 外部写请求超时：使用幂等键并先查询结果；
- Runner 丢失：新 Job 可能重复前序副作用，步骤需可重入。

Shell 中的一行 `retry 10` 不是可靠性设计。

## 6. 部分失败

聚合 Job 读取 `needs` 中每个组合的结果，生成结构化摘要；区分 Failed、Cancelled、Skipped 和 Infrastructure Error。只有业务规定可接受的组合失败才允许继续，并留下带过期时间的豁免。

## 7. 从任务数量推到同时运行数量

下面只演示矩阵展开和并发限制，命令输出组合名称，不声称执行了项目测试。

```yaml
name: matrix-shape
on: workflow_dispatch
jobs:
  inspect:
    runs-on: ubuntu-24.04
    strategy:
      fail-fast: false
      max-parallel: 2
      matrix:
        target: [api, worker]
        runtime: [stable, candidate]
    env:
      TARGET: ${{ matrix.target }}
      RUNTIME: ${{ matrix.runtime }}
    steps:
      - run: printf '%s / %s\n' "$TARGET" "$RUNTIME"
```

矩阵生成四个 Job，`max-parallel: 2` 限制本矩阵同时运行的数量；组织额度、Runner 标签和可用槽位还可能让实际并发更低。`fail-fast: false` 是为了收集完整组合结果，不是允许失败；没有 `continue-on-error` 等放宽时，失败组合仍会影响整体结果。

## 8. 并发组不是业务事务锁

组名用于仓库内协调，大小写不区分。默认行为并非保留无限历史待执行任务；当前平台还提供不同排队选项，使用前应核对文档和实际服务能力。不论是否保留等待队列，都不能把组内等待顺序等同于业务版本顺序。[并发组与排队语义](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)

生产发布若 V1 比 V2 晚到，串行执行仍可能让旧版本覆盖新版本。目标侧需要发布版本检查和稳定操作 ID；取消旧 Run 后，还应确认外部部署是否继续执行。跨仓库或脱离 Actions 的写操作也不受同一组自动保护。

## 9. 理解检查与答案

**问题：四个 Matrix Job、`max-parallel: 2`，是不是只执行两个组合？**

答案：不是，四个组合都会创建，最多两个同时运行，其余等待；平台资源不足时并发还会更低。

**问题：取消旧 Run 是否等于回滚旧 Run 已发出的写操作？**

答案：不是。取消调度与目标系统事务是两回事，必须查询副作用并按操作 ID 和版本约束恢复。
