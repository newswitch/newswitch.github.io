---
title: "Jenkins Shared Library、模板与平台接口"
sidebar_label: "06. Shared Library 与模板"
sidebar_position: 6
description: "使用 Shared Library 封装受控流水线能力，治理版本、信任、兼容、测试和弃用。"
tags: [Jenkins, Shared Library, Pipeline Template, Platform Engineering]
---

# Jenkins Shared Library、模板与平台接口

## 1. 目标

Shared Library 提供组织标准能力，例如测试、构建镜像、扫描和部署门禁，不应隐藏全部 Pipeline 使业务无法理解。

## 2. 结构

```text
vars/
src/
resources/
test/
```

公共 Step 输入采用明确 Schema 和安全默认值，复杂逻辑进入普通 Groovy/外部工具并测试。

## 3. 信任

受信 Library 可能绕过 Sandbox 并访问 Controller 能力。只有少数管理员维护，分支保护、评审、签名和发布独立治理。

## 4. 版本

生产 Jenkinsfile 固定已发布版本，不默认跟随主分支。升级提供 Changelog、迁移期和兼容测试。

## 5. 模板边界

平台提供 Golden Path，同时允许业务声明构建命令、资源和验收。高风险动作不能通过任意脚本回调绕过审批。

## 6. 测试

验证参数、Stage 生成、凭据范围、失败/取消/Post 行为，以及在测试 Controller 上的集成兼容。

## 7. 库代码怎样进入流水线

```groovy
@Library('org-ci@v1.4.0') _
```

这要求管理员已配置相应库与源码检索方式。`vars/`通常暴露Pipeline可调用的全局Step，`src/`提供类，`resources/`提供受控静态资源。调用公共Step后，它仍在消费方的Pipeline上下文中申请Agent、使用凭据或写制品，并不是独立权限的远程服务。[Shared Library模型](https://www.jenkins.io/doc/book/pipeline/shared-libraries/)。

库接口可接收目标环境、Digest与有限测试模式，但不应把任意Groovy闭包当成“安全参数”。受信库的能力取决于其信任配置；允许谁修改库，就间接允许谁修改消费流水线的行为。固定版本、评审和兼容测试因此同时是复用与安全机制。

升级演算可使用三组输入：合法发布产生预期阶段和身份，非法环境在分配Agent前拒绝，远端超时返回可识别未知状态。只测试一次正常编译，无法证明凭据范围和取消语义没有改变。

## 8. 理解检查与答案

**问题：把所有逻辑藏到一个deploy()库函数里，为什么不一定更可维护？**

答案：若输入、依赖、权限、阶段和失败结果都不可见，调用者无法判断影响或排障。应封装稳定能力，而不是隐藏业务状态。

**问题：库仓库里没有密码，为什么还要严格保护？**

答案：库在消费方上下文运行，可能获得消费方的执行权限和凭据；代码来源本身就是信任链的一部分。
