---
title: "Lustre 部署目标、客户端、LNet 与故障域"
sidebar_label: "02. Lustre 部署目标、客户端、LNet 与故障域"
sidebar_position: 2
description: "给出规划、目标初始化、网络、挂载和验收的阶段，说明 HA、Fencing、客户端内核兼容与维护。"
tags: [Lustre, 并行文件系统, HPC]
---

# Lustre 部署目标、客户端、LNet 与故障域

## 1. 部署前的决定

规划 MGS/MDS/OSS、MDT/OST 后端、LNet 网络、客户端内核、包版本、容量、故障域和管理入口。LDISKFS/ZFS 等后端与发行版/内核支持必须查正式矩阵，不凭可以编译就宣布支持生产。[支持矩阵入口](https://wiki.lustre.org/Lustre_Release_Information)。

## 2. 阶段与危险动作

准备网络/时间/软件和后端，明确目标标识与设备，按手册初始化新 MDT/OST，启动并验证服务，再配置客户端与挂载，最后验证权限、布局、容量和恢复材料。

mkfs.lustre 等初始化会写后端，设备选错会损坏数据；本文不提供一条未绑定真实设备确认的格式化命令，也不执行安装/挂载。

## 3. 只读状态

```bash
lctl dl
lnetctl net show
lfs df -h /mnt/lustre
```

分别观察本机 Lustre 设备、LNet 网络和已挂载目标容量；执行权限与可用命令取决于角色/正式版本。看到网络条目不证明远端全部 Target 都可达。[Lustre 手册索引](https://wiki.lustre.org/Lustre_Manual)。

例如 lfs df -h 的容量行可读为下列教学摘录，UUID 和容量为合成：

```text
UUID                      bytes  Used   Available  Use%  Mounted on
learning-MDT0000_UUID      100G   20G    80G        20%   /mnt/lustre[MDT:0]
learning-OST0000_UUID      10T    7T     3T         70%   /mnt/lustre[OST:0]
learning-OST0001_UUID      10T    2T     8T         20%   /mnt/lustre[OST:1]
```

MDT 的空间/文件数量限制与 OST 的数据空间分别观察。两个 OST 总体还有空间，OST0 仍可能先因布局倾斜变满；总容量不是每个文件都可用的容量。这里没列 inode，也没证明目标可恢复或访问性能正常。

## 4. HA 与 Fencing

元数据或数据目标接管需要后端可达、服务身份/目标一致、受支持集群管理与旧节点隔离。两台主机能看同一个块设备，不代表它们可同时无协调服务同一目标。

Fencing 失败时宁可明确中断，也不能让两个写端对同一目标并发写。共享存储本身也是故障域，需要独立备份/保护。

## 5. 客户端与维护

内核模块、客户端和服务端版本有互操作限制，内核升级后模块无法加载也可能影响挂载。维护时安排客户端、目标、网络和恢复窗口，不把重启所有节点当滚动升级。

排空与恢复要确认正在运行的任务和 I/O，不能在活跃文件系统上做离线修复。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：两台 MDS 共用一个 MDT 后端，是否自动实现安全 HA？**

答：没有，还需受支持接管、锁和 Fencing，避免双写，后端共享只是前提之一。

**问：系统内核升级成功，为何 Lustre 挂载失败？**

答：客户端模块、内核 ABI、包和支持矩阵可能不匹配，OS 启动不等于文件系统客户端就绪。
