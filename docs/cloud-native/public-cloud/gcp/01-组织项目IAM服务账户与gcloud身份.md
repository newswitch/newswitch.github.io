---
title: "GCP 组织、项目、IAM、服务账户与 gcloud 身份"
sidebar_label: "01. GCP 组织、项目、IAM、服务账户与 gcloud 身份"
sidebar_position: 1
description: "解释资源层级、策略继承、服务账户与 ADC/用户凭证差异，提供不导出密钥的身份定位路径。"
tags: [GCP, 公有云, 平台工程]
---

# GCP 组织、项目、IAM、服务账户与 gcloud 身份

## 1. 资源树和策略

Organization、Folder、Project 与具体资源构成管理层级，IAM 策略按适用规则继承。Role 是权限集合，Principal 是被授权主体；拥有一个项目的展示名不代表有修改或读取任意资源的权限。

更高层允许、拒绝策略和组织约束可能共同影响结果；不能通过只看某个资源本地绑定推断完整有效权限。[资源层级](https://docs.cloud.google.com/resource-manager/docs/cloud-platform-resource-hierarchy)、[IAM](https://docs.cloud.google.com/iam/docs/overview)。

## 2. 服务账户不是一份 JSON 文件

Service Account 是身份，Key 只是其中一种凭据。把长期 JSON Key 下载到每个 Pod，会扩大泄漏与轮换问题。优先使用附加身份、Workload Identity Federation 或受支持的短期模拟机制；允许模拟服务账户又不等于该账户拥有所有资源权限。

服务账户也可以作为被管理资源，谁能使用它与它能访问什么是两套授权关系。[服务账户](https://docs.cloud.google.com/iam/docs/service-account-overview)。

## 3. 查看当前 CLI 上下文

```bash
gcloud auth list
gcloud config get-value project
gcloud config list
```

这些读取本地已配置上下文；不要把 `gcloud auth print-access-token` 当成日常日志采集命令，因为它会暴露秘密。auth login、ADC 登录或配置切换都会写本地状态，不能混作只读查询。

教学记录应是“主体 user@example.invalid、项目 learning-project、配置 profile-a”，而不是把真实访问令牌写进截图。ADC 与 gcloud 登录区别见 [ADC](https://docs.cloud.google.com/docs/authentication/application-default-credentials)。

## 4. 请求被拒绝怎样排查

确认实际凭据来源、资源完整名称和启用 API；再看权限、条件、组织约束和 VPC Service Controls 等适用边界。Forbidden 与 API 未启用、配额不足和网络不可达是不同故障，不能都用增加 Owner 角色解决。

保存请求 ID、项目、位置、主体与错误分类；审计是否存在还取决于事件与日志设置，不从一次空查询推断无操作。

## 5. 环境隔离

dev/test/staging/prod 的项目边界可以帮助隔离 IAM、配额与账单，但共享网络、密钥、仓库和数据仍可能交叉依赖。对每一条跨项目访问明确消费者身份、资源策略、网络与计费归属，不能只改项目名称就称完成隔离。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：SDK 报权限错误，但 gcloud 命令正常，可能是什么原因？**

答：两者可能使用不同凭据链和项目，尤其是 ADC、附加服务账户或容器工作负载身份；先比对主体而不是复制用户密钥。

**问：可以模拟服务账户，是否就获得管理员权限？**

答：不等于。模拟只允许以该主体请求，目标资源仍按该主体有效权限和其他边界评估。
