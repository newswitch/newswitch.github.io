---
title: "kubectl 很慢，API Server 在等什么"
sidebar_label: "06. APF 请求排队与并发隔离"
sidebar_position: 6
description: "沿 FlowSchema、PriorityLevelConfiguration 与并发席位解析列表风暴、排队、拒绝和观察指标。"
tags: [Kubernetes, APF, API Server, 可观测性]
---

# kubectl 很慢，API Server 在等什么

一次发布后，控制器报 `client-side throttling`，同事运行 `kubectl get pods` 要等两秒，入口还有少量 HTTP 429。三条记录可以同时出现，但不能把它们当成同一个请求的三个阶段。先问：**请求发出去了吗，谁作了决定，处理它的那台 API Server 当时在做什么？**

以一次逻辑查询为例。以下只画拥塞相关环节，省略认证、授权等细节。图里每次重试都是一次新的尝试，不保证落在原实例。

```mermaid
flowchart TD
    A["客户端准备一次调用"] --> B{"本地限速器放行？"}
    B -->|还没有| C["等待令牌或本地截止"]
    B -->|放行| D["连接入口并发送请求"]
    D -->|入口直接拒绝| E["核对入口记录"]
    D -->|转发| F["某台 API Server 匹配请求"]
    F --> G{"受限级别有足够席位？"}
    G -->|有| H["开始执行请求"]
    G -->|不足| I{"允许排队且有空间？"}
    I -->|是| J["等待调度"]
    I -->|否| K["拒绝请求"]
    J -->|获得席位| H
    J -->|等不到| L["超时或取消"]
    H --> M["读取缓存或访问存储等"]
```

API Priority and Fairness（APF，API 优先级与公平性）解决的是**并发隔离**。服务端希望一个批量盘点程序再忙，也给其他控制器保留执行机会。它不决定哪个 Pod 先被调度，也不是每秒给某用户发固定张数的票。

## 1. 请求先被分到哪一组

### 1.1 同一账号读 Pod，为什么两次进了不同的流

