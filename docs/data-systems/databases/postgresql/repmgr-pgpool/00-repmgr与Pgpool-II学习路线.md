---
title: "repmgr 与 Pgpool-II 学习路线"
sidebar_label: "00. repmgr 与 Pgpool-II 学习路线"
sidebar_position: 0
description: "系统理解 PostgreSQL 流复制、repmgr、Pgpool-II、旧主隔离和 Kubernetes 封装的不同职责。"
tags: [PostgreSQL, repmgr, Pgpool-II, 高可用, 学习路线]
---

# repmgr 与 Pgpool-II 学习路线

“部署了 PostgreSQL-HA”不代表所有高可用方案都相同。Patroni、repmgr、Pgpool-II 和 Kubernetes 分别解决不同层的问题；把它们当成可随意叠加的几个副本，容易产生多个组件同时切主、代理认错主库或旧主重新接受写入的问题。

## 1. 学习基线与兼容边界

本组以 **repmgr 5.5 的命令与管理模型、PostgreSQL 17 的流复制接口、Pgpool-II 4.7 文档**解释机制，不宣称它们与任意 Helm Chart 组成经过认证的生产版本矩阵。PostgreSQL 总路线仍以 18 为主；这里选择 17，是为了落在 repmgr 5.5 安装文档明确列出的兼容范围内，而不是表示 17 是最新版本。

实际选型必须核对 repmgr 包对应的 PostgreSQL 主版本、代理兼容性、Chart 版本及镜像标签/摘要。官方页面可能有不同更新节奏，不能仅根据数据库新版本已经发布就推断所有扩展均已适配。[repmgr 安装要求](https://www.repmgr.org/docs/5.5/install-requirements.html)、[Pgpool-II 文档](https://www.pgpool.net/docs/4.7/en/html/)。

## 2. 按四层理解

| 层 | 组件 | 核心责任 |
| --- | --- | --- |
| 数据 | PostgreSQL Primary/Standby | WAL 生成、发送、持久化、回放与事务可见性 |
| 复制管理 | repmgr / repmgrd | 节点元数据、复制拓扑、检测及按策略协调切换 |
| 访问入口 | Pgpool-II | 连接管理、后端健康视图、SQL 路由和可选负载均衡 |
| 编排 | Kubernetes / Helm | 进程重建、服务发现、存储挂载和配置分发 |

没有哪一层单独包办数据安全。异步复制可能存在数据损失窗口，代理摘流不能保证旧主停止写入，Pod 重建也不意味着旧数据目录自动变成正确的 Standby。

## 3. 阅读顺序

1. [组件、复制与请求路径](./01-复制管理接入代理与请求路径.md)：先理解一条 SQL 和一段 WAL 分别去哪。
2. [检测、切主、隔离与重新加入](./02-故障检测主备切换旧主隔离与重新加入.md)：把故障恢复拆成有前置条件的步骤。
3. [Kubernetes、日志、备份与排障](./03-Kubernetes配置日志备份与分层排障.md)：识别 Chart 封装后的真实对象和证据。

前置基础是 [流复制与同步复制](../04-ha-dr/13-PostgreSQL流复制同步复制Slot与Hot-Standby.md)、[WAL 与 Timeline](../02-storage-concurrency/08-PostgreSQL-WAL-Commit-Checkpoint恢复与Timeline.md)。与另一种自动管理路线对照时，阅读 [Patroni 与 etcd](../04-ha-dr/14-Patroni-etcd-HAProxy与自动故障转移.md)，不要在同一套实例上让两个独立控制者同时晋升。

## 4. 自检与答案

1. **Pgpool-II 有三个实例，数据库就有三份可靠副本吗？** 不是。代理实例不是数据副本，数据持久性取决于 PostgreSQL 及存储。
2. **repmgr 的 witness 是数据仲裁副本吗？** 它提供可见性辅助，不复制业务 WAL，不能当作可晋升的数据节点或通用 Raft 多数派。
3. **为什么此处不用最新数据库版本写所有示例？** 组件组合的兼容性比单组件版本新旧更重要，必须选择有支持依据的基线。
