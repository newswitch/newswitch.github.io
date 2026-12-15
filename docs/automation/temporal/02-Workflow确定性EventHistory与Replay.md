---
title: "Temporal Workflow 确定性、Event History 与 Replay"
sidebar_label: "02. 确定性、History 与 Replay"
sidebar_position: 2
description: "理解 Workflow 状态如何由 Event History Replay 恢复，以及非确定性代码为什么会破坏长期运行。"
tags: [Temporal, Determinism, Event History, Replay, Workflow]
---

# Temporal Workflow 确定性、Event History 与 Replay

## 1. Replay 心智模型

Workflow Worker不依赖进程内对象永久保存。缓存命中时可以从已有执行状态处理新事件；在进程重启、缓存驱逐等需要重建状态的路径中，SDK重放History，恢复到新的决策点。不能把每个Workflow Task都理解成必然从头计算全部历史。

```text
相同 Workflow 代码 + 相同 History
→ 必须产生相同 Command 序列
```

否则出现非确定性错误，Workflow 无法继续。

## 2. Workflow 中不能直接做什么

- 直接调用 HTTP、数据库、文件系统；
- 使用普通墙上时钟或随机源；
- 创建非 SDK 管理的线程/协程；
- 依赖无序集合遍历和全局可变状态；
- 读取每次 Replay 可能变化的环境变量；
- 直接发送通知或写外部系统。

这些动作放入 Activity；时间、随机、并发使用 SDK 的确定性 API。

## 3. Replay 不是重复副作用

已完成 Activity 的结果记录在 History。Replay 时 SDK 返回历史结果，不再次执行 Activity。只有新的调度或重试 Task 才可能调用 Activity Worker。

## 4. History 是事实记录

History 包含 Workflow/Activity 调度、结果、Timer、Signal、Update 等事件。它可能包含输入输出 Payload，因此要限制数据大小并加密敏感内容。

## 5. 代码变更风险

如果旧代码先调度 A 再 B，新代码改为 B 再 A，正在运行的旧 History 由新 Worker Replay 时会不匹配。使用版本兼容机制、Worker 路由或安全的代码变更模式，不能像无状态 HTTP 服务一样任意替换。

## 6. 验证方法

保存生产脱敏 History，用新代码执行 Replay Test；测试分支、Timer、Signal 顺序和已运行多个版本。只有新启动 Workflow 通过单元测试不够。

## 7. 重放的是决定，不是再次发送所有请求

设逻辑为“执行检查A → 等待1小时 → 执行变更B”。History已有A完成和Timer启动记录，Worker此时重启：

```text
代码再次走到A → SDK取历史结果，不再调用外部检查
代码再次走到Timer → 与历史Timer对应，保留持久等待
Timer到期事件出现 → Workflow Task继续 → 产生调度B的Command
```

若新代码把A改成另一个Activity或在旧Timer之前插入新的外部操作，生成的决定可能与已有History不匹配。差异不是一般“变量值不同”，而是无法将代码发出的命令解释成已经发生的事实。[Workflow执行](https://docs.temporal.io/workflow-execution)。

重放避免已记录的完成结果重复调用，但不能让Activity跨进程副作用天然恰好一次。Activity已写下游而完成回执丢失时，Service仍可能安排后续尝试；这由Activity幂等契约解决，不能把两种重复混为一谈。

## 8. 理解检查与答案

**问题：重启Worker后日志再次出现，能证明外部Activity再次执行吗？**

答案：不能。Workflow代码可能正在重放，应区分Replay日志、Activity尝试记录和外部操作ID，不能只按打印次数判断副作用。

**问题：Activity已完成的历史能否随便用新格式结果替代？**

答案：不能。旧Payload仍需被兼容代码和Converter解读，否则即使命令顺序未变也可能无法恢复业务状态。
