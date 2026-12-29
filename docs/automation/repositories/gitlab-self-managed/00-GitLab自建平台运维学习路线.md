---
title: "GitLab 自建平台运维学习路线"
sidebar_label: "00. GitLab 平台运维学习路线"
sidebar_position: 0
description: "从 GitLab 请求与数据架构开始，学习 Linux Package、Docker、Helm 部署边界、容量、升级和恢复。"
tags: [GitLab, Self-Managed, DevOps, 可靠性]
---

# GitLab 自建平台运维学习路线

会写 `.gitlab-ci.yml` 不等于会维护 GitLab 平台。流水线是平台的一种业务负载，Git 仓库、数据库、后台任务、制品、身份与密钥才是平台运维必须共同保护的对象。

## 1. 学习顺序

| 顺序 | 文章 | 核心问题 |
| --- | --- | --- |
| 1 | [架构与数据路径](./01-Workhorse-Puma-Sidekiq-Gitaly与数据路径.md) | 浏览网页、Git Clone、提交代码和运行流水线走哪些组件 |
| 2 | [部署方式与基础配置](./02-LinuxPackage-Docker-Helm部署与基础配置.md) | 打包方式变化后，状态、网络和升级边界在哪里 |
| 3 | [容量、升级、备份与排障](./03-容量升级备份恢复与故障排查.md) | 什么才是可恢复的备份，如何区分 Web、Git 和后台任务瓶颈 |

CI 专项继续阅读 [GitLab CI 路线](../../ci-cd/gitlab-ci/00-GitLab-CI从零到精通学习路线.md)，不要重复铺开 Runner YAML。镜像制品可结合 [Harbor](../harbor/00-Harbor从零到精通学习路线.md)；二者是否同时使用取决于制品边界，不是必须叠加。

## 2. 先建立可靠的单实例，再理解 HA

单实例有明确的数据和恢复路径，更适合先理解组件。HA 不是启动第二个同样容器，而是分别解决入口、应用、仓库、数据库、队列、对象存储与共享状态。

GitLab 官方提供参考架构，但用户数不是唯一容量输入。大型仓库、并发 Clone、Pipeline 创建、制品上传和后台任务组合可能完全不同。必须使用实际负载与官方支持的组件组合，不把某个“支持几千人”模板当作任意业务的保证。

## 3. 版本说明

内容依据 2026-12-10 查阅的 GitLab 正式运维文档。部署时锁定 CE/EE 类型、完整正式补丁版本、镜像 Digest 或包版本；Helm Chart、Runner 与平台版本另行记录。这里不固定一个会迅速过时的“永远最新版”。

所有修改与恢复命令应先在隔离环境验证。本文的配置样例和教学算术不是已完成 GitLab 集成部署的声明。

参考：[GitLab Reference Architectures](https://docs.gitlab.com/administration/reference_architectures/)、[安装方式](https://docs.gitlab.com/install/)。
