---
title: "Windows 系统管理学习路线"
sidebar_label: "00. Windows 系统管理学习路线"
sidebar_position: 0
description: "从启动、进程、服务、身份权限到存储、网络、事件与恢复，建立 Windows Server 的系统管理与诊断主线。"
tags: ["Windows", "操作系统", "PowerShell"]
---

# Windows 系统管理学习路线

Windows 和 Linux 都提供进程、虚拟内存、文件系统和网络，但管理对象、权限模型和诊断接口不同。把 `systemctl` 机械换成 `Get-Service`，不能解释服务账户、访问令牌、事件通道或注册表的影响。

本组以 Windows Server 2025 的通用管理机制为背景，不展开 Active Directory、Exchange 等未指定服务器角色。PowerShell 7.6 LTS 与 Windows PowerShell 5.1 是不同运行环境；Windows 专用模块能否在 7 中运行要逐模块核对，不能因为命令名相同就认定兼容。[Windows Server 文档](https://learn.microsoft.com/en-us/windows-server/)、[PowerShell 生命周期](https://learn.microsoft.com/en-us/powershell/scripting/install/powershell-support-lifecycle?view=powershell-7.6)。

## 1. 阅读顺序

| 顺序 | 文章 | 应掌握的判断 |
| --- | --- | --- |
| 1 | [启动、进程与服务](./01-启动进程服务注册表与驱动.md) | 系统启动、服务 Running 与业务就绪不是同一件事 |
| 2 | [身份与权限](./02-SID访问令牌ACL-UAC与远程身份.md) | 谁在操作、用什么令牌、对哪个对象拥有何种权限 |
| 3 | [资源与性能](./03-内存存储网络与性能计数器.md) | CPU、提交量、工作集、磁盘延迟及连接等待如何关联 |
| 4 | [事件、维护与恢复](./04-事件日志补丁备份与故障证据.md) | 如何从时间线取证，区分修复、回退与数据恢复 |

先学 [PowerShell](../../automation/scripting/powershell/00-PowerShell学习路线.md) 的对象管道，再理解本组管理命令；不要把格式化后的屏幕文本当成稳定接口。

## 2. 系统调用到业务请求

```mermaid
flowchart LR
  A["用户 / 远程身份"] --> B["访问令牌与权限检查"]
  B --> C["应用进程 / Windows 服务"]
  C --> D["内核：调度、内存、I/O"]
  D --> E["驱动与设备"]
  C --> F["事件、性能计数器与业务日志"]
```

权限失败发生在对象访问之前，I/O 排队发生在请求提交之后；两者都可能被应用包装成“启动失败”。先找到失败层，再决定应看安全事件、服务事件还是设备与应用日志。

## 3. 阅读命令的约定

本组的 `Get-*`、`wevtutil qe` 和查询型命令用于解释证据。启动服务、改 ACL、装补丁和恢复备份会改变状态，不与查询混在同一个可直接复制的脚本里。实例名称、地址、进程 ID 和计数器输出均为示例；没有执行系统管理操作。

### 3.1 思考与答案 {/* #思考与答案 */}

**问：熟悉 Windows 桌面操作，是否等于熟悉 Windows Server 运维？**

答：不等于。服务器还涉及服务身份、非交互会话、远程管理、更新窗口、持久数据和可恢复性；图形界面能完成一次操作，不代表已经理解其权限、配置和失败边界。

**问：学习顺序为何先讲进程和身份，再讲调优？**

答：必须先确定实际执行者和资源归属，才能解释是谁分配内存、谁打开文件、哪个账户被拒绝；否则调大资源可能掩盖真正的权限或依赖故障。
