---
title: "MemoraX Code 实现原理与源码分析"
sidebar_label: "10. MemoraX Code 实现原理与源码分析"
sidebar_position: 10
description: "从一次请求和一次写回出发，分析 MemoraX Code 的客户端适配、本地 Backend、云端检索、会话关联、内存缓冲、仓库知识发布与安全边界。"
tags: [Agent, MemoraX, 长期记忆, 上下文工程, 源码分析, TypeScript]
---

# MemoraX Code 实现原理与源码分析

编程 Agent 处理过一次问题，不等于下一次还能记住解决过程。会话结束、上下文压缩、切换客户端或重新打开仓库后，曾经确认过的约束、失败方案和设计理由可能不再进入模型输入。

MemoraX Code 解决的是这种跨任务的知识延续：把可复用经验交给记忆服务，把仓库结构整理成可阅读的知识地图，并在后续任务中提供检索入口和本地提醒。它不是新的推理引擎，也不会通过这个插件修改模型权重。

本文以 **0.1.27** 为分析基线，源码固定到 2026-12-09 的提交 [`f706b56`](https://github.com/memorax-ai/memorax-code/tree/f706b56b7c762152c70da22286d7be25d0adca72)。后续版本可能调整客户端协议和默认值；阅读时把机制与具体版本参数分开。

前置阅读：[Agent 长任务上下文与四级缓存](./09-Agent长任务上下文与四级缓存.md)。

## 1. 它记住的不是 GPU 上的 KV

先区分三个容易混淆的对象：

| 对象 | 保存什么 | 怎样影响下一次请求 |
| --- | --- | --- |
| 模型权重 | 训练得到的参数 | 决定模型的通用生成能力 |
| KV / Prefix Cache | 特定 Token 前缀的中间计算状态 | 在兼容条件下减少重复计算 |
| Agent 长期记忆 | 经验、事实、仓库知识或用户偏好 | 被读取、检索并加入当前上下文 |

MemoraX Code 主要工作在第三层。即使找回了一条正确经验，模型仍然需要处理这段新增输入；它不是通过“读取记忆”直接跳过 Prefill 或返回缓存答案。

例如，上一次已经确认“某个启动参数只适用于指定版本的 vLLM-Ascend”。下一次遇到相似问题时，系统可以找回这个结论，Agent 再核对当前镜像、参数和日志。记忆提供历史线索，当前源码与环境仍决定结论是否适用。

## 2. 五类 Memory 分别保存在哪里

项目把使用目的分成五类，并不是把所有东西塞进一个云端向量库：

| 类型 | 主要内容 | 主要落点与读取方式 |
| --- | --- | --- |
| Coding Memory | 修复经验、失败路径、工程约束、设计理由 | MemoraX 服务；通过 Search / Add 访问 |
| Repo Memory | 模块地图、入口、架构关系、提交和 PR / Issue 证据 | 本地版本化知识包；按入口页和相关文件读取 |
| Work Memory | 已索引业务文档、规范和历史讨论 | MemoraX 服务；可检索文档证据 |
| Personal Memory | 语言、表达深度、结果形式等 User Profile 偏好 | 用户级本地 `user-profile/preferences.md` |
| Procedure Memory | 可复用步骤、前提、检查点和例外 | 用户级本地 `procedure-memory/*.md` |

其中 User Profile 和 Procedure 的存储根位于 `$MEMORAX_CODE_HOME/personal-memory/`，默认 Home 为 `~/.memorax-code`。它们不是每个仓库各存一份，也不要求先建立 Git 仓库。

五类是**使用目的和存储权威的划分**。搜索结果中的 `core`、`episodic`、`semantic`、`procedural` 等 `memory_type` 则是另一层分类，不能把其中的 `procedural` 与本地 Procedure 文件直接画等号。

对应入口可见 [共享 Skill 的路由定义](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-codex-adapter/skills/memorax-code/SKILL.md)。Skill 是给 Agent 阅读的操作说明，具体识别和执行仍依赖 Agent，并不等同于一个自动运行的分类器。

## 3. 整体架构与进程边界

项目主体是 TypeScript Backend、各客户端 Adapter、共享基础模块和 npm 发布包装。

```mermaid
flowchart TB
  Client["编程客户端与 Agent"] --> Model["客户端自己的模型服务"]
  Client --> Adapter["对应 Adapter：插件 / Hook"]
  Adapter --> Backend["本地常驻 Backend：会话、写回、诊断"]
  Client -->|"Skill 指导下执行"| CLI["memorax-cli：短生命周期进程"]
  CLI -->|"显式 Search / Add"| Cloud["MemoraX 云端 API"]
  Backend -->|"自动 Add"| Cloud
  Backend --> Local["本地配置、状态与 Trace"]
  Backend -. "可选检索判断" .-> Jev["Jev / TypeSafe"]
  Adapter -. "共享代码，不是独立服务" .-> Common["adapter-common"]
  Backend -.-> Common
```

### 3.1 Adapter 负责接入，不负责替客户端运行模型

Codex、Claude Code、Cursor 等客户端的事件、会话文件和插件方式不同。Adapter 把这些差异接到统一 Backend 上，并把返回内容转换成客户端可接收的上下文。

客户端仍拥有模型、工具执行和模型服务凭据。MemoraX Code 不位于模型请求的通用代理路径上；可选 Jev 使用另一份凭据，只做检索价值判断。

各 Adapter 与 Backend 可以导入 `adapter-common` 的记录、锁和协议工具，但它不是额外部署的微服务。

### 3.2 Backend 是模块化单体，不是若干微服务拼装

`app/backend-server.ts` 组装 HTTP、MemoryService、观测与退出流程；`memory/service.ts` 进一步组装各客户端运行时、Turn 协调和写回。

模块化体现在职责和依赖契约，不是“每个目录起一个进程”：

| 源码区域 | 负责的事情 |
| --- | --- |
| `transport/http` | HTTP 路由、请求解析、错误映射 |
| `clients/<client>` | 原生消息解释、会话与 Turn 关联 |
| `memory` | 共享工作流、写回决策、缓冲和检索提示 |
| `repository` | 只读解析工作区与仓库身份 |
| `provider/memorax` | Search / Add 协议、HTTP 和结果归一化 |
| `repo-memory` | 仓库知识准备、收集、解析与校验 |
| `lifecycle` | 安装、启动、停止、客户端部署和更新协调 |
| `trace` | 本地事件与运行状态记录 |

这也解释了一个看似反直觉的行为：**显式 `memorax-cli search/add` 不需要经过常驻 Backend HTTP**。CLI 直接运行记忆入口，在解析出可信 Scope 后调用云端 Provider；Backend 停止不必然使这条路径失效。

依据：[架构边界](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/ARCHITECTURE.md)、[CLI 实现](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/memory/cli.ts)。

## 4. 一句话进入客户端后发生什么

假设用户问：“之前这个仓库里推理服务启动失败，最后确认的原因是什么？”

```mermaid
sequenceDiagram
  participant U as 用户
  participant A as 客户端与 Agent
  participant H as Adapter Hook
  participant B as 本地 Backend
  participant C as memorax-cli
  participant M as MemoraX 服务
  U->>A: 提交本轮问题
  A->>H: 原生提示 / Turn 事件
  H->>B: 注册客户端、Session、Turn 与工作区
  B-->>H: 本地上下文与检索提示
  H-->>A: 注入客户端上下文
  Note over H,M: Hook 本身不执行 MemoraX Search
  A->>C: 根据任务调用 Search
  C->>M: 带工作区 Scope 的搜索请求
  M-->>C: 记忆或文档证据
  C-->>A: 原始 items 与渲染后的上下文
  Note over A: 核对当前源码 / 环境，组织模型输入
  A-->>U: 回答并说明适用条件
```

Hook 的价值是让记忆能力进入客户端的工作流，而不是每轮强制检索。它可以提供用户偏好、Procedure、Repo Memory 相关引导和 Skill 提醒。

0.1.27 的共享提醒间隔默认为 5 轮，典型节奏是第 1、6、11 轮；具体客户端还受原生事件与激活状态影响。该节奏既不表示“每五轮一定向云端搜索”，也不是“每五轮上传一次”。

源码主线为 `recordTurnStart()` → 工作区解析 → Turn 注册 → 当前轮状态与本地观测。HTTP 的 `/memory/turn-start` 与 `/memory/search-guidance` 分别承接注册和提示判断，不是远端 `/v1/memories/search` 的同义接口。

依据：[共享 Turn 工作流](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/memory/harness-runtime.ts)、[HTTP 入口](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/transport/http/memory-hook.ts)。

## 5. Search 怎样从一句问题变成可用上下文

### 5.1 构造检索请求

`memorySearch()` 解析查询、确认工作区身份，再调用 `invokeMemoraxMemoryProvider()`。后者通过 `buildMemoraxSearchPayload()` 组织请求，发送到 `/v1/memories/search`。

| 参数 | 0.1.27 的含义与默认行为 |
| --- | --- |
| `query` | 本轮主动提交的检索问题 |
| `user_id` | 带仓库 / 工作区命名空间的有效用户身份 |
| `top_k` | 请求返回的候选数量，默认 6，上限 50 |
| `k_dense` | 稠密召回数量，默认跟随有效 `top_k` |
| `k_sparse` | 稀疏召回数量，默认跟随有效 `top_k`；0 表示关闭该路召回 |
| `min_semantic_similarity` | 可选语义相似度阈值；不能当成答案正确率 |
| `sources` | 可选择 dialogue、document 或二者 |
| `document_ids` | 仅在只搜索 document 时限制指定文档 |

稠密召回适合寻找语义相近内容，稀疏召回适合保留参数名、错误码和符号等精确线索。但这里的客户端只负责协议与参数：Embedding、混合召回、融合与重排由远端服务负责。

因此，不能仅从 `k_dense`、`k_sparse` 推导出服务端一定使用某个向量数据库、某种索引或某个重排模型。远端内部算法与持久化实现不是这个客户端仓库可以完整解释的部分。

### 5.2 返回条目不等于最终给模型的文本

Provider 同时保留原始 `items` 和渲染后的 Context。默认 `max_item_chars=1000`、`max_context_chars=4000`，它们是**字符预算，不是 Token 预算**。

事实类结果可以按 `memory_type` 分组并截短。文档证据则保留 Chunk、Document ID、标题等信息；完整 Chunk 放不进预算时可以停止加入，并提示改看 JSON 里的完整返回内容。于是可能出现：

```text
服务端返回了结果
→ JSON items 中存在证据
→ 文本预算装不下全部证据
→ Agent 实际读到的只是其中一部分
```

排查“搜索有结果，但回答没用上”时，要分别检查召回结果、渲染结果与最终模型输入，不能只看 HTTP 200。

文本转义可以降低标签结构被破坏的风险，却不能把检索文本变成可信指令。Agent 应把记忆当作参考资料，再核对当前任务权限与真实代码。

依据：[Provider 请求与渲染实现](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/provider/memorax/adapter.ts)、[检索配置](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/docs/configuration.md#retrieval)。

## 6. 为什么 Scope 比相似度更早判断

相似度只能回答“内容像不像”，不能回答“能不能把这个项目的内容用于另一个项目”。

`repository/scope.ts` 只读解析真实工作目录、Git 元数据和 Remote。它区分两个身份：

- `repositoryKey`：本地关联键。正常 Git 仓库来自规范化 Git Common Directory 的哈希，用来关联同一仓库的 Worktree 等本地状态。
- `effectiveUserId`：远端 Search / Add 使用的命名空间，格式为 `BaseUserId@RepositorySlug`。

不能把本地哈希键与远端命名空间混为一谈。该版本从 Remote 路径末段取仓库名，去掉 `.git` 并规范化；并不是把 Host、组织和完整 Remote URL 都放进远端 ID。

由这个实现可以推导：**同一 Base User 下，不同来源但短名相同的项目可能落到相同远端命名空间**。这不是“已经验证发生泄露”的结论，但足以说明不能把这里的名称划分当作完整的组织级授权体系。使用前应核对实际 `effectiveUserId`，并在账户、项目和服务端权限层明确隔离要求。

### 6.1 会话不能随便换仓库

`repository-session.ts` 负责固定会话 Scope。一个 Session 中后续事件的路径或身份与原绑定冲突时，不能仅按最新 `cwd` 静默重新绑定。

一个受限例外是：直接 `.git` 目录的元数据不完整，系统曾降级到本地文件夹身份；后来元数据恢复，并确认仍是同一用户和规范化根目录时，可以升级为 Git Scope。旧降级 Scope 的待写回内容会丢弃，不能跨命名空间重放。

`General` 则用于支持的无项目会话场景，不是所有非 Git 目录的通用兜底。它与“降级身份升级到 Git”有不同的缓冲保留规则。

这里体现的是 Fail Closed：身份拿不准时不拼凑一个看似可用的作用域。

依据：[Scope 解析与命名空间](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/repository/scope.ts)、[会话 Scope 固定](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/memory/repository-session.ts)。

## 7. 自动写回怎样确认是在保存这一轮

长期记忆污染往往不是检索问题，而是写入了错误内容。例如，把上一个任务的答案配到本轮问题、把中断输出当成最终结论，或者误把另一客户端的历史当成当前会话。

以 Codex 路径为例，`createCodexMemoryHookRuntime()` 的写回过程是：

```text
收到完成 / Stop 相关事件
→ 检查 Session ID、Turn ID 与原生记录位置
→ readCodexRolloutTurn() 读取对应原生 Turn
→ 验证会话和 Turn 元数据
→ 提取同一轮 userPrompt 与 assistantReply
→ completeTurn() 进入共享协调器
→ 确认工作区 Scope，尝试本地入队
→ 入队接受后才消费匹配的 Turn 元数据
```

Hook 中的最后答案文本可以作为部分事件处理的条件，却不能替代原生 Rollout 来决定要保存的完整问答。找不到对应记录时，返回明确原因，不按“文件里最新的一条”猜测。

不同客户端必须使用自己的权威来源：Codex 对应 Rollout，Cursor 对应经关联的原生 SQLite Turn，其他客户端可能使用原生 JSONL、SDK 事件或事件日志区间。Trae 的已验证 Prompt / Stop Hook 配对是项目中特定的例外，不能据此推导所有客户端都能直接上传 Hook 文本。

共享协调器把“识别到一轮”“允许写回”“本地接收”和“元数据消费”分开，减少事件重放、迟到事件与中断恢复造成的串轮。

但**消息来源正确不等于工程结论正确**。Agent 最终回答仍可能包含错误推断。自动写回默认把选中的问答交给服务端处理，并没有在本地证明这条经验已通过部署或测试；检索后的适用性核对仍不可省略。

依据：[Codex 写回运行时](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/clients/codex/memory-hook-runtime.ts)、[原生 Turn 读取](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/clients/codex/rollout-turn.ts)、[Turn 协调器](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/memory/turn-coordinator.ts)。

## 8. 写回缓冲、重试和成功语义

### 8.1 先处理内容，再进入缓冲

自动写回会移除特定的答案开头 Memory 影响说明，按路由限制内容长度、识别并替换部分敏感信息，再生成去重键和待提交内容。

默认自动路由为 `auto/default`，把内容分类交给服务端。`code` 路径与 `auto`、`work`、`dialogue` 的分块、缓冲和长度规则不同，不是所有问答都按相同窗口切块。

对 `auto/work/dialogue`，每条消息有效上限为配置的 `max_message_chars` 与 12000 Unicode Code Point 中的较小值。长回答只保留前部，重要结论如果都在末尾，可能不会进入这次自动 Add。

### 8.2 Buffer 是进程内状态，不是持久消息队列

`createMemoryWritebackBufferRuntime()` 使用 `Map` 保存待提交批次。缓冲按客户端、Session、Scope 和内容路由区分，不应把多个项目或多个会话混成一批。

默认 `auto/dialogue` 路径的重要阈值是：

| 条件 | 默认行为 |
| --- | --- |
| `buffer_max_turns=8` | 累积到轮数阈值触发提交 |
| `buffer_max_age_ms=600000` | 当前实现是空闲计时，新的一轮会重设截止时间 |
| `buffer_max_chars=128000` | 结合路由预算决定当前批次刷新或滚动 |
| 非 code 批次消息数 | 还受最多 100 条消息约束 |
| 优雅退出 `drain()` | 停止接受新写回，并刷新已有批次、等待在途工作 |

因此，“10 分钟”不是第一条消息进入后无条件十分钟刷盘。持续有新 Turn 时，空闲计时会重置，可能先由轮数或大小触发。

这个 Buffer 没有在该路径实现可恢复的磁盘 Outbox 或 WAL。正常退出有 Drain，强制结束、机器掉电或进程崩溃时，仍可能丢失尚在内存中的待提交内容。磁盘上存在 Trace 文件，也不代表它是可自动重放的写回队列。

### 8.3 去重与重试能降低重复，不能证明 Exactly Once

自动写回键结合客户端、Scope、Session 以及脱敏后问答内容的哈希。进程内使用有界 TTL 缓存抑制重复：该版本 TTL 为 5 分钟、上限 1024 项。

发送失败时，超时、传输失败以及 HTTP 408、429、5xx 可进入重试；最多尝试 2 次，并参考 `Retry-After` 限制等待。不能把它概括成永久重试或可靠消息投递。

如果服务端已接受请求，但响应在网络中丢失，本地仍可能重试。仅有本地内容哈希和短期去重，不能证明远端端到端 Exactly Once。

### 8.4 三层成功必须分开

```text
本地 enqueue accepted
≠ 云端 Add accepted / queued
≠ 记忆处理和索引完成，Search 已可见
```

Add 使用异步协议。客户端校验 HTTP 与业务响应的形状，但不会轮询异步任务直到索引完成。刚写完马上搜不到，可能是尚在处理，也可能是 Scope、预算、检索条件或写回失败，需要按层定位。

依据：[自动写回与重试](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/memory/automatic-writeback.ts)、[Buffer 与空闲计时](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/memory/writeback-buffer.ts)、[HTTP 响应校验](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/provider/memorax/http.ts)。

## 9. Repo Memory 为什么采用快照和原子发布

Repo Memory 不是把整个仓库一次性塞进模型，也不是为每个分支重新建一套在线向量索引。它把架构、模块入口和历史证据整理成有入口页的本地知识包。

0.1.27 的自动维护以**本地已知的 `refs/remotes/origin/HEAD` 提交**为目标，通常对应本地已获取的默认分支。这个选择步骤不会自动 Fetch，也不猜测分支名。引用缺失或无法解析时，跳过自动维护。

维护过程可以概括为：

```text
确认授权工作区与目标提交
→ 在私有目录建立固定提交的本地源码快照
→ 收集模块、提交和可用的 PR / Issue 证据
→ Agent 在快照中生成或更新 .repo_memory
→ 校验文件、链接、JSON、PROFILE 记录的提交与快照一致性
→ 发布到新的不可变 versions 目录
→ 更新 baseline.json 指针
→ 后续读者固定读取这一版本
```

`PROFILE.md` 是入口，可以链接到仓库原生组织的概念页；`resources/` 保存整理后的提交、PR / Issue 证据，`raw/` 保存相应原始结构化材料。读取时先找相关页面，再核对当前源码，而不是无条件通读全部历史。

### 9.1 为什么不直接覆盖原知识包

直接改正在被读取的目录，读者可能遇到“入口是新版，关联页面还是旧版”的混合状态。先构建并校验新版本、再切换指针，可以缩小这个问题的范围。发布失败时保留旧基线，而不是把一半更新当作成功。

相关校验能确认结构和提交关联，却不能自动证明每句话都解释正确。知识地图用于定位，当前分支和未提交变更仍需回到真实文件验证。

同一 Home 下，共享 Git Common Directory 的 Linked Worktree 复用基线；独立 Clone 不会仅因 Remote 相同就共享这份本地知识包。

### 9.2 daily 不一定是每天执行

默认维护策略名为 `daily`，但默认冷却参数为 72 小时，并且需要出现新的主线提交。经过时间本身、Feature 分支提交或普通文件修改，不会独立启动一个后台 Agent；检查需要由符合条件的事件或读取路径触发。

此外，生成知识的后台 Agent 仍由客户端或其 Runner 执行。仓库身份授权与任务超时不等于文件系统沙箱，权限边界需单独检查。

依据：[基线快照与发布实现](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-adapter-common/src/repo-memory/repo-memory-shared-bundle.mjs)、[知识包校验](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/repo-memory/validate.ts)、[维护策略说明](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/docs/configuration.md#skill-reminder-and-repository-maintenance)。

## 10. User Profile 与 Procedure 为什么单独保留

“回答默认使用中文”与“这个仓库的模型服务启动入口在哪里”不是同一种信息。前者通常跨项目生效，后者必须绑定项目和源码；若统一按仓库分片，换项目就会丢掉个人偏好。

因此，User Profile 与 Procedure 放在用户级本地目录。Profile 通常在首次有效观察时应用；Procedure 按提醒节奏提供。部分客户端在有原生压缩完成证据时，还能恢复相关本地提醒，但不能推导为所有客户端在任意上下文压缩后都会完整恢复。

共享 Skill 进一步指导 Agent 按意图区分长期规则和临时任务。例如，本次临时要求不应该自动升级成全局偏好；重复条目、冲突条目和明确的删除要求也需要分别处理。这部分语义判断有 Agent 参与，并不是文件存储模块天然保证的能力。

本地保存方式不等于这些文字在任何路径上都不可能出网：一旦相关内容进入用户问题、模型输入或最终答案，还需按对应模型服务和写回路径的规则评估。

## 11. 可选 Jev 判断的是要不要搜，不是搜到了什么

Jev 默认关闭。显式配置后，它接收有界的当前请求及可用的上一轮问答，向 TypeSafe 提交一次检索价值判断；客户端仍负责后续 Search。

该版本返回结果需通过模型名、结构和数值范围校验，再以 `probability >= 0.5` 产生 search / skip 建议。这个数值不是“已经找到正确记忆的概率”，也不授权会话重绑定、写入或工具执行。

若判断失败，系统回到已有提醒规则。它不应因外部判断超时就把普通编程任务变成失败。

这里还有一条独立数据边界：Jev 的输入做截断，但不走自动写回的脱敏检测。启用它意味着额外接受一条外部服务的数据处理路径，不能以“自动 Add 有脱敏”为依据认定 Jev 输入同样经过处理。

依据：[Jev Adapter](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/provider/jev/adapter.ts)、[检索提示状态](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/src/memory/search-guidance.ts)。

## 12. 数据出网与后台权限边界

### 12.1 哪些东西会发送到哪里

| 路径 | 主要发送内容 | 需要注意的边界 |
| --- | --- | --- |
| Search → MemoraX | 查询、有效用户 Scope 和检索参数 | 显式查询不会自动套用写回脱敏 |
| 自动 Add → MemoraX | 选中的问答、时间及允许的元数据 | 有识别与替换，但不是完整 DLP |
| 显式 Add → MemoraX | 用户或 Agent 明确提交的内容 | 不等同于自动写回的检测路径 |
| Jev → TypeSafe | 有界当前请求和可用上一轮问答 | 默认关闭；其文本不经自动 Add 脱敏 |
| 客户端 → 模型服务 | 客户端组装后的模型输入 | 仍按客户端和模型供应方配置处理 |
| 本地 Trace | 依客户端可包含提示、答案、召回内容与路径 | 留在本地不代表不敏感，也不代表就是恢复队列 |

自动写回会识别部分私钥、Token、凭据、邮箱和不透明标识并替换为类型化占位符。未知格式、缺少上下文的业务敏感信息仍可能保留，不能把检测器当作完整的数据防泄漏系统。

### 12.2 本地 Token 与云端 API Key 不是一把钥匙

本地 Backend 默认绑定 Loopback；管理式连接使用自己的本地连接与认证记录。云端 API Key 用于 MemoraX 请求，模型供应方密钥仍由客户端管理。

外部监听需显式允许并配置 Backend Token，还需要部署方提供合适的加密与认证网络边界。Loopback 也不能防住同一操作系统用户权限下的恶意软件。

### 12.3 后台 Repo Memory 任务不天然是只读沙箱

项目安全说明列出的部分 CLI Runner 使用放宽权限模式；Cursor、Qoder 等原生子 Agent 路径则依赖客户端自己的工具权限。

固定源码快照、任务 Lease、提交校验和发布门禁，分别限制来源、生命周期与产物接收条件，**不会自动收紧执行进程的操作系统权限**。不可信仓库的提示内容也可能影响 Agent，应在受控环境中评估后台任务权限，而不是把“只为生成知识”当作安全保证。

另外，完成 Setup 会启用生成配置中的自动写回，新配置与缺少开关的旧配置默认行为不同；自动更新和后续客户端发现也会改变实际集成状态。需要固定版本和审批的环境，应同时管理配置、客户端选择与更新策略。

依据：[项目安全与数据策略](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/SECURITY.md)。

## 13. 怎样观察它是否按预期工作

在已经安装并完成授权配置的环境中，可以先看本地状态：

```powershell
memorax-code.cmd --version
memorax-code.cmd status
memorax-cli.cmd status
memorax-code.cmd logs --diagnostics
```

这些状态检查不发送测试 Search，也不证明云端凭据有效。`hook-runtime=unverified` 可能表示客户端尚未真正执行 Hook，不能只凭已安装文件判断集成生效。

需要确认云端检索时，在已授权的实际项目会话中主动发起一条不包含秘密的查询：

```powershell
memorax-cli.cmd search --query '本项目模型服务启动失败的已确认原因与适用版本' --limit 4 --json
```

这条命令会发送查询到远端服务。检查返回的有效 Scope、`items`、可见文本和错误分类，再核对当前源码，不把空结果自动解释成网络故障。

| 现象 | 优先区分的层次 |
| --- | --- |
| 插件已安装，但没有提醒 | 客户端激活、原生 Hook 是否执行、运行时版本与提醒节奏 |
| 没有 Search 请求 | Agent 是否实际调用 CLI；Hook 不负责自动搜索 |
| Search 成功却没有有用内容 | Scope、查询、源类型、阈值、召回内容与渲染预算 |
| 本轮没有自动 Add | 原生 Turn 是否完整、Scope、开关、脱敏后内容和 Buffer 是否刷新 |
| Add 已接受但马上搜不到 | 本地入队与远端接受是否混淆、异步处理、查询条件和命名空间 |
| Repo Memory 迟迟没更新 | 本地 origin/HEAD、新主线提交、冷却、触发事件及任务校验 |

诊断记录用于定位操作与失败阶段；Trace 记录用于还原观测过程。二者都不应替代 Session、Turn、Scope 和发布产物自身的权威判断。

## 14. 这个设计的收益与代价

MemoraX Code 值得学习的重点不只是搜索接口，而是它把一个容易混乱的 Agent 工作流拆成了可检查的边界：

| 设计 | 得到什么 | 同时付出什么 |
| --- | --- | --- |
| Adapter 薄接入、Backend 统一编排 | 多客户端复用核心逻辑 | 各客户端原生协议变化仍需持续适配 |
| 显式检索与 Hook 提醒分离 | 避免每轮强制远程检索 | Agent 可能没有在合适时机使用 Search |
| 原生 Turn 校验、失败时不猜 | 降低串会话和错误配对 | 证据缺失时宁可不写，覆盖率可能下降 |
| 有界内存 Buffer 和重试 | 减少写回调用、控制延迟影响 | 缺少持久队列的故障恢复保证 |
| 仓库知识快照与原子发布 | 减少读到半更新知识包 | 基线有维护延迟，仍需验证当前源码 |
| 云端记忆与本地个人规则分离 | 适配不同作用域和访问方式 | 配置、数据流和故障定位更复杂 |

可以用四个维度评价实际收益：检索是否相关、Agent 是否正确使用、历史经验是否仍适用，以及新增延迟和敏感数据暴露是否可接受。命中率高不等于任务正确率高，保存条目多也不等于记忆质量高。

## 15. 按源码调用链继续学习

不必先阅读所有客户端 Adapter。先沿一条完整主线，再比较差异：

1. 看 `packages/npm/memorax-code/package.json`：区分 npm 包、CLI 入口、常驻进程与 Setup。
2. 看 `app/backend-server.ts` 和 `transport/http/memory-hook.ts`：确认本地路由与服务组装。
3. 看 `memory/harness-runtime.ts`、`turn-coordinator.ts`：跟踪 Turn 注册、完成和元数据消费。
4. 选择 Codex 的 `memory-hook-runtime.ts`、`rollout-turn.ts`：理解客户端专属的原生证据。
5. 看 `memory/cli.ts`、`provider/memorax/adapter.ts`、`http.ts`：跟踪一次 Search 与一次 Add。
6. 看 `repository/scope.ts`、`repository-session.ts`：区分本地身份、远端命名空间与会话固定。
7. 看 `automatic-writeback.ts`、`writeback-buffer.ts`：画出入队、刷新、重试和退出状态。
8. 看 `repo-memory-shared-bundle.mjs`：追踪固定提交快照、校验与基线指针切换。

最后读对应测试，用断言确认预期边界，而不只看函数名。适合先看的包括：

- [Buffer 测试](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/test/memory/memory-writeback-buffer.test.mjs)：不同 Scope / Session / Client 不混批，空闲截止时间随新 Turn 重置。
- [自动写回测试](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/test/memory/automatic-memory-writeback.test.mjs)：内容处理、入队与发送边界。
- [Provider 测试](https://github.com/memorax-ai/memorax-code/blob/f706b56b7c762152c70da22286d7be25d0adca72/packages/ts/memorax-code-backend/test/provider/memorax/memorax-adapter.test.mjs)：请求映射、结果与上下文分离、错误响应处理。

阅读测试体现的是项目定义的契约，不代表所有客户端版本、网络故障和部署环境都已经被这些断言覆盖。

## 16. 练习与参考答案

**问题一：用了 MemoraX Code，是不是模型就能永久记住所有聊天？**

答案：不是。模型权重没有因此改变；系统选择、处理和保存部分内容，在后续任务中通过本地读取或主动检索重新提供上下文。写回预算、配置、原生证据和检索条件都影响可用内容。

**问题二：第 6 轮出现了提醒，为什么云端没有 Search 流量？**

答案：提醒节奏不是搜索调度。Hook 提供指导，Agent 或用户还需要实际调用 Search。可选 Jev 的判断也不是 Search 本身。

**问题三：服务端返回了 6 条结果，为什么最终上下文只看到了其中一部分？**

答案：条目返回数量与文本预算是两层限制。查看原始 JSON `items`、单条字符预算、总字符预算以及文档 Chunk 是否完整放得下，再确认 Agent 实际读取了哪些内容。

**问题四：自动写回返回本地 accepted，随后进程被强制结束，能认定内容已保存吗？**

答案：不能。内容可能仍在进程内 Buffer 或在途请求中；本地接受不等于云端接受，更不等于索引完成。Trace 文件也不是这条路径上的持久 Outbox。

**问题五：本地 repositoryKey 是哈希，是否表示远端对每个仓库都有相同强度的唯一隔离？**

答案：不能这样推导。远端使用 `BaseUserId@RepositorySlug`；本地仓库键与远端命名空间用途不同。该版本的仓库短名规则不包含完整组织与 Host，必须核对实际 Scope 和服务端授权。

**问题六：Repo Memory 的 Agent 退出成功，是否可以直接更新基线？**

答案：不行。还需验证来源快照、产物结构、PROFILE 提交记录及发布条件；只有通过门禁后才发布版本并切换基线指针。结构校验通过仍不等于所有解释在语义上正确。

**问题七：关闭 Trace，是否同时关闭了自动上传和所有本地状态？**

答案：不是。Trace 捕获、自动写回、显式 Add 和维持身份关联所需的运行状态属于不同机制。自动写回与显式 Add 也有独立开关，不能用一个日志开关推导其他路径的行为。

## 17. 总结

MemoraX Code 的核心链路是：**从客户端事件识别可信上下文，按需要检索长期记忆，验证对应原生 Turn 后写回，并用版本化知识包维护仓库地图**。

理解它时始终保留四组区别：提醒与检索、来源正确与内容正确、本地接受与远端可见、仓库身份与执行权限。把这四组边界读清楚，再进入各客户端实现，比只记住几条安装命令更容易形成可迁移的工程理解。
