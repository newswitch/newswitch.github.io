---
title: "容量、清理、Blob 回收与备份恢复"
sidebar_label: "06. 容量、清理、Blob 回收与备份恢复"
sidebar_position: 6
description: "解释 Nexus Component/Asset/Blob 容量、Cleanup 与 Compact、容器引用保护，以及 H2/PostgreSQL 与 Blob 的一致恢复。"
tags: [Nexus, Blob, 清理, 容量规划, 备份]
---

# 容量、清理、Blob 回收与备份恢复

“组件看不到了”和“磁盘空间释放了”不是同一件事；“数据库备份成功”和“完整制品仓库可恢复”也不是同一件事。Nexus 的内容引用、逻辑删除和底层字节必须一起维护。

## 1. 容量要分对象与生命周期

Hosted 保存内部发布，Proxy 保存外部缓存，数据库保存元数据，日志与临时目录也占空间。镜像的 Layer 可能被多个 Manifest 引用，不能简单把每个 Tag 的显示大小相加当成实际占用。

假设保留窗口内新制品有效增长 300 GiB、代理缓存 100 GiB、数据库 20 GiB、临时及维护空间 40 GiB，合计 460 GiB；按 70% 目标水位估算约需 657.14 GiB。这是合成预算，实际还要测增长、共享对象、备份和故障余量。

## 2. Cleanup 为什么不立即释放磁盘

Cleanup Policy 根据时间、使用等条件筛选并逻辑删除组件；后续相关任务处理孤立资产和引用，Compact Blob Store 才回收符合条件的物理内容。不同格式、存储后端和任务保留设置会影响实际时间。[清理策略](https://help.sonatype.com/en/cleanup-policies.html)

```text
策略筛选候选
→ 逻辑删除组件/资产
→ 按格式处理不再使用的对象
→ Compact 与保留窗口
→ 存储后端实际空间变化
```

因此先查策略、任务结果、引用与保留条件，不直接进入 Blob 目录删除“大文件”。数据库仍引用的 Blob 被手工删除，会导致下载失败，且可能无法凭数据库恢复字节。

## 3. 删除策略必须保护可部署版本

不能只按“最近未下载”决定是否可删。灾备版本、长期支持版本和按 Digest 固定的镜像，可能很久没有请求但仍是有效恢复材料。应维护保留清单并先预览受影响范围。

Docker/OCI 的 Tag、Manifest、Index 与 Layer 需要按引用关系判断；未带 Tag 的 Digest 引用也可能被部署使用。清理与镜像保留规则必须覆盖这一点，不能把“无标签”等同于垃圾。

3.99 引入的 Hosted Trash/Recovery 是特定版本和 Edition 能力，并非 Community 的通用灾备；清空回收区或物理回收后还需要独立备份，不能把可撤销删除当成跨故障域备份。

## 4. 恢复材料必须配套

```mermaid
flowchart TB
  B[一次受控备份集] --> D[元数据库]
  B --> S[对应 Blob Store]
  B --> C[配置与版本]
  B --> K[加密密钥与身份恢复材料]
  D --> R[独立环境恢复]
  S --> R
  C --> R
  K --> R
  R --> V[授权下载及校验和验证]
```

元数据库、Blob、配置和加密相关材料应有明确的一致性边界。数据库恢复到昨天，而 Blob 只剩今天清理后的内容，可能产生悬空引用；只恢复 Blob，又可能没有正确元数据和权限。

H2 推荐按官方流程停服务后备份完整数据库目录、配置和对应 Blob；在线 H2 备份任务有自己的写入暂停与配套要求，不能直接复制运行中的单个数据库文件。[H2 备份](https://help.sonatype.com/en/configure-and-run-the-backup-task.html)

PostgreSQL 使用数据库原生备份，但在线读取也可能改变 Nexus 元数据。官方说明 PostgreSQL 部署没有通用的全局只读模式；要求最强数据库/Blob 一致性时，应停止 Nexus 后进行受控备份。不能把“只禁止上传”当成完全停止元数据变化。[PostgreSQL 备份](https://help.sonatype.com/en/back-up-and-restore-postgresql-backed-deployments.html)

## 5. 怎样验证备份

记录版本、数据目录、备份集 ID、数据库恢复点、Blob 清单、加密和配置材料；在独立目标按兼容版本恢复，再验证登录、权限、代表性组件、下载 Hash、元数据和不同包格式。

`examples/automation/nexus/recovery-manifest.example.json` 只是备份记录结构示意。几个 ID 相同不证明实际字节一致，仍需真实快照边界、备份校验与恢复读取。备份记录不能代替备份本身。

恢复前停止使用目标目录的服务，验证目标确实独立，并保留原数据。不要让恢复实例直接写原生产 Blob；不同版本升级过的 Schema 和加密材料也不能随意混搭。

## 6. 理解检查与答案

**问题：Cleanup 成功，磁盘不降，就应手动删 Blob 吗？**

答案：不应该。逻辑删除、孤立对象处理、Compact、保留时间和存储回收是不同阶段，应按任务与引用证据排查。

**问题：只禁止上传后，能认定 PostgreSQL 与 Blob 完全不再变化吗？**

答案：不能，正常下载等活动也可能修改元数据。最强一致备份应按官方受控停服务方案处理。

**问题：备份清单显示同一备份集 ID，是否证明恢复成功？**

答案：不能，它只是元信息检查。必须实际恢复并验证关键制品、Hash、权限与客户端行为。
