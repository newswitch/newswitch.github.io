---
title: "Vector Source、Transform、Sink 与日志事件路径"
sidebar_label: "01. 组件与日志事件路径"
sidebar_position: 1
description: "沿一行应用日志解释 Vector 读取、解析、路由、发送及 Agent/Aggregator 的状态边界。"
tags: [Vector, 日志采集, 架构]
---

# Vector Source、Transform、Sink 与日志事件路径

应用写入 `{"event_id":"order-42","status":"200"}` 后，采集器最初看到的可能只是字符串。只有经过解析，`status` 才成为可比较、可聚合的数值字段。Vector 的价值是组织这条数据路径，而不是让字符串自动拥有正确语义。

## 1. 三类组件分别负责什么

| 组件 | 职责 | 不能混为一谈的状态 |
| --- | --- | --- |
| Source | 从文件、容器日志、网络或消息系统接收事件 | 已读取不等于后端已持久化 |
| Transform | 解析、转换、过滤、丰富和分流 | 处理成功不等于没有主动过滤 |
| Sink | 按协议、批次和并发发送到下游 | TCP 发送成功不等于索引已可查询 |

组件用唯一 ID 和 `inputs` 组成有向图。一个 Transform 可以有多个下游，因此事件数不一定沿图保持不变：过滤会减少，拆分和分叉会增加。做完整性对账时必须把这些行为算进去。[官方组件模型](https://vector.dev/docs/architecture/pipeline-model/)描述了这一组织方式。

```mermaid
flowchart LR
    A[应用日志] --> B[Source 接收]
    B --> C[VRL 解析与规范化]
    C --> D[正常事件 Sink]
    C --> E[坏数据出口]
    D --> F[后端接受]
    F --> G[刷新或索引后可查询]
```

## 2. 从最小配置读懂运行关系

以下配置用于本地学习，只处理从标准输入进入的样本，不读取主机文件、不连接外部后端：

```yaml
sources:
  input:
    type: stdin
transforms:
  enrich:
    type: remap
    inputs: [input]
    source: |
      .pipeline = "learning-v1"
sinks:
  output:
    type: console
    inputs: [enrich]
    encoding:
      codec: json
```

`input`、`enrich`、`output` 是配置中的组件名，并非固定关键字。`type` 决定组件实现，`inputs` 引用上游 ID，`source` 才是 VRL 程序。Console Sink 便于观察，不是生产日志存储。

将其保存为 `minimal.yaml`，在已经安装 Vector 的隔离环境检查：

```bash
vector --version
vector validate --no-environment minimal.yaml
printf '%s\n' 'hello' | vector --config minimal.yaml
```

`validate --no-environment` 检查配置及拓扑，不证明下游可连通。最后一条会启动本地管道；输出事件中应保留 `message: "hello"` 并增加 `pipeline`，时间戳等字段取决于版本和源配置。不要将屏幕上的输出理解成一次持久化验收。

## 3. Agent 与 Aggregator 为什么分开

Agent 靠近数据源，适合读取本节点文件并补充节点上下文；Aggregator 集中进行复杂转换、跨源路由和后端连接管理。两级部署把故障域拆开，但也增加一个网络跳点和确认边界。

如果节点 Agent 只用内存队列，中心 Aggregator 有很大的磁盘，也不能挽救尚未到中心就因节点掉电而丢失的数据。反过来，节点有队列也不意味着聚合层能无限接收。容量和可恢复状态应逐层设计，而不是只给最后一个 Sink 加磁盘。

直连适合规模和路由都简单的场景；Agent→Aggregator 适合统一出口、后端连接成本较高或转换较重的场景。不是层级越多越可靠。拓扑选择应考虑网络隔离、可用区、事件体积和下游并发限制。[拓扑文档](https://vector.dev/docs/setup/deployment/topologies/)可用于核对角色差异。

## 4. Kubernetes 文件采集有三份身份

路径只告诉采集器去哪里找文件，Pod 元数据告诉人是哪项工作负载，文件指纹和读取位置则用于跟踪文件本身。这三者不能互相替代。

容器重建可能改变 Pod UID 和日志文件；轮转可能涉及重命名、压缩或复制截断。若只按旧路径猜测“这个文件已经读过”，可能重复读取或跳过新内容。Vector 的 Kubernetes 日志源还有运行时日志格式、部分消息合并和元数据缓存等处理，应核对目标版本的 [Kubernetes Logs Source](https://vector.dev/docs/reference/configuration/sources/kubernetes_logs/)。

生产设计至少明确：谁读取 `/var/log/pods`，谁保存 checkpoint，节点重启后该状态是否还在，日志文件会保留多久，以及配置更新时是否更改了事件字段。不要同时部署两个相同采集 Agent 却没有区分它们的出口和用途。

## 5. 先定义事件契约

建议先约定 `event_id`、业务发生时间、采集时间、服务与环境、请求关联字段、Schema 版本以及敏感数据处理策略。字段类型也属于契约：`status: 200` 与 `status: "200"` 不能永远依赖后端自动转换。

数据内容不能直接当成控制配置。日志里的租户名若直接拼接索引、Topic 或文件路径，需要白名单和映射；否则一条异常日志可能创建海量后端分区，或进入不应进入的存储位置。

## 6. 自检与解答

**问题：Source 接收了 1000 条，Sink 输出了 800 条，是否丢了 200 条？**

不一定。先核对过滤、坏数据分流、队列增量、组件重启和统计窗口。只有在同一范围、同一事件身份和同一时间边界下，才能判断缺失。

**问题：增加一个 Aggregator 是否必然提高可靠性？**

不会。它可能统一重试和出口，也可能成为瓶颈或单点。需要同时设计持久状态、容量、确认和故障域。

下一篇：[VRL 类型、解析、错误处理与规则测试](./02-VRL类型解析错误处理与规则测试.md)。
