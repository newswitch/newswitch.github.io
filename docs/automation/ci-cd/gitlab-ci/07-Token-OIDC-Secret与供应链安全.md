---
title: "GitLab CI Token、OIDC、Secret 与供应链安全"
sidebar_label: "07. Token、OIDC 与供应链安全"
sidebar_position: 7
description: "治理 Job Token、Deploy Token、短期云身份、保护变量、不可信 Pipeline、依赖与制品签名。"
tags: [GitLab CI, Token, OIDC, Secret, Supply Chain]
---

# GitLab CI Token、OIDC、Secret 与供应链安全

## 1. 最小身份

不同用途使用不同身份：拉源码、读依赖、写候选制品、部署测试、部署生产。优先通过 OIDC/工作负载联合获取短期云凭据。

## 2. 变量保护

Masked 只减少日志显示，Protected 限制到保护 Ref；恶意可信 Pipeline 仍可能外传 Secret。真正边界是分支保护、评审、Runner 隔离和短期权限。

## 3. Fork/MR

不可信代码：

- 无保护变量和生产 Token。
- 无内网和特权 Runner。
- 不允许修改被信任后自动执行的 Include。
- 产物在进入可信流水线前重新验证。

## 4. Include

远程模板固定不可变 Ref/版本，审查来源。可变主分支 Include 等于把流水线控制权交给外部最新代码。

## 5. 供应链

锁定依赖、隔离构建、生成 SBOM、扫描、签名并按 Digest 部署。发布签名 Key 不暴露给普通构建。

## 6. 审计

关联 Commit、Pipeline、Runner、身份、Artifact/镜像 Digest、审批、环境和部署结果。

## 7. 短期身份怎样落到一个Job

```text
GitLab签发带Job上下文的ID Token
→ Job交给可信身份服务
→ 校验签名、issuer、audience、时效与受信项目/Ref等条件
→ 兑换作用域有限、短期有效的目标凭据
→ 调用目标API并记录身份与制品Digest
```

`audience`限制令牌给谁使用，项目与Ref条件限制谁有资格兑换；只验证签名，仍可能让另一个项目的合法令牌获得生产身份。Token过期也不能撤销已经完成的操作或抹去日志里的泄露，因此不能输出令牌全文。[ID Token认证](https://docs.gitlab.com/ci/secrets/id_token_authentication/)。

Job Token用于相应GitLab资源访问，Runner认证Token用于Runner领取任务，OIDC ID Token用于联合认证；它们的受众和权限不是同一套。将一种Token当成万能API密钥会扩大泄露影响。Masked只处理部分日志展示，不是阻止恶意脚本读取环境的沙箱。[Job Token边界](https://docs.gitlab.com/ci/jobs/ci_job_token/)、[变量安全](https://docs.gitlab.com/ci/variables/#ci-cd-variable-security)。

理解权限时可列允许/拒绝矩阵：可信主分支发布允许兑换生产身份，外部MR应被拒绝；可信分支也只能发布指定环境，不能借一个通用云管理员身份扩大范围。拒绝应发生在身份服务和目标资源侧，而非只依赖脚本自觉检查字符串。

## 8. 理解检查与答案

**问题：令牌有效、签名正确，为什么仍应拒绝请求？**

答案：它可能不属于允许的受众、项目、分支或环境；身份真实性不等于对当前资源有授权。

**问题：变量被Masked后，能否放心运行不可信脚本？**

答案：不能。脚本仍可读取并转换或外传变量，应隔离信任域、身份、网络与Runner。
