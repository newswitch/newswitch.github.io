---
title: "Windows SID、访问令牌、ACL、UAC 与远程身份"
sidebar_label: "02. Windows SID、访问令牌、ACL、UAC 与远程身份"
sidebar_position: 2
description: "从身份生成访问令牌到对象 ACL 检查，理解 Windows 本地与远程权限、服务账户以及最小授权。"
tags: ["Windows", "ACL", "身份"]
---

# Windows SID、访问令牌、ACL、UAC 与远程身份

## 1. 名称、身份与权限不是一回事

用户名用于识别和展示，SID（安全标识符）才是 Windows 授权的重要身份坐标。登录后系统创建访问令牌，包含用户、组、特权及完整性级别等信息；进程线程使用有效安全上下文访问对象时，系统结合对象安全描述符判断是否允许。

改名不等于换了身份，同名本地账户在两台机器上也不必然是同一个 SID。概念依据见 [Access Tokens](https://learn.microsoft.com/en-us/windows/win32/secauthz/access-tokens) 和 [Access Control](https://learn.microsoft.com/en-us/windows/win32/secauthz/access-control)。

## 2. 一次文件访问怎样判定

应用发起打开文件请求，系统确定有效令牌，检查路径和目标对象的安全描述符及请求的访问类型，再执行读取或写入。DACL 中的 ACE 描述允许或拒绝；继承、组成员关系、显式条目及适用范围共同参与判断。

“Deny 永远压过一切”过于粗糙：ACL 顺序与继承类别也有意义，不能靠一句口号手工重排。空 DACL 和没有 DACL 的含义不同，更不能通过清空安全描述符来修复拒绝访问。

```powershell
whoami /user
whoami /groups
whoami /priv
Get-Acl -LiteralPath 'C:\Data\Reports' |
  Select-Object Owner, AccessToString
icacls 'C:\Data\Reports'
```

这些命令读取当前身份或 ACL，不授权。路径为目标机已有目录示例；服务身份要从服务配置查询，不能用管理员终端的 `whoami` 代表服务进程。

示例条目 `CONTOSO\report-readers:(OI)(CI)(RX)` 中，OI/CI 涉及文件/子目录继承，RX 是读取与执行；实际有效权限还要考虑其他条目和共享层。

## 3. 文件共享有两层检查

SMB 访问通常同时受共享权限与 NTFS 权限约束，网络、认证和协议还在它们之前。共享层允许不等于文件层允许，本地能读不等于远端能读。诊断应保存：客户端身份、目标服务器、共享名、实际文件路径、认证机制与拒绝事件。

不要用 `Everyone:FullControl` 同时改两层来“证明权限问题解决”。它会扩大访问面，并破坏原有证据。

## 4. UAC 为什么让管理员也被拒绝

管理员组成员可以运行未提升进程；该进程的令牌不等于提升后的管理令牌。UAC 提升改变的是具体运行上下文，不是永久把所有用户进程变成管理员。[UAC 工作原理](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/user-account-control/how-it-works)。

服务也不是默认都需要 LocalSystem。优先按资源需要选择专用服务身份，减少机器级特权；账户有权登录不表示有权读取业务密钥。

## 5. 远程身份与双跳

管理员从 A 通过 WinRM 进入 B，再访问 C 上的共享，是两次认证。第一次认证成功不保证凭据可以委派到第二个目标，这就是常见双跳边界。应设计目标服务身份、受限委派或明确的凭据转交方案，而不是关闭认证或把所有主机加入信任列表。

同样，知道 IP 不等于能够用主机名对应的 Kerberos 服务身份完成认证；DNS、SPN、时间和域关系应按实际认证路径核对。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：为什么管理员运行正常，计划任务执行却无法写目录？**

答：先比较任务账户、登录方式、是否提升、工作目录和目标 ACL。它们与交互会话可能不同；不要先给整块磁盘完全控制。

**问：文件 ACL 允许，SMB 仍拒绝，是否一定是网络问题？**

答：不是。共享权限、认证身份、协议要求及路径解析都可能阻断；按连接、认证、共享、NTFS 的顺序取证。
