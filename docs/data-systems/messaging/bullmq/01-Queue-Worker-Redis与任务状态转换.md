---
title: "BullMQ：Queue、Worker、Redis 与任务状态转换"
sidebar_label: "01. 组件与任务状态转换"
sidebar_position: 1
description: "沿一次后台任务解释生产、领取、执行、确认、事件与存储结构，并说明原子状态转换的边界。"
tags: [BullMQ, Redis, Lua, 任务队列]
---

# BullMQ：Queue、Worker、Redis 与任务状态转换

假设 API 收到“生成报表”的请求。同步生成可能占用几十秒，客户端断开后工作还可能继续。任务队列将受理和执行分离，但代价是引入异步状态、失败重试及结果查询。返回一个 Job ID 不等于报表已经生成，也不必然代表业务要求的持久化等级已经满足。

## 1. 谁负责什么

```mermaid
flowchart TD
  A[API / Producer] -->|添加 Job| Q[Queue API]
  Q --> R[Redis 后端<br/>任务数据 / 状态索引 / 锁 / 事件]
  W[Worker] <-->|领取 / 续锁 / 完成或失败| R
  W --> B[业务数据库 / 对象存储 / 外部 API]
  R --> E[QueueEvents]
  E --> O[状态订阅 / 监控]
```

`Queue` 是生产和查询任务的接口，不是一个独立消息代理进程。`Worker` 执行处理函数，需要与 Redis 协调任务所有权。`QueueEvents` 观察跨 Worker 的队列事件；它不是业务提交的唯一凭证。`FlowProducer` 用于表达父子任务依赖，不等于跨外部数据库的分布式事务。

Redis 后端用任务数据及状态索引保存生命周期，关键转换由 Lua 脚本在 Redis 内原子执行。这样可避免两个 Worker 同时把一个待领取任务当成自己的新任务，但不能把外部 HTTP 调用也包含在这次原子操作里。后端分层见[官方架构说明](https://docs.bullmq.io/guide/architecture)。

## 2. 一项任务怎样流动

```text
普通任务：wait → active → completed
执行失败：active → 等待重试/延迟 → active → failed（重试耗尽）
延迟任务：delayed → 到期后可领取 → active
依赖任务：waiting-children → 子任务满足条件 → 可领取
带优先级任务：prioritized → active
```

这些是生命周期示意，不是让应用直接移动 Redis key 的操作规程。延迟到期表示“不早于这个时间可执行”，不是硬实时定时器；Worker 饱和、限流或 Redis 不可用都能让开始时间更晚。父任务的失败处理还取决于依赖策略，不能假设所有子任务失败都会自动得到同一种结果。

领取顺序、开始顺序和完成顺序也不同。两个 Worker 同时处理任务，即使先领取 A，B 仍可能先完成。需要业务顺序时，应显式设计分区、串行化或业务版本约束。

## 3. 先看任务选项，不把示例当生产参数

以下为 Node.js ESM 教学片段，要求已在隔离项目中安装并锁定 BullMQ 6 的具体版本，配置有权限的 Redis。它**会创建任务**，不属于只读取证命令，不应直接连接生产队列运行。

```javascript
import { Queue } from 'bullmq';

const queue = new Queue('reports', {
  connection: {
    host: process.env.REDIS_HOST,
    port: Number(process.env.REDIS_PORT ?? 6379),
    username: process.env.REDIS_USERNAME,
    password: process.env.REDIS_PASSWORD,
  },
});

try {
  const job = await queue.add('build-report', { reportId: 'r-1001' }, {
    jobId: 'report-r-1001',
    attempts: 3,
    backoff: { type: 'exponential', delay: 1000 },
    removeOnComplete: { age: 86400, count: 10000 },
    removeOnFail: { age: 604800, count: 20000 },
  });
  console.log({ acceptedJobId: job.id });
} finally {
  await queue.close();
}
```

这里省略 TLS 和 Redis 拓扑配置，实际必须按服务要求补齐；凭据由安全的运行环境提供，不写进代码或日志。

| 选项 | 单位与作用 | 常见误解 |
| --- | --- | --- |
| `jobId` | 同队列任务标识，用于仍保留任务的去重等用途 | 不是永久业务唯一约束，任务删除后可能再次加入 |
| `attempts: 3` | 一般失败路径最多总计三次尝试 | 不是首次执行之外再重试三次，也不是全部故障窗口的绝对执行次数上限 |
| `backoff.delay` | 毫秒，指数退避的基准延迟 | 不是外部请求超时 |
| `removeOnComplete.age` | 秒，完成任务保留年龄 | 不是独立后台定时清理 SLA |
| `count` | 按配置限制保留数量 | 保留越多并不免费，会占用 Redis 内存 |

自动清理通常伴随新的任务完成/失败等处理触发，不能把保留年龄理解成到秒删除。任务数据宜保存业务 ID 和必要元信息，巨型文件放对象存储；敏感数据也不能因“只在队列里”就明文保存。

## 4. 原子领取为何仍然存在不确定窗口

```text
① Redis 确认领取，任务 active
② Worker 向外部服务写入报表
③ 外部服务提交成功
④ Worker 向 Redis 标记 completed
```

如果进程在③与④之间退出，Redis 不知道外部工作已经成功。为了恢复，系统可能再次执行；若选择永不重试，则可能永远遗漏实际上尚未完成的任务。这是确认边界造成的取舍，不是 Lua 原子性失效。

生产者也有类似窗口：Redis 已接受 `add`，响应返回前连接断开。客户端收到错误不一定意味着没入队，必须使用稳定业务标识、查询和对账处理不确定结果。

## 5. 事件适合观察，不适合作唯一账本

Worker 本地事件只反映该实例的观察。Redis 后端的 QueueEvents 使用 Streams 传播事件，并有长度保留与裁剪策略。断线后能否补到某条事件取决于保留窗口、读取位置和连接恢复，不能因此宣称任意时长离线都不丢历史。[官方事件说明](https://docs.bullmq.io/guide/events/)给出了 Stream 与裁剪选项。

持久业务状态应能从业务系统查询或对账；不能只在收到 `completed` 回调时才认定付款成功，更不能把重复回调再次当成业务指令。

## 6. 并发、限流与吞吐为什么不是同一件事

Worker 的 `concurrency` 限制该 Worker 同时处理的任务数；增加 Worker 副本可能增加总并发，还受全局配置及下游限制。等待 I/O 的任务可从合理并发获益，CPU 密集处理则可能阻塞 Node.js 事件循环，连锁续约都受到影响。

限流控制一段时间内允许开始多少工作，不能代替执行并发上限。假设任务平均执行 2 秒、到达率为每秒 20 个，稳态平均在处理/等待系统中的数量需要结合实际响应时间按 Little 定律分析，不能仅凭“开 20 并发”保证没有排队。长尾和重试会进一步扩大峰值。

## 7. 自检与答案

1. **Redis 中任务转换原子，外部写入是否也原子？** 不是，两个系统没有因此组成同一事务。
2. **Job 已 completed 是否代表客户端收到了结果？** 不代表，客户端连接和结果传递是后续路径。
3. **delayed 到点却没执行，是否任务丢了？** 不一定，应查 Worker、并发、限流、暂停状态和存储连接。

继续：[锁续约、Stalled、重试与幂等](./02-锁续约Stalled重试与幂等.md)。
