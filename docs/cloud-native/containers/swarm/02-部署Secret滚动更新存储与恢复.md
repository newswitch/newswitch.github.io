---
title: "Swarm 部署、Secret、滚动更新、存储与恢复"
sidebar_label: "02. Swarm 部署、Secret、滚动更新、存储与恢复"
sidebar_position: 2
description: "解释集群部署步骤与变更边界，区分配置回退、管理状态备份和应用数据恢复。"
tags: ["Docker", "Swarm", "容器"]
---

# Swarm 部署、Secret、滚动更新、存储与恢复

## 1. 部署先明确四套依赖

Engine/内核版本、节点地址和网络端口；Manager 故障域与可恢复管理状态；可信 Registry 和镜像身份；应用卷、Secret 与外部数据库。

部署顺序为规划地址与故障域、建立 Manager、授权节点加入、确认 Overlay 与证书、定义 Service、验证入口和持久状态。本文只解释顺序，不执行 init/join、创建服务或开放端口。

Swarm Stack 接受的 Compose 文件能力与现代 docker compose 并非完全相同。不要把 build、profiles 或其他本地选项无条件视为 Stack 已支持。[Stack 部署](https://docs.docker.com/engine/swarm/stack-deploy/)。

## 2. Secret 与 Config

Secret 用于敏感数据，按服务授权并交付给任务；Config 适合非秘密配置。Secret 在管理状态与传输中的保护，不代表应用读到明文后不会写入日志，也不保证所有操作系统挂载机制相同。

Secret 更新通常采用新版本对象并更新服务引用，不是在原对象内原地修改内容。文件名不等于密钥轮换完成，还要验证旧凭据是否撤销。[Docker Secrets](https://docs.docker.com/engine/swarm/secrets/)。

## 3. 滚动更新

并行度、延迟、启动/停止顺序、监控窗口和失败动作决定扩散范围。start-first 可临时增加资源/端口占用；stop-first 可能减少可用容量。健康检查成功不能替代入口业务验证。

回退恢复先前服务配置，不反向执行数据库迁移，也不能撤回已经发送的消息。旧镜像、配置和 Schema 兼容必须提前具备。

## 4. 本地卷不会跟任务自动迁移

任务重建到另一节点时，同名 local volume 可能是另一个空卷。应明确约束节点、共享存储或卷驱动如何提供同一数据，以及是否支持并发访问和 fencing。

数据库需要自己的复制、备份和恢复机制，不能通过把副本数改为三就获得数据库集群。

## 5. 备份和排障

管理状态备份需要遵守官方停机/一致性要求，保存 Swarm 状态及适用的解锁密钥；不能直接把活动 Raft 目录随意复制成可靠备份。恢复要在隔离目标确认集群身份、证书与节点关系。[Swarm 管理与恢复](https://docs.docker.com/engine/swarm/admin_guide/)。

应用数据另有恢复点和密钥。恢复控制面后 Service 对象出现，不表示数据卷和外部服务恢复成功。误用强制新建集群或删除 Raft 状态会改变恢复条件，不能作为常规第一步。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：把数据库 Service 副本改为三，是否自动得到主从？**

答：不会，三个进程可能使用独立或冲突的数据，复制协议与角色必须由数据库机制提供。

**问：服务回退成功是否意味着数据库 Schema 已恢复？**

答：不意味着，服务配置和持久化状态是两条生命周期。
