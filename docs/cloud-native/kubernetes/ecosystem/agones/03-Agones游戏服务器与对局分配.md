---
title: "Agones 游戏服务器：从匹配成功到分配、接入与回收"
sidebar_label: "03. Agones 与对局分配"
sidebar_position: 3
description: "从两场对局争用最后一台空闲服开始，读懂 Fleet、GameServer、分配 API、SDK、动态端口和预热容量。"
tags: [Kubernetes, Agones, GameServer, Fleet]
---

# Agones 游戏服务器：从匹配成功到分配、接入与回收

一个区域里有 10 个游戏服务器进程，全部在运行，9 个正在对局。此时匹配系统同时凑齐了两组玩家。两边都看到了最后一台空闲服，能不能把地址分别发给两组人？

不能。假设一个进程同时只服务一局，**查到它空闲和把它分给某一局是两个动作**。如果两个请求都先查后用，同一个进程就有可能收到两份开局指令。即使所有 Pod 都健康，玩家仍会进错房间。

[Agones](https://agones.dev/site/docs/overview/) 是 Kubernetes 上管理专用游戏服务器的开源项目。下面以 1.63.0 文档为基准，讨论单集群、一服一局、玩家直连的常见模式。匹配算法、对局内容和战绩存储由业务系统负责。部署多个房间共享一个进程时，容量单位就要换成房间或席位。

同一局请求超时重发时，继续读[匹配服务与可靠分配](./06-匹配服务与可靠分配.md)。

## 1. 谁负责选玩家，谁负责选进程

假设匹配系统已经确定对局 `m42` 的十名玩家。它不希望大家分别连到十个健康后端，而是要让所有人找到**同一个持有本局状态的进程**。

| 问题 | 负责者 | 决策结果 |
|---|---|---|
| 哪些人一起玩，选哪个区域和版本 | 匹配服务 | 对局 ID、玩家名单、所需服务端条件 |
| 区域里保持多少个服务端实例 | Fleet 及其控制器，可配 FleetAutoscaler | 期望数量、模板、不同版本的实例集合 |
| 某个实例在哪台机器上运行 | Kubernetes 调度器和节点组件 | Pod 绑定、网络与进程启动 |
| 进程能否接局 | 游戏进程通过 SDK 报告，Agones 更新 GameServer | 可供分配的状态 |
| 这一局拿到哪台服务器 | Agones 分配接口 | 分配结果、实例名和连接地址 |
| 谁能进房、断线后回哪一局 | 业务后端与游戏进程 | 入场资格、会话映射和恢复策略 |

普通 Service 可以提供稳定入口，但它本身不知道 `m42` 的玩家名单、哪台进程已被占用。按客户端 IP 做会话亲和也不等于按对局 ID 路由：十名玩家可能来自十个不同的网络。

## 2. Fleet 如何把模板变成一台空闲服

先把两类 API 分开。`Fleet`、`GameServerSet`、`GameServer` 是由控制器持续管理的[自定义资源](../../extensions/01-api-operators/04-CRD.md)。`GameServerAllocation` 则通过[聚合 API](../../extensions/01-api-operators/03-APIService.md)处理一次分配请求，不能把它当成持续保存战绩的订单表。

```text
Fleet                   描述版本模板和目标规模
  └─ GameServerSet      维护一组使用同一模板的游戏服
       └─ GameServer    表示一个实例，记录状态、节点、地址和端口
            └─ Pod      运行游戏进程和 SDK Server 辅助容器
```

前两层可类比 Deployment 与 ReplicaSet。区别在于游戏实例有一层专门的业务生命周期。`agones-controller` 运行协调循环；`agones-extensions` 提供默认值与校验等 Webhook，并处理分配 API。控制器不参与每一帧游戏数据的计算。

游戏容器启动后可能还要加载地图、建立监听、初始化物理引擎。完成后，进程通过 SDK 调用 `Ready()`。同一个 Pod 里的 SDK Server 接收调用，异步推动状态更新。调用成功和分配器已能选到它之间可能有短暂间隔。

| 信号 | 可以说明 | 不能说明 |
|---|---|---|
| Pod 的 `Ready=True` | Kubernetes 的就绪条件得到满足 | 当前没有玩家，能接新局 |
| GameServer 的 `status.state=Ready` | 按默认选择条件可成为候选 | 本次请求已获得它，或公网一定可达 |
| GameServer 为 `Allocated` | 已分配给业务使用 | 玩家已经全部连上，或战绩已经落盘 |
| SDK 按期发出 `Health()` | 健康检查能够收到应用心跳 | 每次游戏逻辑更新都按时完成 |

如果健康信号在独立线程里发送，主循环卡住时心跳也可能正常。还需要观测主循环推进、帧耗时、连接成功率等业务信号。详见[游戏主循环、SDK 与健康检查](./05-游戏主循环SDK与健康检查.md)。

如果第一次部署，可以按[从安装 Agones 到验收第一台可分配游戏服](./04-Agones安装升级与分配验收.md)把资源创建、SDK 就绪、分配结果和玩家回包分开核对。

### 2.1 两层 template 非要写两次吗

先从[Agones 需要的基础知识](https://agones.dev/site/docs/prerequisite-knowledge/)里抓住一个差别：镜像保存游戏程序和依赖，进程才在内存里维护当前玩家、地图与帧进度。把同一个镜像在另一台节点再启动一次，可以得到相同的程序，得不到上一局。普通 Service 能把流量送至可用后端，但不会替匹配系统判断哪个进程能接下一局，也不会替十名玩家共同预留这个进程。

读 [Fleet 参考](https://agones.dev/site/docs/reference/fleet/)时，先从外到内找到每一层的主人。下面是教学片段，省略镜像仓库、健康参数等环境细节，不用于直接创建。

```yaml
apiVersion: agones.dev/v1
kind: Fleet
metadata:
  name: arena-v2
spec:
  replicas: 10
  strategy:
    type: RollingUpdate
  template:                     # GameServer 模板
    metadata:
      labels:
        protocol: v2
    spec:
      ports:
        - name: game
          portPolicy: Dynamic
          containerPort: 7777
          protocol: UDP
      template:                 # Pod 模板
        spec:
          containers:
            - name: game
              image: example.invalid/arena:v2
```

- `spec.replicas` 是 Fleet 想维持的实例数，不是预留的空闲房间数。只改这个数字与换游戏版本是两个动作。
- `spec.template.metadata.labels` 设在 GameServer 模板上。若匹配请求要按 `protocol=v2` 选游戏服，应验证最终 **GameServer** 上有这个标签；只给 Fleet 自身或 Pod 打标签不等价。
- `spec.template.spec.ports` 描述游戏端口。`Dynamic` 让平台挑主机端口，`Static` 要自行规划固定主机端口与冲突，`Passthrough` 让容器端口跟随所选主机端口，程序需要能获知并监听该值。`None` 不进行这类主机端口分配，入口要另行设计。声明端口不会替进程打开 UDP 套接字。
- `spec.template.spec.template.spec.containers` 才定义 Pod 要运行的游戏镜像。换这里的版本会改变模板。默认滚动策略允许新旧集合过渡，代价是可能需要额外空间；`Recreate` 会先终止未分配的旧服再替换，空闲容量可能暂时下降，不能理解为强制踢掉已有玩家。

如何避免靠记忆拼字段？先按[资源参考](https://agones.dev/site/docs/reference/)确定 API 组，再按[生成的 API 字段表](https://agones.dev/site/docs/reference/agones_crd_api_reference/)从 `FleetSpec.template` 找到游戏服模板，最后读 Kubernetes 的 `PodSpec`。在安装了相应 CRD 和 OpenAPI 定义的集群，可用只读命令核对实际版本：

```bash
kubectl api-resources --api-group=agones.dev
kubectl api-resources --api-group=allocation.agones.dev
kubectl explain fleet.spec.template.spec.ports --api-version=agones.dev/v1
kubectl explain fleet.spec.template.spec.template.spec.containers --api-version=agones.dev/v1
```

字段存在只说明接口认识它。要核对默认值或注入结果，还要对照准入后保存的 Fleet、派生 GameServer 和最终 Pod。聚合接口的可发现性与 CRD 是否存在要分开查。

### 2.2 控制器在等谁，失败了谁再试

| 对象与处理者 | 读取的目标 | 产生的结果 | 卡住后先找谁 |
|---|---|---|---|
| Fleet 控制器 | `spec.replicas`、`strategy`、`template` | 创建或调整 GameServerSet，汇总 `status.replicas`、`readyReplicas` 等 | 查 Fleet 事件与各集合的目标数。暂时写入失败可由协调循环重试；模板被拒绝需要修正声明 |
| GameServerSet 控制器 | 集合的 `spec.replicas` 与模板、已有子对象 | 增减 GameServer，汇总就绪、预留、已分配等数量 | 查集合的事件与子对象，区分创建被拒和实例已经创建但没有 Ready |
| GameServer 控制器与 SDK Server | 端口、Pod 模板、Pod 的节点、游戏进程的就绪信号 | 创建并关联 Pod，推进 `status.state`，填入节点、地址和端口 | 调度器处理放置，kubelet 处理镜像和容器；游戏进程必须完成初始化并宣告就绪 |
| 分配接口 | 请求中的 `spec.selectors` 与候选实例 | 更新选中的 GameServer，返回本次请求的 `status.state` 与端点 | 接口会做有限的内部尝试；没有一个长期控制器为这场比赛一直等待。是否排队、重试或对账由匹配系统决定 |

不要只看名字的前缀来认父子关系。下面查询一个游戏服及其直接控制者，再从该集合向上找 Fleet。示例假设游戏服名为 `gs-9`，需要 Bash、jq 及 `games` 下对应资源的只读权限。

```bash
kubectl -n games get gameservers.agones.dev gs-9 -o json |
  jq '{uid:.metadata.uid,parent:[.metadata.ownerReferences[]? | select(.controller)],
       state:.status.state,node:.status.nodeName,ports:.status.ports}'
kubectl -n games get gameserversets.agones.dev -o json |
  jq '.items[] | {name:.metadata.name,uid:.metadata.uid,
      parent:[.metadata.ownerReferences[]? | select(.controller)],
      want:.spec.replicas,actual:.status.replicas,ready:.status.readyReplicas}'
```

对照第一条返回的父 UID 与第二条中的集合 UID，再用集合的父 UID 核实 Fleet。一次滚动更新中，同一个 Fleet 下面可能同时有两个集合；只看其中一个会漏掉旧版还在打的对局。独立创建的 GameServer 不一定有集合控制者，退出后也就不能预期集合为它补一台。

### 2.3 从端口分配到关服，状态究竟表示什么

下面按单集群、动态端口、游戏进程主动报就绪的常见路径读[状态定义](https://agones.dev/site/docs/reference/agones_crd_api_reference/)。它不是每次轮询都能捕获的固定日志序列，也不是 Kubernetes 的 Pod Phase。

| GameServer 状态 | 此刻能确认什么 | 下一步看哪里 |
|---|---|---|
| `PortAllocation` → `Creating` | 先为动态端口寻找位置，再进入创建 Pod 阶段 | 端口池是否足够、创建请求和准入是否成功 |
| `Starting` → `Scheduled` | 控制器等待 Pod 有节点，再据此填充地址、端口等信息 | 先查 `Pod.spec.nodeName`，再看地址选择、镜像与游戏日志。已调度不等于已监听 |
| `RequestReady` → `Ready` | 游戏端已提出就绪请求；控制器完成必要信息核对和写入后，才成为普通分配候选 | 对齐 SDK 请求、游戏服状态与实际监听，不要用 Pod Ready 替代 |
| `Ready` → `Allocated` | 本例中有一次分配已经取得进程使用权 | 查请求结果、对局 ID 和玩家入场回执 |
| `Shutdown` | 进入关服清理流程，不是“已经找不到对象” | 看资源删除、旧 Pod 退出与集合补位 |
| `Reserved`、`Unhealthy`、`Error` | 分别表示预留、健康检查失败、无法自行解决的错误；不是必经步骤 | 查预留条件、心跳或对象事件，不把它们一律算成普通 Ready |

一个容易忽略的时序：游戏程序很快就报了就绪，但控制器还没来得及写出 `Scheduled`。在 [1.63.0 的 GameServer 控制器](https://github.com/googleforgames/agones/blob/release-1.63.0/pkg/gameservers/controller.go#L866)中，`syncGameServerRequestReadyState` 若发现游戏服还缺节点信息，会回看 Pod 的 `spec.nodeName`，尝试补齐地址和端口；若还拿不到节点，返回错误等待后续协调。**少看到一个中间状态，不等于绕过了调度。**

## 3. 最后一台空闲服如何只分给一局

匹配服务可以通过 Kubernetes API 提交分配，也可以经支持 gRPC、REST 的 `agones-allocator` 服务发起。下面只展示请求结构。**提交会占用一台游戏服，不是只读查询。**

```yaml
apiVersion: allocation.agones.dev/v1
kind: GameServerAllocation
spec:
  selectors:
    - matchLabels:
        agones.dev/fleet: arena-v2
  metadata:
    labels:
      sessions.example.com/match: m42
```

`selectors` 指定候选条件，默认寻找 Ready 实例。多个选择器按顺序尝试，适合表达首选和回退；如果客户端不兼容旧协议，就不能只为提高成功率而回退到旧版本。`spec.metadata.labels` 在分配时写到选中的 GameServer 上，用于关联业务请求。它不是入场凭据，也不自动保证唯一。

以只剩下 `gs-9` 为例：

1. `m42` 与 `m43` 都请求 `arena-v2`。分配器按条件查找候选，批处理中选中的对象会从本批可选集合中移除，再由工作协程提交状态更新。
2. 假设 `m42` 分配成功，`gs-9` 从 Ready 变成 Allocated。只要它仍被占用，另一次默认分配就不能再取得这台 Ready 服。
3. 如果没有其他符合条件的候选，`m43` 可能得到 `UnAllocated`。应排队、限时重试或明确告知等待，不能把刚才列表里的旧地址发出去。

分配使用的查询缓存是最终一致的，**刚变成 Ready 的实例可能暂时选不到，但这不意味着分配操作失去了原子性**。有并发时用分配响应作为依据，不用一次列表查询代替分配。

### 3.1 分配成功，但匹配服务没收到响应

这是另一种竞争。假设 `gs-9` 已经分给 `m42`，返回包在途中丢失；另一台 `gs-10` 恰好完成预热。匹配服务若把超时当失败直接重发，第二次请求可能又拿到 `gs-10`。每次分配都正确，业务却多占了一台服务器。

一种业务侧做法是：以对局 ID 为唯一键，持久化“申请中、已确认、已结束”等状态，同一时刻只允许一个执行者推进该对局。超时先标为结果未知，核对已有记录、关联标签和分配日志；短时间查不到对象不能证明第一次没有生效。确认实例归属后再向玩家发地址。出现重复占用时，先确认哪台已接入玩家，再处理多余实例。这个设计属于匹配系统，不是给 YAML 加一个标签就能获得的协议。

### 3.2 查询说有一台，为什么分配却说没有

假设只有 `gs-9` 的协议版本满足条件。下面故意把不同观察者放在同一条时间线上，T0 到 T4 只表示先后，不表示固定的传播时间。

| 时点 | 实例与请求 | 可能读到的结果 |
|---|---|---|
| T0 | 进程调用 `Ready()` | SDK 已接受请求，GameServer 还可能停在 `RequestReady` |
| T1 | 控制器将 `Ready` 写入 API | 查询该对象已看见新值，但分配端的本地候选缓存可能尚未更新 |
| T2 | 分配端观察到符合条件的对象 | 如果先前的请求已耗尽有限尝试，仍可能返回 `UnAllocated`，后续请求却能成功 |
| T3 | `m42` 成功分配 `gs-9` | 分配响应已是 `Allocated`，Fleet 的 `readyReplicas` 汇总或看板还可能是 1 |
| T4 | 汇总与采样追上变化 | 就绪余量回到 0；这个读数仍然不能证明玩家是否进服 |

这里有三种不同的问题。查 `GameServer.status.state` 是问“这一台现在是什么状态”；看 Fleet 汇总是问“这个池最近观测到多少台”；要取得一台，必须看**自己这次分配的响应**。本地缓存和批处理减少了每次请求都扫描整个池的开销，代价是短时间内可能看不到刚符合条件的实例。分配的原子性不等于每个读端都能同时看到同一份快照。

**问题：** `m43` 拿到 `UnAllocated`，监控却还有 1 台 Ready，该立刻重建 Fleet 吗？

**答案：** 不应重建。先核对请求的命名空间、选择器、实际 GameServer 标签和时间窗，再看是否有另一局刚领取或实例刚报就绪。明确没有取得服务器时，可按业务等待上限排队、退避后再申请；若是网络超时、未收到响应，则先按 §3.1 对账。两者处理反了，就可能在高峰期同时放大请求量和占用量。

## 4. 分配成功，为什么客户端仍然进不去

假设分配响应包含下面的字段。地址使用文档示例网段，不是真实服务器。

```yaml
status:
  state: Allocated
  gameServerName: gs-9
  address: 192.0.2.18
  ports:
    - name: game
      port: 7421
```

在这个例子里，进程监听容器内的 UDP 7777，端口策略为 `Dynamic`，Agones 给它分配了主机端口 7421。玩家使用匹配服务返回的连接信息，不应硬编码容器端口。

```text
控制请求：匹配服务 → 分配接口 → 返回 gs-9、地址与端口
游戏流量：玩家 → 192.0.2.18:7421/UDP → 节点端口映射 → 容器内 7777/UDP
```

第二条路径不经过分配接口。分配 API 成功只能验证第一条路径。若使用代理或中继，玩家应收到对应的代理入口，不能直接套用这条直连路线。

- **所有外网玩家都超时**：确认返回地址对玩家所在网络可路由，再查动态端口范围、协议、节点防火墙和端口映射。只验证 TCP 或只放行 7777 都不能证明这条 UDP 路径可用。
- **同局只有一人被拒绝**：核对其收到的实例、版本和入场资格是否与其他人一致，再判断是否是单个网络的问题。
- **分配后玩家始终没来**：匹配系统需要有确认和超时回收策略。不能仅凭健康心跳将实例一直视为有效对局。

## 5. 十台都在运行，还能立刻接几局

回到开头。假设没有保留中、启动中或故障实例，且所有实例版本都符合要求。起初 9 台 Allocated、1 台 Ready。`m42` 占用最后一台后，立刻可用的名额变成 0。即使此时平均 CPU 只有 20%，也不能再提供一台独占进程。

假设使用 FleetAutoscaler 的固定数量 Buffer 策略，`bufferSize: 3`、`minReplicas: 5`、`maxReplicas: 12`。按这个简化场景推演：

```text
已分配 9  台：希望保持 9  + 3 = 12 台，目标为 12
已分配 10 台：希望保持 10 + 3 = 13 台，受上限约束，目标仍为 12
12 台全部可用且仍有 10 台在局：实际空闲仅 2 台
```

上限已经使目标缓冲无法满足。就算提高上限，还要等 Fleet 创建实例、Pod 获得节点、镜像拉取、地图加载和就绪上报。如果节点也不够，才进一步涉及[节点供给与扩缩](../../operations/cluster/09-节点池与自动扩缩容.md)。这些时间都发生在“想多要几台”和“能立刻开局”之间。

比如从请求扩容到新实例可分配需要 30 秒，这段时间每秒新增两局、没有任何结束或其他补充，一共需要 60 台原有空闲服才能全部立即接下。这个数字只对给定假设成立。实际要看突发到达量、对局结束后的补充速度、启动时间分布和可以接受的排队时间。

### 5.1 怎样用现有对象核对这笔账

以下查询只读，假设命名空间为 `games`，Fleet 名为 `arena-v2`，需要已安装对应 API 并有读取权限。

```bash
kubectl -n games get fleets.agones.dev arena-v2 -o json |
  jq '{desired:.spec.replicas,total:.status.replicas,
       ready:.status.readyReplicas,allocated:.status.allocatedReplicas}'

kubectl -n games get gameservers.agones.dev -l agones.dev/fleet=arena-v2 -o json |
  jq '[.items[].status.state] | group_by(.) | map({state:.[0],count:length})'

kubectl -n games get gameservers.agones.dev -l sessions.example.com/match=m42 -o yaml
kubectl -n games get fleetautoscalers.autoscaling.agones.dev
```

示意输出（前两条，非实测）：

```json
{"desired":12,"total":12,"ready":0,"allocated":10}
```

```json
[{"state":"Allocated","count":10},{"state":"RequestReady","count":2}]
```

另外两台处在 `RequestReady`：进程已请求就绪，但对象尚未切换到 Ready。先看这两台的状态变化、事件和 SDK 日志。如果另一次查询变成 `ready=2` 却仍分配失败，再检查请求命名空间、选择器和缓存更新。两条命令不是同一份事务快照，瞬时差异要按时间线解释。监控时可用 `agones_gameservers_count` 看各状态的当前数量，不能用累计计数器 `agones_gameservers_total` 当空闲库存。

## 6. 对局结束后，旧版本为什么还在

通常先由业务保存结果，再调用 `Shutdown()` 结束实例。Fleet 仍需要这份容量时会补新实例。如果为了省去初始化时间而复用进程，应先清理玩家状态、计时器、旧连接和会话凭据，再调用 `Ready()` 重新开放分配。若先开放再清理，新请求可能读到上一局的状态。

更新 Fleet 模板时，正常滚动更新会跳过仍为 Allocated 的游戏服。新版已有空闲服、旧版仍有人在玩可以同时成立。要查旧版本是否正常排空，先对照实例状态和实际对局记录；只调整副本数也不等于按模板执行滚动发布。

这种保护不能抵御主机断电，也不会把游戏进程的内存自动搬到另一台机器。**补回一个空闲实例，恢复的是接下一局的能力；恢复上一局，需要业务保存的状态和重连协议。**

继续阅读：[组件与职责](https://agones.dev/site/docs/advanced/system-diagram/) · [分配语义](https://agones.dev/site/docs/reference/gameserverallocation/) · [SDK 状态更新](https://agones.dev/site/docs/guides/client-sdks/) · [缓冲策略](https://agones.dev/site/docs/reference/fleetautoscaler/) · [滚动更新](https://agones.dev/site/docs/guides/fleet-updates/)。
