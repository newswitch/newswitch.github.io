---
title: "GitLab CI Needs、DAG、Child 与多项目流水线"
sidebar_label: "03. Needs、DAG 与子流水线"
sidebar_position: 3
description: "使用 needs 构建 DAG，设计 Matrix、Parent/Child 和多项目流水线的状态与制品边界。"
tags: [GitLab CI, DAG, needs, Child Pipeline, Multi-project]
---

# GitLab CI Needs、DAG、Child 与多项目流水线

## 1. Stage 与 DAG

Stage 提供粗粒度顺序，`needs` 表达 Job 的真实依赖，让无关任务提前运行。依赖图必须同时表达制品需求，不能只追求更快。

## 2. Matrix

平台/版本矩阵会放大 Job 数、Runner 和制品。只保留受支持组合，失败结果逐项展示，不能用一个总体成功覆盖缺失组合。

## 3. Parent/Child

适合 Monorepo 按组件生成子流水线。父流水线需要明确等待/状态传播、变量、Artifact 和取消关系。

## 4. Multi-project

跨仓库触发适合平台与应用解耦，但要固定目标 Ref/版本并限制 Token 权限。不要默认触发对方主分支的可变配置。

## 5. 取消与旧流水线

新 Commit 到来可取消可中断测试，但生产部署需要 Resource Group/版本检查，防止旧流水线晚到覆盖新版本。

## 6. 规模

监控 Pipeline 创建时间、Job 总数、关键路径、Runner 分池和下游 API 配额。巨大 YAML 拆分不能解决错误架构依赖。

## 7. 用一份制品解释依赖图

下例只展示依赖关系，`CI_EXECUTION_IMAGE`需指向受控Python镜像。编译产生同一份候选文件，两个测试分别消费它；报告只依赖快速测试，不等待无关的慢测试。

```yaml
stages: [build, test, report]
default:
  image: "$CI_EXECUTION_IMAGE"

compile:
  stage: build
  script:
    - python -c "from pathlib import Path; Path('dist').mkdir(); Path('dist/app.txt').write_text('candidate')"
  artifacts:
    paths: [dist/app.txt]

unit:
  stage: test
  needs:
    - job: compile
      artifacts: true
  script:
    - python -c "from pathlib import Path; assert Path('dist/app.txt').read_text() == 'candidate'"

slow_check:
  stage: test
  needs:
    - job: compile
      artifacts: true
  script:
    - python -c "print('Run the repository integration checks here')"

report:
  stage: report
  needs:
    - job: unit
      artifacts: false
  script:
    - python -c "print('Required fast checks completed')"
```

`needs`同时改变等待关系与可下载制品的范围；依赖任务成功，不表示它的整个工作目录被共享。设编译2分钟、unit3分钟、slow_check8分钟、report1分钟，充足Runner下report可在第6分钟结束，而整条流水线仍要等slow_check。若report就是生产门禁，这个图遗漏慢测试，速度提升反而暴露了错误依赖。[DAG执行](https://docs.gitlab.com/ci/yaml/needs/)、[Artifact传递](https://docs.gitlab.com/ci/jobs/job_artifacts/)。

## 8. 子流水线不是共享内存函数调用

```yaml
component_pipeline:
  trigger:
    include:
      - local: ci/component.yml
    strategy: mirror
```

目标文件必须存在；在支持该语法的版本中，`mirror`让Trigger Job反映下游状态。它不自动解决制品传递、所有变量转发和外部副作用取消；这些是独立契约。多项目触发还需要目标Ref、允许的Job身份与项目访问范围。[下游流水线](https://docs.gitlab.com/ci/pipelines/downstream_pipelines/)。

矩阵把一个逻辑测试展开成多个Job。例如2种架构×3个语言版本就是6个实例，只有平台支持且Runner可满足的组合才值得创建。文件名应带矩阵身份，避免下载多个Artifact时同名覆盖。某个必需前置被rules排除时应先检查图是否仍有效；`optional`适合真实可选依赖，不应使必要安全检查变成可跳过项。

## 9. 理解检查与答案

**问题：report早完成是否说明整条流水线更早完成或可以发布？**

答案：都不能直接推出。它只说明自身依赖已满足；必须检查所有发布前置是否显式进入门禁，其他分支仍可能失败。

**问题：Trigger Job创建了子流水线后立刻成功，是否证明下游测试成功？**

答案：不证明。创建成功与执行成功不同，应按目标版本配置状态传播，并分别定义制品与取消边界。
