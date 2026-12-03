---
title: "GitLab Runner、Executor、Docker 与 Kubernetes"
sidebar_label: "04. Runner 与 Executor"
sidebar_position: 4
description: "部署和隔离 Runner，选择 Shell、Docker、Kubernetes Executor，并治理 Tag、并发、镜像和缓存。"
tags: [GitLab Runner, Executor, Docker, Kubernetes]
---

# GitLab Runner、Executor、Docker 与 Kubernetes

## 1. Executor

| Executor | 优点 | 风险 |
| --- | --- | --- |
| Shell | 简单、硬件访问直接 | 宿主污染、隔离弱 |
| Docker | 环境一致 | Socket/Privileged 风险 |
| Kubernetes | 弹性和短生命周期 | 调度、镜像、集群依赖 |

## 2. Runner 分池

按信任、资源和网络划分：外部 PR、普通构建、特权镜像构建、生产发布、GPU/硬件测试。Tag 只是调度条件，必须与实际权限控制一致。

## 3. 注册与认证

当前流程先在 GitLab 创建 Runner，再用该 Runner 的认证 Token 将执行器注册到实例。
认证 Token 通常带 `glrt-` 前缀，与旧式项目/组 Registration Token、Job Token、访问 API 的个人 Token 不是一类凭据。
[Runner 注册流程](https://docs.gitlab.com/runner/register/)。

Runner 的 Tag、保护级别和 Scope 应在创建/管理端明确配置，不能沿用一份旧注册脚本就假定隔离条件全部生效。
认证 Token 只交给对应 Runner，不能写进镜像、Git 或 Job 日志；泄露后按 Runner 身份轮换。
升级时同时固定 GitLab、Runner 与 Runner Helper 镜像，保留 `config.toml` 的受控备份，并验证任务获取与 Executor 准备。

## 4. Kubernetes

使用独立 Namespace/ServiceAccount、资源 Requests/Limits、NetworkPolicy、临时 Workspace 和按 Digest 镜像。生产凭据只进入受保护发布 Job。

## 5. Privileged

Privileged 或宿主 Socket 接近节点高权限。使用专用节点、隔离构建服务和明确审批，不与不可信任务混跑。

## 6. 运维

监控 Runner 在线、并发、Job 获取、Pod Pending、OOM、磁盘、缓存和版本兼容。升级先 Drain，再小批量替换。
