---
title: "腾讯云 CAM 角色、STS 与 TCCLI 调用"
sidebar_label: "01. 腾讯云 CAM 角色、STS 与 TCCLI 调用"
sidebar_position: 1
description: "区分账号、角色、策略与临时凭证，解释 API 3.0 参数、分页、请求 ID 及 AccessDenied 排查。"
tags: [腾讯云, 公有云, 平台工程]
---

# 腾讯云 CAM 角色、STS 与 TCCLI 调用

## 1. 主体、角色与资源

CAM 管理身份和授权，Role 定义可被受信主体承担的角色关系与权限。STS 提供有有效期的临时凭证，不能因其短期就忽略权限范围；一个过宽的临时身份在有效期内仍可造成高影响。

人、CI、实例和 Pod 应使用适合其运行方式的身份，避免共享主账号长期密钥。[STS](https://cloud.tencent.com/document/api/1312/48206)。

## 2. TCCLI 的调用结构

```bash
tccli cvm DescribeInstances help
tccli cvm DescribeInstances --region ap-guangzhou --Limit 20
```

产品名 cvm、动作 DescribeInstances、Region 和动作参数分别来自工具与 API 契约。`Limit` 限制该 API 相应分页大小，不代表全局只允许读取 20 台，也不保证调用方已经取完所有页面。[官方 CLI](https://github.com/TencentCloud/tencentcloud-cli)。

配置 Profile 或认证环境是前置条件，不在命令行直接提供 SecretKey；开启调试可能暴露请求上下文，日志需脱敏。命令支持动作和参数以目标版本 help/API Explorer 为准。

## 3. 读 API 也要处理完整性

列表可能有 Offset、Limit、TotalCount 或其他游标机制，按具体 API 判断结束，不能统一假定一页包含全量。最终一致性、资源状态转换和权限过滤也可能影响结果。

保存 RequestId、账号、Region、动作和过滤条件，失败时区分认证、授权、参数、配额/限流和服务错误。不能把空数组当成“资源被删了”的唯一证据。

## 4. 最小权限排障

确认实际子账号/角色和会话，查动作与资源策略、条件和受支持的项目/标签限制，再关联审计。列举资源和读取数据可能使用不同动作；比如管理 COS Bucket 与读取对象还涉及数据权限和加密。

角色信任和承担之后的权限分开设计，不通过共享主账号密码“验证一下”。

## 5. 长任务凭证续期

临时凭证过期会让持续任务后续 API 失败，应使用支持刷新的 SDK/身份机制，不能把一次签发结果复制到文件后永久使用。写操作超时可能已经成功，先查任务或资源状态，再按幂等契约重试。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Limit 20 的响应只有 20 项，是否就是账号全部资源？**

答：不是，要结合总量、分页和权限范围继续查询，单页只是一个响应窗口。

**问：AssumeRole 成功，为何具体产品仍 AccessDenied？**

答：角色承担成功不等于产品权限完整，还需核对角色策略、资源范围、条件与其他产品边界。
