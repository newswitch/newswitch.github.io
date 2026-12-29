---
title: "PowerShell 模块、WinRM、SSH、凭据与最小权限"
sidebar_label: "03. PowerShell 模块、WinRM、SSH、凭据与最小权限"
sidebar_position: 3
description: "理解模块解析、远程对象序列化和受限端点，区分执行策略、代码签名、身份授权与秘密保护。"
tags: ["PowerShell", "WinRM", "安全"]
---

# PowerShell 模块、WinRM、SSH、凭据与最小权限

## 1. 模块是供应链，不是复制命令名

模块提供 Cmdlet、函数、类型与依赖。相同命令名可能由不同模块导出，版本和来源都影响行为。

```powershell
Get-Module -ListAvailable |
  Select-Object Name, Version, Path
Get-Command Invoke-Command |
  Select-Object Name, Source, Version, CommandType
```

自动化应固定依赖、可信仓库、摘要/签名策略与兼容版本；安装模块是代码执行边界，不在读文章时顺带从未知源安装。解释器版本升级也可能改变 .NET 依赖可用性。[模块概念](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_modules?view=powershell-7.6)。

## 2. WinRM 和 SSH 是传输，不替你决定业务权限

PowerShell Remoting 可以通过 WSMan/WinRM，或在配置受支持端点后通过 SSH。它们使用不同的身份、加密与会话配置路径。远程端实际运行哪个 PowerShell、加载哪些模块、使用什么服务账户，都需要确认。

以下只展示调用形态，不在本机建立会话：

```powershell
Invoke-Command -ComputerName win01.example.internal -ScriptBlock {
  Get-Service -Name Spooler | Select-Object Name, Status
}
```

此形态适用已配置、授权的 WSMan 环境。它不是 SSH 调用；不能通过关闭证书检查或启用明文来消除握手错误。认证成功也不代表可以访问远端文件、网络共享或第二跳系统。[远程执行概念](https://learn.microsoft.com/en-us/powershell/scripting/security/remoting/powershell-remoting-overview?view=powershell-7.6)。

## 3. 远程对象不一定有原方法

对象跨进程序列化后，通常成为属性快照，而不是具有所有原方法的活对象。需要在远端完成的操作放入远程 ScriptBlock，返回少量、带版本的结果对象；不要在本地对反序列化后的服务对象调用停止方法并假定能控制远端。

结果至少包含目标、采集时间、动作名称、状态、错误分类和有限证据。网络超时代表结果未知时，应查询远端状态，而不是盲目再执行一次有副作用的动作。

## 4. Execution Policy 不等于安全沙箱

执行策略有助于约束脚本加载体验，但不是阻止恶意代码的安全边界。签名用于验证发布者和内容，不替代运行权限、输入验证与工具授权。秘密不写进脚本、命令参数、Transcript 或 JSON 日志。[执行策略](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-7.6)。

`SecureString` 和 `PSCredential` 也不意味着所有导出文件都能安全跨机器共享；保护机制受平台和导出方式影响。自动化优先短期身份、受管秘密与受限目标。

## 5. 用 JEA 收窄操作面

JEA（Just Enough Administration）把远程端点允许的命令、参数、角色和运行身份明确化。它不是给用户管理员后再要求其自律；端点设计要防止通过任意脚本、文件路径或命令转发逃逸到更宽的操作面。[JEA](https://learn.microsoft.com/en-us/powershell/scripting/security/remoting/jea/overview?view=powershell-7.6)。

先允许固定只读诊断，再按业务需要增加明确动作；读日志也可能泄露秘密，因此输出同样需要约束。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：远程返回的服务对象为何没有预期方法？**

答：它通常是序列化属性快照。应在远端执行受支持操作，再返回结果，而不是假设保留跨机器活对象代理。

**问：设置 AllSigned 是否就能安全执行任意已签名脚本？**

答：不能。还需信任签名者、检查脚本职责、最小权限、输入与副作用；签名不是代码正确或行为安全的证明。
