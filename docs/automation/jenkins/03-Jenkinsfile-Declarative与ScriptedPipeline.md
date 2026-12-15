---
title: "Jenkinsfile、Declarative 与 Scripted Pipeline"
sidebar_label: "03. Jenkinsfile 与 Pipeline"
sidebar_position: 3
description: "掌握 Pipeline 结构、Stage、Step、Post、参数、环境、条件、错误和可恢复边界。"
tags: [Jenkinsfile, Declarative Pipeline, Scripted Pipeline, Groovy]
---

# Jenkinsfile、Declarative 与 Scripted Pipeline

## 1. Declarative 示例

```groovy
pipeline {
  agent none
  options { timestamps(); timeout(time: 30, unit: 'MINUTES') }
  stages {
    stage('Test') {
      agent { label 'linux-small' }
      steps { sh './scripts/test.sh' }
      post { always { junit 'reports/*.xml' } }
    }
  }
}
```

示例要求Agent具备仓库脚本、报告文件以及JUnit等对应插件。报告归档放在Test阶段的`post`，使它仍处于该阶段的Agent/Workspace上下文；顶层`agent none`下不能假定全局`post`天然拥有这个工作目录。

## 2. Declarative 与 Scripted

Declarative 提供结构和校验；Scripted 更灵活也更容易把复杂业务塞进 Groovy。Pipeline 只编排，复杂逻辑放入可测试工具或 Shared Library。

## 3. Agent none

顶层不占用 Agent，Stage 按需申请资源，人工审批不会长期占 Executor。

## 4. 参数与环境

参数视为不可信输入，做枚举和格式校验。环境变量适合少量配置，不把复杂 JSON 和 Secret 无边界传播。

## 5. Post 与状态

`post` 用于测试报告、证据上传和通知。Cleanup 失败不要覆盖原始失败；区分 Unstable、Failed、Aborted。

## 6. Restart/Replay

Pipeline 恢复取决于 Step 可持久化语义、Controller 状态和外部副作用。Replay 会改变运行代码而不一定进入 Git，生产应限制并审计。

## 7. Shell

`sh` 中固定脚本进入仓库，使用安全参数和退出码。不要把用户参数直接插入 Groovy 字符串再交给 Shell。

## 8. 一条Pipeline包含两种执行语义

Declarative先规定合法结构和阶段，再由Pipeline引擎调度具体Step；Scripted直接使用Groovy控制流程。两者都依赖Step与插件，不能把“像Groovy”理解成可自由序列化所有Java对象。

等待Agent、输入审批或外部命令时，Pipeline可能挂起并保存继续执行所需状态。跨挂起点保存不可序列化的大对象，会造成恢复或序列化问题；用普通外部工具处理数据，Pipeline只保留小型标识与结果更稳妥。[Jenkinsfile模型](https://www.jenkins.io/doc/book/pipeline/jenkinsfile/)、[CPS边界](https://www.jenkins.io/doc/book/pipeline/cps-method-mismatches/)。

`post`是结果处理，不是自动回滚。测试失败时仍可归档已有报告，但报告缺失、Agent丢失和归档失败应保留各自原因。不能为强行绿色而把所有异常捕获后忽略，也不能让清理异常抹去最初的失败。

## 9. 理解检查与答案

**问题：顶层没有Agent，为什么仍可以等待人工输入？**

答案：输入是编排等待，不一定需要构建Workspace；需要执行`sh`、读文件或归档时才应分配相应执行上下文。

**问题：Pipeline恢复后继续运行，是否意味着所有外部Step只发生一次？**

答案：不意味着。持久化编排与外部副作用不是统一事务，仍需稳定操作身份、查询确认和幂等边界。
