---
title: "SAN 与多路径学习路线"
sidebar_label: "00. SAN 与多路径学习路线"
sidebar_position: 0
description: "从块存储、FC/iSCSI 到 LUN 映射、多路径、ALUA 和故障恢复，理解存储网络。"
tags: [SAN, iSCSI, Fibre Channel, Multipath]
---

# SAN 与多路径学习路线

SAN 提供面向块设备的存储访问。FC 与 iSCSI 可以承载相应 SCSI 交互，客户端看到块设备后还需分区/文件系统或数据库管理；它不是 NFS 文件共享，也不是对象存储。

## 1. 学习顺序

[协议和设备身份](./01-FC-iSCSI-HBA-IQN-WWPN与LUN路径.md) → [多路径和 ALUA](./02-DM-Multipath-WWID-ALUA与路径切换.md) → [容量、挂载与故障](./03-扩容超时持久保留与数据恢复边界.md)。

先复用 [SCSI/SATA/NVMe](../../operating-systems/linux/system-internals/06-block-io/06-SCSI-SATA与NVMe.md) 和 Linux I/O，再学习网络与阵列控制器；NVMe-oF 不自动使用同一套 SCSI/DM 多路径机制。

## 2. 阅读范围

不连接阵列、不发现/登录 Target、不扫描或删除设备、不格式化文件系统；命令只解释查询形态。Zone、LUN Mapping、阵列型号和 HBA 兼容性按真实设备手册，不编造某厂商 CLI。[Linux SCSI](https://www.kernel.org/doc/html/latest/scsi/index.html)、[DM Multipath](https://docs.redhat.com/en/documentation/red_hat_enterprise_linux/9/html/configuring_device_mapper_multipath/)。

### 2.1 思考与答案 {/* #思考与答案 */}

**问：同一个 LUN 从两条路径出现，是否等于两块独立盘？**

答：不是，它们可能是同一后端数据对象的多条访问路径，应按稳定 WWID 识别和聚合。

**问：SAN 已有双控和 RAID，是否还需要备份？**

答：需要，硬件冗余不保护所有误删、逻辑损坏、账号失陷或整个阵列故障。
