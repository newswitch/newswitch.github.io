---
title: "PowerShell 有界并发、API 分页与可测试脚本"
sidebar_label: "04. PowerShell 有界并发、API 分页与可测试脚本"
sidebar_position: 4
description: "从任务预算、超时、分页和重试到结果契约，设计可测试的 PowerShell 巡检工具而不实际连接外部系统。"
tags: ["PowerShell", "并发", "API"]
---

# PowerShell 有界并发、API 分页与可测试脚本

## 1. 并发首先是资源预算

100 台机器各执行一次 3 秒查询，串行约需 300 秒；并发 10 的理想下界约 30 秒，但真实速度受连接、认证、限流和慢目标影响。提高并发不会缩短单个下游请求的实际工作量，反而可能耗尽跳板机或服务连接池。

PowerShell 7 的 `ForEach-Object -Parallel` 使用运行空间执行，不应依赖调用者的隐式变量和已加载会话。显式传值，限制并发，返回对象，不在多个任务中并发追加同一个 CSV。[Parallel 参数](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/foreach-object?view=powershell-7.6)。

以下仅处理合成记录，不执行网络请求：

```powershell
$targets = @('node-a', 'node-b')
$results = $targets | ForEach-Object -Parallel {
  [pscustomobject]@{
    Target = $_
    Status = 'not-probed'
    LatencyMs = $null
  }
} -ThrottleLimit 2
$results | Sort-Object Target
```

并发输出顺序不保证等于输入顺序。用目标 ID 关联，不用“第几行”关联。

## 2. 超时与取消不是同一个动作

整体超时决定任务何时不再等待；连接/读取/命令超时决定某一步的预算。取消本地任务不保证远端副作用停止。变更任务需要远端任务 ID、幂等键、状态查询和取消协议；只读巡检也应避免超时后继续无限占用连接。

总预算分给连接、握手、请求、重试与结果整理；每次重试复用剩余预算，而不是重新获得一整份无限延长任务。

## 3. API 分页如何正确结束

列表 API 可能返回 Next Token、Page Number 或 Link Header。以该 API 的结束契约为准，不以“本页数量小于预期”普遍判断结束。固定查询条件、账号/地域/时间窗，检测重复 Token，并记录游标与已处理对象 ID。

只读重试也需要区分：429/暂时网络错误可能重试；认证失败和非法参数通常不能靠重试解决。写请求超时则可能已经成功，必须先确认结果。遵守 Retry-After、指数退避与抖动，不能把所有错误都每秒重试。

## 4. 结果对象先于展示

```powershell
function New-ProbeResult {
  param([string]$Target, [bool]$Success, [string]$ErrorCode)
  [pscustomobject]@{
    SchemaVersion = 1
    Target = $Target
    Success = $Success
    ErrorCode = $ErrorCode
  }
}
```

真实工具还应加入 UTC 时间、采集方法、时长与有限证据。认证失败不是目标服务 Down，采样缺失不是数值 0；状态至少区分成功、业务异常、采集失败与未检查。

## 5. 测试什么

把参数校验、分页合并、分类和输出构建写成不访问外部系统的函数。用合成输入测试空列表、重复页、部分失败、超时、未知字段和秘密脱敏；Pester 可用于断言与 Mock，但 Mock 成功不等于真实 WinRM/API 验证。[Pester 文档](https://pester.dev/docs/quick-start)。

集成验证另需隔离目标、授权身份和目标产品。文章中的纯函数不能证明权限、TLS、网络和远程取消已经正确。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：并发从 10 调到 100 后反而更慢，可能是什么原因？**

答：认证、连接池、目标限流、CPU/内存或跳板机达到瓶颈；比较各阶段等待和错误率，而不是只比较任务数量。

**问：API 请求超时后，是否可以立即重发创建动作？**

答：不能默认重发。结果可能已落地，应先用请求 ID/幂等键查询状态；没有安全重试契约时报告结果未知。
