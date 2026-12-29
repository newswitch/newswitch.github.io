---
title: "Nexus 制品仓库学习路线"
sidebar_label: "00. Nexus 制品仓库学习路线"
sidebar_position: 0
description: "从 Hosted、Proxy、Group 与 Blob Store，学习 Nexus 部署、Maven/npm/PyPI/OCI 接入、权限、清理、备份和排障。"
tags: [Nexus, 制品仓库, Maven, DevOps, 学习路线]
---

# Nexus 制品仓库学习路线

Nexus Repository 管理构建依赖和发布制品。它既能保存内部包，也能代理外部仓库并提供统一入口。它不替代 Git 源码管理、CI 执行器或数据库，也不能因为代理缓存命中就保证软件来源可信。

## 1. 学习顺序

| 顺序 | 文章 | 核心问题 |
| --- | --- | --- |
| 1 | [仓库与请求路径](./01-Hosted-Proxy-Group-Blob与依赖请求路径.md) | 下载、发布、元数据和缓存分别走哪里 |
| 2 | [部署与版本](./02-容器部署数据库版本与安全初始化.md) | 进程、数据库、Blob、Java 和初始化怎样配合 |
| 3 | [Maven 与 Gradle](./03-Maven-Gradle镜像发布凭据与依赖解析.md) | Mirror、Server ID、发布目标和本地缓存有什么关系 |
| 4 | [npm、PyPI 与容器](./04-npm-PyPI-Docker-OCI接入与协议差异.md) | 为什么这些客户端不能共用同一 URL 与认证 |
| 5 | [身份与供应链](./05-角色权限凭据供应链与CI边界.md) | 如何区分读取、发布、删除、管理和扫描 |
| 6 | [容量与恢复](./06-容量清理Blob回收与备份恢复.md) | 为什么清理后磁盘没降，为什么数据库与 Blob 要配套恢复 |
| 7 | [维护与排障](./07-监控升级高可用边界与故障排查.md) | 如何定位慢下载、404、401、只读和升级失败 |

Java 构建基础见 [Maven 依赖](../../../development/java/05-build-testing/03-Maven依赖Scope-BOM与冲突定位.md)，OCI 镜像治理可对照 [Harbor](../harbor/00-Harbor从零到精通学习路线.md)。Nexus 偏多格式依赖与制品管理，Harbor 偏 OCI 镜像及其治理；不必把相同基础重复写成两套。

## 2. 正式版本与版本能力

本组采用 **Nexus Repository 3.99.2**，正式发布于 2026-12-10，复核于 2026-12-14。该版本线要求 Java 25 或更高版本，不沿用旧 Java 8/11 部署说明；3.99.2还修正了高负载Snapshot删除时的Maven元数据重建问题。[正式说明](https://help.sonatype.com/en/sonatype-nexus-repository-3-99-0-release-notes.html)

Community Edition、Pro、Pro+ 与 Enterprise 的授权和能力不同。社区版不是“全部功能免费无限用”，HA、云 Blob、复制与部分安全能力不能按其他版本的截图默认启用。[版本能力](https://help.sonatype.com/en/nexus-repository-tiers-and-feature-availability.html)

## 3. 学习边界

学习环境仅绑定环回地址，配套 `examples/automation/nexus/` 提供 Compose 和 Maven 配置。它没有生产 TLS、完整权限、自动备份或 HA，仅适用于隔离学习环境。

理解本组后，应能解释一次依赖请求为什么命中缓存、回源或失败，能区分协议、身份、仓库规则和存储问题，并能说明一份制品的版本、校验和、来源和恢复材料。