按 [FlowSchema 的匹配规则](https://kubernetes.io/docs/reference/kubernetes-api/flowcontrol/flow-schema-v1/)，先确定请求者，再看动词、API 组、资源与作用范围。下面是用于阅读的规则示意，假设 `inventory-low` 级别已经存在。不要把它当作生产集群的推荐配置。

```yaml
apiVersion: flowcontrol.apiserver.k8s.io/v1
kind: FlowSchema
metadata:
  name: inventory-read
spec:
  matchingPrecedence: 800
  priorityLevelConfiguration:
    name: inventory-low
  distinguisherMethod:
    type: ByNamespace
  rules:
    - subjects:
        - kind: ServiceAccount
          serviceAccount:
            namespace: tools
            name: inventory
      resourceRules:
        - apiGroups: [""]
          resources: ["pods"]
          verbs: ["list", "watch"]
          namespaces: ["team-a", "team-b"]
          clusterScope: false
```

假定身份是 `system:serviceaccount:tools:inventory`。`tools` 是账号所在空间，`team-a` 和 `team-b` 是请求的目标空间。假定没有排序更靠前的匹配规则：

| 请求 | 在这条规则里的结果 |
| --- | --- |
| 列举 team-a 与 team-b 的 Pod，各发一次 | 两次匹配同一个级别，按目标命名空间分成两条流 |
| 读取 team-a 中名为 web 的单个 Pod | 动词为 get，不在 list、watch 中 |
| 列举所有命名空间的 Pod | 请求没有指定目标空间，需匹配 clusterScope；这里为 false |
| 列举 team-a 的 Deployment | API 组和资源均不匹配 |

多条 FlowSchema 都能匹配时，`matchingPrecedence` 数值小的优先，同值按名称字典序选第一条。它决定**先用哪条分类规则**，不决定谁先从队列出来。未命中本条会继续匹配其他规则，不表示授权失败。

流由命中的 FlowSchema 和区分值共同标识。改为 `ByUser` 后，十个副本共用这个账号仍可能在一条流里；不指定区分方法时，同一规则匹配的请求归为一条流。分成两条流也不代表各自独占一半算力。

### 1.2 份额、并发席位与每秒请求数如何换算

[API Server 参数](https://kubernetes.io/docs/reference/command-line-tools-reference/kube-apiserver/)中的 `--max-requests-inflight` 与 `--max-mutating-requests-inflight`，在启用 APF 时相加，形成**单个实例**用于计算分配的并发总量；关闭 APF 时才分别限制非修改与修改请求。不能把启动参数直接读成独立的读写 QPS。

假设一个实例的两项参数分别为 400、200。为简化计算，所有参与分配的名义份额合计 300，某受限级别的 `nominalConcurrencyShares` 为 30。它的名义值是 `600 × 30 / 300 = 60` 席。调度时还会受可出借比例 `lendablePercent`、借入上限 `borrowingLimitPercent` 和其他级别需求影响。名义值不是实时空闲数，也不能把三台实例的空闲席位借给一台热点实例。

把一个席位占用一秒记作一个“席位秒”。在稳态下，先按请求类型分别估算，再相加：

```text
平均占用席位 ≈ 每秒到达数 × 每次请求的平均席位秒
只读单对象：200 次/秒 × (1 席 × 0.02 秒) = 4 席
批量列举：   30 次/秒 × (3 席 × 0.50 秒) = 45 席
若列举时间升到 0.80 秒：30 × 3 × 0.80 = 72 席
```

同样的请求频率，需求从 49 席涨到 76 席。假设当时只能使用 60 席，持续输入就要等待或被拒绝。计算的是**需要的容量**，不是声称实际同时执行了 76 席。例中权重与时间是教学假设；真实请求占用的席位还可能随阶段变化。

### 1.3 有空队列还会拒绝请求吗

[PriorityLevelConfiguration](https://kubernetes.io/docs/reference/kubernetes-api/flowcontrol/priority-level-configuration-v1/) 的 `Limited` 级别把超额请求交给 `limitResponse`。`Reject` 直接拒绝超出并发能力的请求，`Queue` 则允许有限等待。读下面的 `spec.limited.limitResponse` 片段：

```yaml
type: Queue
queuing:
  queues: 16
  handSize: 3
  queueLengthLimit: 20
```

假设一条流按散列得到的三个候选队列是 2、7、11。负载较轻时可以在候选中择队；三条都满时，即使还有其他空队列，也可能拒绝它。整个队列组最多等待 `16 × 20 = 320` 个请求，单条流至多在候选队列中等待 `3 × 20 = 60` 个，还会和其他流共享。这两个数都不是可同时执行的席位数。

- 增加 `queues` 可减少流之间碰撞，代价是额外内存。
- 增加 `handSize` 能改善两条流恰好撞在一起的情况，也可能让少数重流量调用者占到更多队列。
- 拉长 `queueLengthLimit` 可以吸收短突发，却不能提高执行速度。排到队首时客户端若早已超时，等待换来的可能只是更多重试。

### 1.4 一万个 WATCH 占了一万个席位吗

[APF 对 WATCH 和写请求的估算](https://kubernetes.io/docs/concepts/cluster-administration/flow-control/)强调初始阶段与持续阶段的区别。一个需要交付初始对象的 WATCH 在这段突发完成后会释放相应的执行席位，而长连接仍持续占用连接、内存和发送资源。发生写入时，服务端还会估算通知相关观察者的额外工作，并在实际写入完成后计入额外席位占用。

因此，稳定维持一万个观察者、同一秒重建一万个观察者、每秒修改大量被观察对象是三种负载。分别看存量连接、初始化事件和响应字节、写入频率与通知扇出。开启[流式初始列表](./05-API对象版本与ListWatch.md)后，也不能因为 LIST 次数少了就宣布压力消失。

## 2. 用证据区分等待与执行

### 2.1 用响应头核对真正命中的规则

先看同一次失败的调用记录。以下命令只用于已授权的查询。第一条示范从**当前身份**的一次小范围 LIST 中筛选少量响应头；若原问题属于另一个 ServiceAccount，改用它已有的脱敏客户端记录，不能拿管理员的结果代替。调试级别会在本地产生详细信息，不要保存或转发未过滤的输出。

```bash
kubectl -n team-a get --raw='/api/v1/namespaces/team-a/pods?limit=1' -v=8 2>&1 \
  | grep -Ei 'x-kubernetes-pf-(flowschema|prioritylevel)-uid|audit-id|retry-after'
kubectl get flowschemas -o custom-columns='NAME:.metadata.name,UID:.metadata.uid,ORDER:.spec.matchingPrecedence,LEVEL:.spec.priorityLevelConfiguration.name'
kubectl get prioritylevelconfigurations -o custom-columns='NAME:.metadata.name,UID:.metadata.uid,TYPE:.spec.type'
```

```text
一次请求的响应头（标识符缩写）
X-Kubernetes-PF-FlowSchema-UID: fs-7a
X-Kubernetes-PF-PriorityLevel-UID: pl-2c

规则名            UID     ORDER   LEVEL
inventory-read    fs-7a   800     inventory-low
级别名            UID     TYPE
inventory-low     pl-2c   Limited
```

[调试指南](https://kubernetes.io/docs/reference/debug-cluster/flow-control/)里的这两个 UID 分别标识配置对象，不是请求 ID，标准审计事件也不直接记录这两个响应头。规则删掉重建后即使名字相同，UID 也可能变化。若命令产生重试，按每次 HTTP 响应分组，避免把首个 429 与最后一个 200 的头拼到一起。入口剥离响应头、日志级别不够或客户端未发送都可能看不到输出。

### 2.2 一次 429 到底能证明什么

| 同一时间窗里的观察 | 目前能说什么 | 下一条证据 |
| --- | --- | --- |
| 日志明确写本地限速，尚未执行传输 | 客户端在等令牌 | [客户端调用时间线](../operations/access/02-kubectl命令行工具.md)，检查后续是否真的发出 |
| 入口返回 429，入口记录显示未选上游 | 这一次在入口结束 | 核对该路由的限制和重试来源 |
| 收到 429 和两个 PF 头 | 请求经过分类，不等于由 APF 拒绝 | 比较实例、规则、级别和拒绝原因计数 |
| PF 头存在、APF 没有拒绝，驱逐操作返回 429 | 也可能是驱逐会违反中断预算 | 查响应正文、对应 PDB 和可用副本数 |
| 200 但总耗时上涨 | 已执行的请求也可能等过队 | 分开看队列等待、实际处理和客户端解码 |

下面保留 `execute` 标签，先分组看记录过等待的样本。假设已经限定单个集群、使用经典直方图，并且采集端保留了这些标签：

```promql
histogram_quantile(0.99,
  sum by (instance, priority_level, flow_schema, execute, le) (
    rate(apiserver_flowcontrol_request_wait_duration_seconds_bucket{
      priority_level="inventory-low",flow_schema="inventory-read"
    }[5m])
  )
)
```

不能把 `execute="true"` 读成“最终返回成功”。例如在 [APF 过滤器实现](https://raw.githubusercontent.com/kubernetes/kubernetes/master/staging/src/k8s.io/apiserver/pkg/util/flowcontrol/apf_filter.go)中，等待结束但没有执行回调的路径也会根据请求对象是否存在传入该标签。直接拒绝的请求不一定贡献排队样本。若等待分位数变好而 429 上升，先查派发量和拒绝量。对照[席位、等待与拒绝三组指标](../../../sre/observability/kubernetes/11-Kubernetes控制面核心指标与告警.md)，再用[审计事件](../security/cluster/14-API审计与请求追溯.md)定位调用方。

## 3. 先减少重复工作

### 3.1 恢复时先验证哪条假设

假设发布后 08:10 有十二个控制器副本同时启动；08:11 某实例的盘点级别排队，其他实例较空；08:12 开始出现重试。先分开三个问题：

1. **是不是做了相同的工作？** 对齐启动时间、用户、目标范围和选择器。多个处理器各建一份相同的观察缓存，先考虑在进程内共享[Informer](../extensions/development/05-client-go-informer源码分析.md)。不同进程不会因为使用相同代码而自动共享。
2. **是不是把突发集中到同一处？** 对照[多副本控制面分流](./07-多副本控制面与混合版本升级.md)，看各实例执行席位和 LIST 响应体积，不看集群平均 QPS 下结论。
3. **是否越重试越忙？** 依响应中的 `Retry-After`、调用截止时间和操作语义决定是否重试，设置总次数上限、退避和抖动。写请求若结果未知，先查对象现状，不能把超时当作未写入。

恢复后在同等对象规模和启动并发下比较初始同步耗时、每个副本的尝试次数、拒绝增量与其他控制器的收敛时间。如果只是加长队列让 429 消失，客户端超时和重试反而增加，问题并未解决。把全部账号都改成豁免也会削弱保护。

**问题：** 排队 P99 为 2 秒、请求 P99 为 3 秒，实际执行 P99 就是 1 秒吗？

**答案：** 不能相减。两个分位数通常对应不同的请求，还要核对各指标计时范围。要还原一次请求，使用同一身份、请求标识和时间段的审计或跟踪记录。

[驱逐接口的 429](https://kubernetes.io/docs/concepts/scheduling-eviction/api-eviction/) · [APF 机制与指标](https://kubernetes.io/docs/concepts/cluster-administration/flow-control/) · [官方调试指南](https://kubernetes.io/docs/reference/debug-cluster/flow-control/)
