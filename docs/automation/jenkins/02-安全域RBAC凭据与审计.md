---
title: "Jenkins 安全域、RBAC、凭据与审计"
sidebar_label: "02. 安全域、RBAC、凭据与审计"
sidebar_position: 2
description: "治理身份源、授权、项目隔离、凭据 Scope、不可信 Jenkinsfile、Script Approval 与审计。"
tags: [Jenkins, Security, RBAC, Credential, Audit]
---

# Jenkins 安全域、RBAC、凭据与审计

## 1. 信任边界

Jenkinsfile 是代码。能够修改 Pipeline 的人可能间接执行 Agent 命令、读取可见凭据或上传制品，因此分支保护和凭据 Scope 是安全控制的一部分。

## 2. 身份与授权

- 接入组织身份源和 MFA。
- 禁止匿名管理和默认共享管理员。
- 管理、配置 Job、构建、审批、凭据和发布职责分离。
- Folder/项目权限与 Agent/凭据范围一致。

## 3. 凭据

- 使用最小 Scope 和短期身份。
- 构建与部署凭据分离。
- Fork/不可信 PR 不注入 Secret。
- 不把 Secret 放命令行、环境转储、归档和缓存。
- Mask 只能降低日志暴露，恶意 Pipeline 仍可编码外传。

## 4. Script Security

Groovy Script Approval 不是例行点击。批准的方法可能扩大 Controller 权限，应审查调用和替代方案。优先 Declarative Pipeline 与受控 Shared Library。

## 5. Agent 隔离

不同信任级别使用独立 Agent Pool、网络、ServiceAccount 和缓存。生产部署 Agent 不运行外部 PR。

## 6. 审计

记录配置变更、凭据使用、构建触发、审批、Agent、制品 Digest 和部署结果。日志保存策略与隐私要求一致。

## 7. 从一个凭据引用反推信任链

凭据ID只是查找标识，不是密码本身。Job在授权上下文中请求凭据，再由相应绑定步骤交给执行环境；这意味着“谁能修改Jenkinsfile”“它能选择哪个Agent”“这个Job能引用哪些凭据”必须一起判断。

```text
源码评审边界 → Jenkinsfile/Shared Library
→ Job所属Folder与授权 → 可见凭据ID
→ Agent上的脚本 → 目标资源允许的动作
```

例如测试任务只应读取依赖，发布任务才允许写指定环境。把两者放在同一高权限Agent上，即使凭据名字不同，宿主文件、进程与共享缓存仍可能成为跨任务通道。凭据Domain或名称匹配也不能单独当成强授权边界，应结合实际Scope和插件行为检查。[凭据使用](https://www.jenkins.io/doc/book/using/using-credentials/)、[Pipeline凭据绑定](https://www.jenkins.io/doc/book/pipeline/jenkinsfile/#handling-credentials)。

日志Mask负责降低意外展示，不证明脚本无法读取值。审查时优先验证拒绝路径：外部PR、普通构建和非发布分支都不能得到生产身份；合法发布身份也应只对指定目标有效。

## 8. 理解检查与答案

**问题：管理员批准一个Groovy方法，为什么可能影响多个Job？**

答案：批准通常扩大相应脚本可调用的能力，不只是允许某次业务操作；应核对批准范围、调用者和Controller资源访问。

**问题：日志没有打印密码，能证明任务没有接触密码吗？**

答案：不能。应检查实际凭据绑定、Agent边界和目标访问审计，日志遮罩不等于未授权访问被阻止。
