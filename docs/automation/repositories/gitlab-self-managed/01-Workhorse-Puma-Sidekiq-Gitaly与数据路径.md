---
title: "GitLab Workhorse、Puma、Sidekiq、Gitaly 与数据路径"
sidebar_label: "01. 架构与数据路径"
sidebar_position: 1
description: "沿网页、Git HTTP/SSH、仓库写入和 CI 任务解释 GitLab 服务组件、存储对象和高可用边界。"
tags: [GitLab, 架构, Gitaly, Sidekiq]
---

# GitLab Workhorse、Puma、Sidekiq、Gitaly 与数据路径

GitLab 不只是一个 Git 服务。它把身份授权、代码仓库、Issue/MR、流水线和制品组织成同一平台，因此请求快慢和数据安全可能分别取决于不同组件。

## 1. 组件职责

| 组件 | 主要工作 | 常见瓶颈信号 |
| --- | --- | --- |
| 入口代理 | TLS、请求转发与连接管理 | 连接、超时、上传大小或转发错误 |
| Workhorse | 处理和协调特定 HTTP 数据路径 | 大文件转发与上游依赖等待 |
| Puma/Rails | Web/API 与业务授权逻辑 | 请求排队、线程/进程、数据库等待 |
| Sidekiq | 执行异步后台任务 | 队列时延、失败与重试积压 |
| Gitaly | 通过 RPC 提供仓库操作 | Git 进程、磁盘和大仓库操作 |
| PostgreSQL | 用户、权限、MR、CI 等关系数据 | SQL 延迟、连接与锁、复制或存储 |
| Redis | 缓存、会话或队列等状态，角色按部署区分 | 内存、延迟、队列压力 |
| 对象存储/文件存储 | LFS、上传、制品、Package 等 | 带宽、请求延迟、权限与保留策略 |

组件是否内置、是否外置由部署方式决定。Linux Package 带有服务管理与配置生成机制，不能据此认为它们在逻辑上变成同一个状态对象。[GitLab 架构](https://docs.gitlab.com/development/architecture/)用于核对组件关系。

## 2. 三条不同请求链

```mermaid
flowchart TB
    U[浏览器或 HTTP 客户端] --> L[入口与 Workhorse]
    L --> P[Puma Rails 业务处理]
    P --> DB[PostgreSQL]
    P --> R[Redis 与后台任务]
    R --> S[Sidekiq]
    L --> G[Gitaly 仓库操作]
    H[Git SSH 客户端] --> SSH[SSH 与 GitLab Shell]
    SSH --> G
    G --> D[仓库存储]
    L --> O[制品与对象存储]
```

这是职责简图，未展开每次授权回调和具体代理分支。Web 页面正常并不能证明 SSH Clone、LFS 下载、Registry 或后台任务正常；这些路径需要单独探测。

Git Clone 主要受仓库读取、Git 处理和传输影响，MR 页面可能同时涉及数据库和差异计算。CI Job 卡在 Pending，则可能是 Runner 不在线、Tag 不匹配或任务调度，不应一律加 Gitaly CPU。

## 3. 一次提交为什么不是只写仓库

Push 会触发身份与权限校验、Git 操作、仓库更新以及后续应用事件。Pipeline 创建、通知、索引等工作可能异步执行。因此 Git Push 成功与后台所有派生任务完成是不同时间点。

当 Sidekiq 队列增长，用户可能看到任务或更新延迟，即使 Gitaly 和 Web 进程都还活着。判断恢复时不仅要看 200 响应，还要看旧任务是否排空、失败重试是否恢复，以及是否产生重复副作用。

## 4. 需要保护的数据不止 Git 仓库

仓库目录不能代替 PostgreSQL：仅恢复 Git 文件不会恢复用户、权限、Issue、MR 和流水线记录。仅恢复数据库也不能重建不存在的仓库、LFS、上传或制品。

配置和密钥同样关键。数据库可能存有加密字段，缺少对应 Secrets 时，文件和数据库看似完整，相关功能仍无法解密。TLS 与 SSH 主机密钥还影响客户端信任；不能把新主机随意当成原实例。

项目导出、Git Mirror、仓库备份和实例灾备的范围不同。Mirror 适合复制 Git 历史，但不是整个 GitLab 业务对象与安全配置的完整备份。

## 5. 高可用不能靠复制整个容器

应用层通常更容易横向扩展，但数据库、Redis、Gitaly 和对象存储各有一致性与故障切换方式。两个实例同时写同一普通仓库共享目录，不等价于官方支持的 Gitaly 高可用架构。

Gitaly Cluster/Praefect 涉及额外状态、路由与一致性管理，其可用性和许可/版本边界应按目标版本查证。不要拿普通文件同步工具在线复制活动仓库，然后宣称已完成多活。

实际设计从所需 RPO/RTO、故障域、工作负载和可维护性出发，再参考 [官方架构与负载模型](https://docs.gitlab.com/administration/reference_architectures/)。增加组件也会增加备份、监控与升级复杂度。

## 6. 自检与解答

**问题：仓库目录都备份了，是否就有完整 GitLab 备份？**

没有。还需要数据库、对象数据、配置和密钥等与目标版本对应的一致恢复集合。

**问题：网页能打开，为什么不能证明平台健康？**

因为网页、SSH Git、HTTP Git、后台任务、制品与身份服务有不同路径。应分别建立功能探测和 SLI。

**问题：Pipeline Pending 就该增加 Rails 副本吗？**

不一定。先看 Runner 注册、Tag、保护规则、Executor 准备、配额和队列。只有证据指向控制层能力不足时才评估扩容。
