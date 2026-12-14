---
title: "AWS 账号、IAM、STS 与授权评估"
sidebar_label: "01. AWS 账号、IAM、STS 与授权评估"
sidebar_position: 1
description: "理解身份策略、资源策略、信任策略、边界和组织限制，使用只读身份查询解释 AWS AccessDenied。"
tags: [AWS, 公有云, 平台工程]
---

# AWS 账号、IAM、STS 与授权评估

## 1. Role 与凭证

IAM Role 是可被受信主体承担的身份，STS 签发带期限和会话约束的临时凭证。Role 信任策略回答谁可以承担它，权限策略回答承担后可调用哪些动作。拥有一个角色名称，不代表能够承担该角色；承担成功也不代表可访问所有资源。

人使用联邦/SSO，EC2/EKS/CI 使用各自受支持的工作负载身份；不把长期管理员 Access Key 放进镜像或流水线变量。[IAM Role](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles.html)。

## 2. 授权不只是找一个 Allow

身份策略、资源策略、权限边界、会话策略、SCP/RCP 等可能共同参与。显式拒绝会阻断相应操作；边界与组织策略通常限定最大范围，不是凭空授予资源权限。跨账号和具体主体类型还有细节，不能用“把所有 Allow 求并集”概括全部评估。

诊断按主体、动作、资源 ARN、条件和适用策略逐项核对。[策略评估](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic.html)。

## 3. 只读确认当前身份

```bash
aws --version
aws sts get-caller-identity --profile learning-readonly
```

教学返回：

```json
{"UserId":"EXAMPLESESSION","Account":"123456789012","Arn":"arn:aws:sts::123456789012:assumed-role/LearningReadOnly/example"}
```

这说明请求使用一个 Role Session，不是 root；账号号与会话名为示例。此 API 不返回密钥，但真实账号信息仍需按组织要求保护。[get-caller-identity](https://docs.aws.amazon.com/cli/latest/reference/sts/get-caller-identity.html)。

## 4. AccessDenied 的排查顺序

1. 确认凭证链实际选择了谁，是否过期或用了错误 Profile。
2. 确认 Region、资源 ARN 和请求动作；列举与读取可能需要不同动作。
3. 检查资源策略、KMS 密钥策略、条件键、边界和组织限制。
4. 将 Request ID、时间、错误码与 CloudTrail 中可获得的事件关联。
5. 仅增加所需动作和资源范围，验证后清除临时授权。

“能列 Bucket 不能读对象”不矛盾，两者授权对象与动作不同；加上通配管理员权限会掩盖真正边界。

## 5. 临时凭证的运行问题

长期任务要在凭证过期前使用受支持的刷新机制，不能把凭证复制到文件后认为永久有效。时间偏差、签名 Region/Service、错误端点也可能导致认证失败，重试相同错误不会自动修复它。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：信任策略允许 CI 承担 Role，为什么 S3 仍拒绝读取？**

答：承担权限与目标资源权限不同，还要检查 Role 权限、Bucket/密钥策略及边界条件。

**问：为什么自动化应保存 ARN 而不仅是用户名？**

答：Role、会话、账号与资源范围共同决定权限；同名展示字段不能唯一表达实际主体和授权上下文。
