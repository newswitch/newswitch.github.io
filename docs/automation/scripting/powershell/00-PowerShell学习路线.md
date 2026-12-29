---
title: "PowerShell 学习路线"
sidebar_label: "00. PowerShell 学习路线"
sidebar_position: 0
description: "从对象管道、语言和错误处理到远程执行、模块、安全与有界并发，系统学习 PowerShell 自动化。"
tags: ["PowerShell", "自动化"]
---

# PowerShell 学习路线

PowerShell 是语言、运行时与命令环境，不只是 Windows 上另一种 Bash。Cmdlet 常传递 .NET 对象，而不是逐行文本；脚本要同时处理 PowerShell 错误记录和外部程序退出码。

以 PowerShell 7.6 LTS 语义为主，Windows PowerShell 5.1 单独视为兼容目标。版本依据 [官方生命周期](https://learn.microsoft.com/en-us/powershell/scripting/install/powershell-support-lifecycle?view=powershell-7.6)，不使用 Preview；小版本补丁按目标机维护状态选择。

## 1. 阅读顺序

1. [对象管道与语言](./01-对象管道类型作用域与函数.md)：理解输出怎样成为下一个命令的输入。
2. [错误、文件与外部进程](./02-错误处理文件编码与原生命令.md)：让失败可识别、结果不被格式化破坏。
3. [模块、远程与安全](./03-模块WinRM-SSH凭据与最小权限.md)：界定命令来源和远端身份。
4. [并发、API 与测试](./04-有界并发API分页与可测试脚本.md)：从单机命令走向可靠工具。

系统对象与运维见 [Windows 系统管理](../../../operating-systems/windows/00-Windows系统管理学习路线.md)；SSH/SFTP/WinRM 的跨协议设计复用 [Python 远程执行](../python/02-cli-api-remote/08-SSH-SFTP-WinRM与远程执行.md)。

## 2. 先确认正在运行什么

```powershell
[pscustomobject]$PSVersionTable | Select-Object PSVersion, PSEdition, Platform
Get-Command Get-Process |
  Select-Object Name, CommandType, Source, Version
Get-Help Get-Process -Full
```

`pwsh` 与 `powershell.exe` 不应混为一个解释器；同名函数、别名、Cmdlet 和外部程序可能有不同参数。自动化固定解释器、模块来源及版本，不能依赖交互 Profile 恰好加载了某个函数。

## 3. 命令与示例边界

文中展示原理和命令；创建文件、调用 API、远程连接、安装模块和修改系统都只解释步骤。示例数据为合成，真实服务、凭据和资源不参与验证。

### 3.1 思考与答案 {/* #思考与答案 */}

**问：PowerShell 管道能否直接理解成 Bash 管道？**

答：只能类比组合方式，不能类比数据模型。Cmdlet 通常接收对象和属性；调用原生程序则还存在文本/字节与参数边界。

**问：安装 PowerShell 7 后，旧脚本是否必然兼容？**

答：不必然。.NET 运行时、模块、编码、平台接口及原生命令行为均可能不同，应针对原脚本的依赖和断言验证。
