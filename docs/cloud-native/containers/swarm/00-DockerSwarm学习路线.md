---
title: "Docker Swarm 学习路线"
sidebar_label: "00. Docker Swarm 学习路线"
sidebar_position: 0
description: "理解 Docker Engine 内置集群、任务协调与网络，区分 Compose、Swarm 和 Kubernetes。"
tags: ["Docker", "Swarm", "容器"]
---

# Docker Swarm 学习路线

Docker Engine 的 Swarm mode 提供多节点集群管理，不是旧的 Classic Swarm，也不等于在单机执行 Compose。它仍是 Docker 官方文档中的集群能力，应按目标 Engine 正式版本核对，不把历史项目状态混在一起。

## 1. 学习顺序

1. [Manager、Service 与网络](./01-Manager-Raft-Service-Task与网络.md)。
2. [部署、Secret 与恢复](./02-部署Secret滚动更新存储与恢复.md)。

先掌握 Docker 镜像、容器、卷和网络。这里不把 Swarm 全部概念硬映射为 Kubernetes：两者期望状态、调度、安全与存储扩展机制不同。

## 2. 核心模型

Manager 保存集群期望并调度，Worker 运行 Task。Service 描述镜像、资源、网络和副本要求；Task 是执行单元，失败后通常由新 Task 替代，不是把旧容器“移到另一节点”。

Manager 的 Raft 状态保存集群管理信息，不会自动复制应用卷。服务副本数足够也不证明数据库具备一致性或多主能力。

参考：[Swarm mode](https://docs.docker.com/engine/swarm/)、[节点角色](https://docs.docker.com/engine/swarm/how-swarm-mode-works/nodes/)。

### 2.1 思考与答案 {/* #思考与答案 */}

**问：一台机器执行 docker compose up 就是 Swarm 吗？**

答：不是，Compose 的单机应用运行与 Engine Swarm 的集群服务模型不同。

**问：增加 Manager 是否会自动增加应用数据副本？**

答：不会，Manager 复制管理状态，应用持久数据仍由卷和数据库自身机制保护。
