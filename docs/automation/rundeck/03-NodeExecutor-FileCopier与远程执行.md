---
title: "Rundeck Node Executor、File Copier 与远程执行"
sidebar_label: "03. 远程执行与文件传输"
sidebar_position: 3
description: "理解 Node Executor 与 File Copier，安全使用 SSH、WinRM、API 和插件执行远程命令。"
tags: [Rundeck, Node Executor, SSH, WinRM, Remote Execution]
---

# Rundeck Node Executor、File Copier 与远程执行

## 1. 两类插件

Node Executor 决定如何在目标执行命令；File Copier 决定如何传输脚本或文件。两者可独立配置，凭据、Host Key、代理和超时必须匹配。

## 2. SSH 安全

- 使用专用账户和最小 sudo 规则，不共享 Root 私钥；
- 强制验证 Host Key，主机替换有受控更新流程；
- 私钥/证书从 Key Storage 或短期 CA 获取；
- 限制跳板、来源网络和可执行命令；
- 连接、握手、命令和空闲超时分别设置；
- 禁止把密码放在 Node 属性、Option 默认值和命令参数。

## 3. 命令构造

Option 或 Node 属性属于不可信输入。优先调用参数化脚本/API；Shell 中使用参数数组/严格引用和允许列表，不拼接 `sh -c "...${option}..."`。

## 4. 脚本传输

脚本生成校验和和版本，上传到受限临时目录，设置最小权限，执行后清理。目标不可执行或网络中断时，清理也必须幂等；不要把 Secret 嵌入脚本文件。

## 5. Windows 与 API

WinRM 需明确 TLS、认证和 PowerShell 编码/退出码。API 型 Executor 使用 HTTPS、短期 Token、请求超时、幂等键和状态查询；HTTP 200 不一定代表异步任务完成。

## 6. 退出结果

Rundeck 主要根据插件/进程状态判断 Step 成败。脚本必须正确返回非零退出码，并将结构化结果写到受控输出；只打印“FAILED”再返回 0 会被当成功。

## 7. 排障

按 DNS/TCP/TLS、认证、Host Key/权限、传输、远端 Shell、sudo/环境、命令退出码和日志回传逐层定位。用同一服务身份在隔离节点复现，不复制生产私钥到个人主机。

## 8. 上传、启动与收回结果不是同一次确认

执行一个脚本通常涉及文件传输和命令启动两个职责。文件成功到达目标不证明它被执行；远端进程返回成功，也不证明日志和平台终态已持久保存。Node Executor与File Copier的实现、网络和身份需分别核对。

```text
固定脚本/参数 → Copier传到受控位置 → 校验版本与权限
→ Executor启动远端进程 → 收集退出码与输出
→ 平台保存Step/Node结果 → 清理临时对象
```

断连发生在启动之前，通常还没有业务效果；发生在启动之后，远端可能继续运行。使用业务操作ID查询结果，比仅凭SSH连接断开决定重跑更安全。脚本的幂等、目标进程生命周期和退出码约定属于执行契约，不由SSH自动提供。插件入口见[Rundeck文档](https://docs.rundeck.com/docs/manual/jobs/)。

## 9. 理解检查与答案

**问题：日志已经打印完成但平台失败，能否直接再执行？**

答案：不能，先核对远端业务结果、退出码与回传阶段；平台失败可能仅是连接或日志保存失败。

**问题：脚本上传权限正确，为什么仍可能不能运行？**

答案：还可能有执行身份、解释器、挂载选项、路径、环境或sudo规则问题，需定位启动失败的具体层。
