---
title: "FC、iSCSI、HBA、IQN、WWPN 与 LUN 路径"
sidebar_label: "01. FC、iSCSI、HBA、IQN、WWPN 与 LUN 路径"
sidebar_position: 1
description: "解释 Initiator、Target、LUN、FC Fabric 与 iSCSI 会话，区分网络发现、映射授权和设备识别。"
tags: [SAN, iSCSI, Fibre Channel, Multipath]
---

# FC、iSCSI、HBA、IQN、WWPN 与 LUN 路径

## 1. 一次块请求

```text
应用/文件系统 → Linux Block/SCSI → Initiator
→ FC Fabric 或 TCP/IP → Target/控制器 → LUN/后端介质
```

Initiator 发起命令，Target 接受访问，LUN 标识相应逻辑单元。应用通常不直接管理每个物理硬盘，阵列在后面组织 RAID/池/卷。

## 2. FC 的身份与隔离

HBA 端口通过 WWPN 识别，交换 Fabric 上 Zoning 控制可见/通信关系，阵列 LUN Mapping/Masking 控制向哪些 Initiator 暴露卷。看到 Target 不表示获得 LUN 授权，能识别 LUN 也不表示应该立即格式化。

双 Fabric 设计应避免共同交换、端口、供电和控制器故障点；“两根线”不必然构成两个独立故障域。

## 3. iSCSI 的身份与会话

IQN 等标识 Initiator/Target，Portal 表达相应 IP/端口访问点，会话/连接承载命令。TCP 可达、Discovery 成功、Login 成功与设备可读写是不同阶段。CHAP 用于认证，不等于业务载荷加密，网络隔离和传输保护仍需独立设计。[Linux Target](https://www.kernel.org/doc/html/latest/target/index.html)、[iSCSI 文档](https://github.com/open-iscsi/open-iscsi)。

## 4. 只读查询

```bash
iscsiadm -m session -P 3
lsblk -o NAME,TYPE,SIZE,WWN,SERIAL,FSTYPE,MOUNTPOINTS
```

前者查询已有会话详情，不执行 Discovery/Login/Logout；需系统已安装工具且具备读取权限。后者对应设备、稳定身份、文件系统和挂载。输出“一个会话有两条路径”不能凭字面自动判断阵列映射正确。

## 5. 端到端证据

记录 Host/HBA/Initiator、Target/Portal、Fabric/网络、LUN、WWID、Host Device、Multipath Map 和应用挂载。跨层编号可能不同，不凭 /dev/sdb 或 LUN 号单独识别唯一数据。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：FC Zone 配好了，为何仍没有磁盘？**

答：还需 HBA/链路、Target 状态、阵列映射、主机扫描与驱动等条件，Zone 只是一层可见性边界。

**问：iSCSI 使用 CHAP，是否就加密全部磁盘数据流量？**

答：不是，认证和传输加密是不同能力，需按网络与产品支持另行设计。
