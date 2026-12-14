---
title: "DM Multipath、WWID、ALUA 与路径切换"
sidebar_label: "02. DM Multipath、WWID、ALUA 与路径切换"
sidebar_position: 2
description: "解释同一 LUN 的多条路径、持久标识、路径组和故障策略，避免把所有路径故障变成无限 I/O 阻塞。"
tags: [SAN, iSCSI, Fibre Channel, Multipath]
---

# DM Multipath、WWID、ALUA 与路径切换

## 1. 聚合的是路径，不是复制数据

DM Multipath 根据稳定设备身份把访问同一 LUN 的多条底层设备路径聚合为一个映射。应用应使用受管理的稳定映射/文件系统身份，不直接绑某条会随重启变化的 /dev/sdX。

WWID 表达后端设备身份，mpatha 等友好别名可能依赖本地主机配置；不能据两个主机都叫 mpatha 推断它们是同一个卷。[Multipath](https://docs.redhat.com/en/documentation/red_hat_enterprise_linux/9/html/configuring_device_mapper_multipath/)。

## 2. 查看路径状态

```bash
multipath -ll
multipathd show maps status
```

示例片段：

```text
learning-map (3600example0001) dm-3 VENDOR,MODEL
size=1.0T features='...' hwhandler='1 alua' wp=rw
... sdb ... active ready running
... sdc ... active ready running
```

WWID、厂商和状态为教学占位。每层 active/ready/running 的含义来自对应工具和 Checker，不凭一个单词说明全部硬件健康；需要核对真实阵列支持配置。

## 3. ALUA 与优化路径

ALUA 描述阵列不同 Target Port Group 的访问状态。Active/Optimized 与可用但非优化路径的成本可能不同，Multipath 路径组与优先级根据阵列特性选择，不能把所有路径强行等价轮询。

不同阵列有不同 path_checker、prio、handler 与故障时序要求，应使用正式支持矩阵和设备配置，不从别家复制通用参数。[RHEL 配置说明](https://docs.redhat.com/en/documentation/red_hat_enterprise_linux/10/html/configuring_device_mapper_multipath/modifying-the-dm-multipath-configuration-file)。

## 4. 全路径失效怎么办

no_path_retry、queue_if_no_path 及 SCSI/传输超时等组合影响是否排队、多久返回错误。无限排队可能让文件系统/数据库线程长期阻塞，应用超时并不自动撤销内核中的 I/O。

选快速失败还是等待恢复取决于集群与应用容错，不能一律设置为永远排队。还要考虑 Fencing、数据库 HA 与存储恢复时间，避免各层超时互相矛盾。

## 5. 单路径与整体故障

一条路径失败但聚合卷仍可读写，不代表无需处理，它降低冗余；全部路径恢复显示 ready，也不证明文件系统/数据库已经从错误恢复。告警分别覆盖路径冗余、卷 I/O 与应用状态。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：多路径是否会在两条链路上保存两份数据？**

答：不会，通常是访问同一后端 LUN 的多条通道；数据副本由阵列/存储系统管理。

**问：为什么 queue_if_no_path 不能无条件开启？**

答：全路径失效时可能无限阻塞上层，影响 HA、关闭和恢复，需要与应用/集群故障策略协调。
