---
title: "GitLab CI 架构、Pipeline、Job 与 Runner"
sidebar_label: "01. 架构、Pipeline、Job 与 Runner"
sidebar_position: 1
description: "理解 GitLab 协调、Pipeline 创建、Job 排队、Runner 轮询、Executor 执行和结果上传。"
tags: [GitLab CI, Pipeline, Job, Runner, Executor]
---

# GitLab CI 架构、Pipeline、Job 与 Runner

## 1. 主路径

```mermaid
flowchart LR
    E["Push/MR/Schedule/API"] --> G["GitLab creates pipeline"]
    G --> Q["Pending jobs"]
    Q --> R["Runner requests job"]
    R --> X["Executor"]
    X --> A["Logs/Artifacts/Status"]
    A --> G
```

## 2. 对象

- Pipeline：一次事件形成的任务图。
- Job：最小调度和状态单元。
- Runner：领取 Job 的执行服务。
- Executor：Shell、Docker、Kubernetes 等实际环境。
- Artifact：Job 输出的受管理文件。

## 3. Runner Scope

Instance、Group、Project Runner 的可见范围不同。生产 Runner 只绑定受信项目/Tag，不运行外部 Fork 代码。

## 4. Job 状态

区分 Created、Pending、Running、Success、Failed、Canceled、Skipped、Manual 等。Pending 很久通常是 Tag/Runner/配额，不一定是脚本慢。

## 5. Pipeline 来源

Push、Merge Request、Tag、Schedule、Parent/Child 和 API Pipeline 的变量与权限不同，规则必须按 `CI_PIPELINE_SOURCE` 等受支持上下文显式设计。

## 6. 部署边界

托管 GitLab 与自建 GitLab 的控制面运维责任不同；Runner 都需要独立容量、安全和升级治理。

## 7. 沿一个 Job 看清控制消息与构建数据

假设提交 C 产生 Pipeline P，其中测试 Job J 需要 `linux-test` Runner。GitLab 先展开配置并判断规则，只有进入任务图的 J 才可能排队。Runner 向协调端请求工作，协调端根据范围、标签、保护条件等匹配 J；Runner 得到任务上下文后，再由 Executor 准备执行环境。

```text
协调端：提交/配置 → Pipeline图 → Job状态与领取资格
                               ↓ 任务协议
Runner进程：领取 → 准备Executor → 执行步骤 → 回传结果
                               ↓
构建环境：获取源码 → 下载依赖/制品 → 运行脚本 → 生成文件
```

GitLab 不会因为 Job 进入 Running，就把依赖仓库或构建工具的工作代做掉。源码、日志、Cache 和 Artifact 通过各自的数据路径传输；调度消息不是它们的完整副本。协调端、Runner 和构建容器的日志应以 Job ID 关联，而不是只搜提交号。

| 最后确认的事实 | 仍不能推出的结论 | 下一处证据 |
| --- | --- | --- |
| Pipeline 已创建 | J 一定存在或能被 Runner领取 | 合并配置、rules结果、Job列表 |
| J 为 Pending | 业务脚本正在执行 | 标签/保护条件、Runner状态、容量 |
| Executor 已创建 | 镜像、源码与依赖都已准备好 | Job分段日志、Pod事件、Registry响应 |
| 脚本退出0 | Artifact已持久上传、部署目标已正确更新 | 上传阶段和目标系统状态 |

这种分层能解释“服务端正常但所有 Job Pending”与“Runner在线但拉镜像失败”的区别。前者可能没有合格执行容量，后者已经进入另一条依赖链。增加应用构建线程不会修复 Runner 的领取资格。[Runner职责与执行环境](https://docs.gitlab.com/runner/)、[Job执行流程](https://docs.gitlab.com/ci/jobs/job_execution/)。

## 8. 理解检查与答案

**问题：一个 Runner 进程是否等于一个同时运行的 Job？**

答案：不等于。Runner进程、注册配置、全局并发限制、单配置限制和Executor资源共同决定容量；一个进程可以管理多个任务，也可能因资格不匹配而一个都领不到。

**问题：Job日志停在拉取镜像阶段，应该先修改测试代码吗？**

答案：不应。测试脚本尚未开始，应先查镜像引用、认证、网络、平台架构和Executor准备，避免把环境故障归因给业务代码。
