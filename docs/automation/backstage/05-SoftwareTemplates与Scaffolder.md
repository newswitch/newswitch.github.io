---
title: "Backstage Software Templates 与 Scaffolder"
sidebar_label: "05. Software Templates"
sidebar_position: 5
description: "使用参数 Schema、模板步骤、Action、凭据、输出和审批构建安全可复用的软件自助创建流程。"
tags: [Backstage, Software Templates, Scaffolder, Golden Path, 自助服务]
---

# Backstage Software Templates 与 Scaffolder

## 1. Golden Path

模板将组织最佳实践变成可选择的起点：仓库结构、CI、部署、监控、Owner 和目录登记。它不是永远锁死的脚手架；创建后的升级还需要模板版本、自动 PR 或平台控制器。

## 2. 执行路径

```text
用户选择模板
→ 表单按 JSON Schema 收集参数
→ 权限/策略校验
→ Scaffolder 创建 Workspace
→ Action 拉取模板、渲染、发布仓库、登记 Catalog
→ 输出链接与执行证据
```

## 3. 输入设计

使用枚举、格式、长度和依赖校验。Owner、Repository、Environment、Runner 和云账户不能由自由字符串控制。敏感参数不放普通表单；优先让后端使用用户授权或短期工作负载身份。

## 4. Action 安全

内置或自定义 Action 都能产生外部副作用。自定义 Action 应：

- 输入类型化并做允许列表；
- 文件路径限制在 Workspace，防目录穿越；
- HTTP 有域名限制、超时和有限重试；
- 外部创建使用幂等键并能查询结果；
- 输出脱敏且不返回长期 Token；
- 支持 Dry Run/测试替身；
- 记录操作者、模板版本和外部资源 ID。

## 5. 权限和审批

“能使用模板”不等于“能创建生产资源”。低风险仓库创建可自动；生产数据库、GPU 配额和公网入口应生成受控 IaC PR 或进入审批工作流，而不是由门户后端直接获得全局管理员权限。

## 6. 模板测试

验证参数边界、渲染结果、CI 语法、Policy、首次构建、Catalog 注册、重复执行和部分失败清理。Golden Test 对比关键文件结构，但允许非语义格式变化。

## 7. 版本与运营

模板有 Owner、版本、兼容矩阵和弃用时间。统计成功率、失败步骤、创建耗时、用户放弃率和创建后首次生产交付时间，优先修复高频阻塞。

## 8. 模板成功不是跨系统事务提交

设三个Action依次渲染文件、发布仓库、登记Catalog。第二步已创建仓库，第三步失败，此时整体任务失败但仓库仍存在。直接重跑可能撞名或生成第二个对象；Action输出应保存实际仓库身份，并能查询已完成结果。

| 步骤 | 产出事实 | 失败后应区分 |
| --- | --- | --- |
| 渲染 | 临时Workspace中的文件 | 能否按同输入重建 |
| 发布 | 外部仓库和提交身份 | 没创建、已创建、结果未知 |
| 登记 | Catalog来源引用 | 受理与处理完成并非同一时刻 |

Scaffolder按模板步骤编排Action，但任意外部API不因此具备分布式回滚。删除已创建仓库也可能误删用户随后提交的内容，所以清理必须绑定目标身份和预期状态，不能把“失败”一律翻译成销毁。[Software Templates](https://backstage.io/docs/features/software-templates/)。

## 9. 理解检查与答案

**问题：表单通过JSON Schema是否已证明允许创建生产数据库？**

答案：没有，输入合法性不等于身份授权、配额和目标操作审批，后端与执行系统仍需检查。

**问题：仓库创建超时后，为什么先查询再重试？**

答案：超时可能只是回执丢失；应按稳定请求/资源身份确认已存在结果，避免重复创建或错误清理。
