---
title: "阿里云 RAM、角色、STS 与云身份最小权限"
sidebar_label: "03. RAM、STS 与身份权限"
sidebar_position: 3
description: "区分云账号、RAM 用户、角色、信任策略和临时凭证，并设计实例、Pod 与发布任务的最小访问范围。"
tags: [阿里云, RAM, STS, OIDC, 最小权限]
---

# 阿里云 RAM、角色、STS 与云身份最小权限

能登录 ECS 的 Linux 用户、能修改 ECS 的 RAM 身份、能登录 MySQL 的数据库账号，是三个不同身份域。排查权限错误时，必须先确定请求被哪一层拒绝。

## 1. 用户、角色和凭证

RAM 用户代表受管理身份；角色定义一组可被扮演的权限，通常通过 STS 获取临时凭证后使用。AccessKey 是凭证，不是“权限”本身；同一个身份在策略变更后，权限可能变化。

临时凭证通常包括临时 AccessKey ID、Secret、SecurityToken 和过期时间。客户端需要在过期前刷新，签名请求也需要正确携带 Token，不能只替换 ID 和 Secret。具体机制见 [扮演 RAM 角色](https://www.alibabacloud.com/help/en/ram/user-guide/assume-a-ram-role)。

## 2. 信任策略与权限策略

信任策略回答谁可以成为这个角色；权限策略回答成为角色后能做什么。给角色添加读取 OSS 的权限，不代表任意用户都能扮演它。对调用 `AssumeRole` 的身份和角色信任关系应分别核对。

会话策略、组织治理策略和资源策略等可能进一步限定结果。显式拒绝不能靠再添加一个更宽的 Allow 简单覆盖；复杂场景按对应策略求值规则分析，不能只看一个“管理员”标签。参见 [角色扮演求值](https://www.alibabacloud.com/help/en/ram/policy-evaluation-process-of-assuming-a-ram-role)。

## 3. 一个有限的 OSS 读取权限

下面是绑定到已获准身份的权限策略示例，只允许读取特定前缀的对象，不授予列举 Bucket、写入或删除能力：

```json
{
  "Version": "1",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["oss:GetObject"],
      "Resource": ["acs:oss:*:*:learning-models-example/releases/*"]
    }
  ]
}
```

Bucket 名是教学占位，使用前必须替换为批准资源；策略本身不创建 Bucket，也不建立角色信任。对象访问成功但 `ls` 失败，可能只是没有 `ListObjects`，不要立刻把权限改成 `oss:*`。

这个示例也没有包含 KMS 解密等可能的额外依赖。如果对象使用受限密钥加密，需按加密方式核对访问链路，而不是从 `GetObject` 单一授权推断所有读取都必然成功。

## 4. 实例身份与 Pod 身份

ECS 实例角色可为应用提供临时访问身份，但实例上的不同进程可能共享这项能力，不能把它天然当作逐应用隔离。对元数据访问和可取得凭证的范围需要单独加固。

ACK 中可使用 RRSA 等机制，将 Kubernetes ServiceAccount 与云角色关联，通过 OIDC/STS 获取短期身份。命名空间、ServiceAccount、信任条件、注入组件和 SDK 刷新能力必须配套；只给 Pod 创建一个 ServiceAccount 不会自动获得 OSS 权限。产品配置见 [RRSA](https://www.alibabacloud.com/help/en/ack/ack-managed-and-ack-dedicated/user-guide/use-rrsa-to-authorize-pods-to-access-different-cloud-services)。

## 5. 发布权限与业务权限分开

发布任务可能需要更新工作负载，但通常不需要读取生产数据库全部内容；推理任务需要读取模型，但通常不应修改模型历史版本。把基础设施管理员、发布者和运行时身份分开，能降低凭证泄漏后的影响范围。

四环境最好使用分别受控的身份和资源范围。短期 Token 只能缩短暴露窗口，不能弥补过宽权限；令牌在日志、错误输出或镜像层中出现，仍要按泄漏处理。

## 6. 权限失败的证据

记录实际身份、目标资源、Action、地域/端点、请求时间、Request ID、错误码和相关策略版本。检查临时凭证是否过期、Token 是否携带、系统时钟是否正常，以及请求是否经过预期角色。

不要在排查报告中粘贴完整 Secret、SecurityToken 或含签名的 URL。策略 JSON 可脱敏保存，真实凭据应通过批准的密钥管理方式提供。

## 7. 自检与解答

**问题：角色有 OSS 读权限，用户为什么仍无法扮演？**

读取权限和扮演权限是不同链路。还需检查调用身份的角色扮演授权、信任策略及其他约束。

**问题：能 GET 已知 Key，为什么不能列举目录？**

对象读取和 Bucket 列举是不同权限。已知 Key 的下载不一定需要列表能力，应按应用实际调用最小授权。

**问题：临时凭证是否意味着可以放心授予管理员？**

不是。有效期和权限范围是两个维度，应同时最小化，并验证刷新、审计与撤销边界。
