---
title: "Knative Eventing"
sidebar_label: "04. Knative Eventing"
sidebar_position: 4
description: "由一笔订单追踪 CloudEvents、Broker、Trigger、重试和死信，解释零副本接收端的超时与幂等。"
tags: [Kubernetes, Serverless, Knative, Eventing, CloudEvents]
---

# Knative Eventing

一笔订单只生成一次，库存却扣了两次，通知服务一次也没收到。三个数字能同时成立吗？能。发送、匹配、投递和业务提交是不同动作，要分开数。

## 1. Knative Eventing 概述 {/* #knative-eventing-概述 */}

生产者说“订单已经创建”，但不必逐个知道下游。Broker 提供接收和路由能力，Trigger 表达哪个订阅者需要哪些事件。它们不负责让两个数据库共同提交，也不会自动为任意业务生成幂等键。

## 2. 核心概念 {/* #核心概念 */}

### 2.1 事件驱动架构 {/* #事件驱动架构 */}

```mermaid
flowchart TD
  S["订单系统或事件源"] --> B["Broker 接收事件"]
  B -->|"Trigger：创建订单"| I["库存服务"]
  B -->|"Trigger：指定事件类型"| N["通知服务"]
  I -->|"处理失败或响应超时"| R["按该订阅的交付策略重试"]
  R -->|"仍有次数"| I
  R -->|"耗尽且已配置"| D["死信接收端"]
```

图中没有把 Channel 画成每条请求必经的一跳。Channel 和 Subscription 是另一组传递抽象，一些 Broker 实现会使用它们，另一些使用自己的消息后端。快照能解释规则，交付日志和业务记录才能解释这次发生了什么。

### 2.2 CloudEvents 标准 {/* #cloudevents-标准 */}

沿用[入门篇](./02-Knative.md)的订单。下面是结构化形式，HTTP 二进制模式则可把属性放在 `ce-id`、`ce-type` 等头里，正文主要装业务数据。

```json
{
  "specversion": "1.0",
  "source": "/orders",
  "id": "evt-104",
  "type": "com.example.order.created",
  "subject": "orders/o-72",
  "datacontenttype": "application/json",
  "data": {"orderId": "o-72", "items": 3}
}
```

`source` 指事件来源，`id` 在该来源内标识这次事件，`type` 是业务事实的种类。`subject` 可标识所涉及的对象。相同的 `source + id` 应视为同一事件的重复交付；生产者若给重复的业务动作生成了不同 ID，还要有业务级防重。

## 3. 核心组件 {/* #核心组件 */}

### 3.1 Broker（事件代理） {/* #broker事件代理 */}

下面假设 `demo` 已配置默认 Broker 实现，已提供名为 `inventory` 和 `failed-orders` 的两个接收服务。以下示例描述资源关系，不包含安装步骤。

```yaml
apiVersion: eventing.knative.dev/v1
kind: Broker
metadata:
  name: orders
  namespace: demo
spec: {}
```

查 `status.address.url` 和 Ready。它们表示有可用的接收地址，不证明一条指定事件已到订阅者。选型还要看实际后端是否持久化、顺序范围、保留时长与故障后的重放能力。不能从 Broker 这个名字推断出来。

### 3.2 Trigger（触发器） {/* #trigger触发器 */}

```yaml
apiVersion: eventing.knative.dev/v1
kind: Trigger
metadata:
  name: reserve-stock
  namespace: demo
spec:
  broker: orders
  filter:
    attributes:
      type: com.example.order.created
      source: /orders
  subscriber:
    ref:
      apiVersion: serving.knative.dev/v1
      kind: Service
      name: inventory
    uri: /process
  delivery:
    retry: 2
    backoffDelay: PT1S
    backoffPolicy: exponential
    deadLetterSink:
      ref:
        apiVersion: serving.knative.dev/v1
        kind: Service
        name: failed-orders
```

先读 `broker` 再读过滤条件。目标引用解析出地址，相对 URI 指定处理路径。若换成原生 Service，引用的 API 版本是 `v1`；Broker 则属于 `eventing.knative.dev/v1`。这三个引用不能靠改一个名字互换。最后的 `delivery` 还要由所选 Broker 实现支持。

### 3.3 Source（事件源） {/* #source事件源 */}

#### 3.3.1 HTTP Source {/* #http-source */}

已能发送 CloudEvents 的程序可直接向 Broker 地址发送 HTTP 请求。普通 Webhook 可能只有业务 JSON，需接入适配器，完成来源校验和事件封装。收到 HTTP 请求不是集群必然提供名为 `HttpSource` 的标准资源的依据。

#### 3.3.2 Kafka Source {/* #kafka-source */}

假设已安装 KafkaSource，示意如下。它读取消息并尝试向目标交付事件，不等于[通过消费组积压计算副本数的 KEDA](./05-Kubernetes原生Serverless模式.md)。

```yaml
apiVersion: sources.knative.dev/v1
kind: KafkaSource
metadata:
  name: from-orders
  namespace: demo
spec:
  consumerGroup: order-adapter
  bootstrapServers:
    - kafka.kafka.svc.cluster.local:9092
  topics:
    - orders
  sink:
    ref:
      apiVersion: eventing.knative.dev/v1
      kind: Broker
      name: orders
```

这里演示连接关系，不保证生成的事件符合 `reserve-stock`。若上游发出的是普通 JSON，适配器封装后的 `type` 和 `source` 可能都不等于第 2 节示例。先看实际信封，再决定要不要转换。Kafka 中没有积压不证明库存系统已经提交。

#### 3.3.3 GitHub Source {/* #github-source */}

仓库 Webhook 还涉及外部回调地址、事件订阅范围、凭据与扩展组件。先确认平台实际提供哪一种连接器和资源版本。排查时从上游交付 ID 追到适配器，再看转出的 CloudEvent，不能只找应用 Pod。

#### 3.3.4 Ping Source（定时器） {/* #ping-source定时器 */}

```yaml
apiVersion: sources.knative.dev/v1
kind: PingSource
metadata:
  name: heartbeat
  namespace: demo
spec:
  schedule: "*/5 * * * *"
  data: '{"message":"heartbeat"}'
  sink:
    ref:
      apiVersion: eventing.knative.dev/v1
      kind: Broker
      name: orders
```

**问题：** 每五分钟有心跳，为什么库存服务仍然缩到零？

**答案：** 心跳只是到达同一个 Broker，并不匹配订单类型和来源。如果手动把测试心跳直接投给业务入口，反而可能不断唤醒业务，掩盖冷启动问题。

## 4. 事件处理模式 {/* #事件处理模式 */}

### 4.1 发布 - 订阅模式 {/* #发布---订阅模式 */}

两个 Trigger 都匹配创建事件，库存和通知就各有独立的处理机会。若通知 Trigger 只订阅 `com.example.order.paid`，它收不到创建事件是预期行为。若两条规则都指向库存，重复处理甚至可能与重试无关。

### 4.2 序列处理 {/* #序列处理 */}

Sequence 用于让上一步产生的回复事件成为下一步的输入。假设已经安装相应的 Flow 和 Channel 实现，下面的两个端点分别验证订单和处理库存。

```yaml
apiVersion: flows.knative.dev/v1
kind: Sequence
metadata:
  name: validate-order
  namespace: demo
spec:
  channelTemplate:
    apiVersion: messaging.knative.dev/v1
    kind: InMemoryChannel
  steps:
    - ref:
        apiVersion: serving.knative.dev/v1
        kind: Service
        name: validator
    - ref:
        apiVersion: serving.knative.dev/v1
        kind: Service
        name: inventory
```

这是另一种拓扑，要把事件送到这条 Sequence 的地址才会生效。若校验器只回一个空的成功响应，没有回复事件，就不能期待下一步自动获得原始订单。最后一步失败也不会撤销之前的写入。示例中的内存通道不能当成可靠的长期事件存档。

### 4.3 并行处理 {/* #并行处理 */}

Parallel 将输入分给多个分支，每个分支可配置自己的接收者和回复目标。设库存和风控各回一个结果，两个结果抵达同一个接收端不代表它自动做了汇总。若后续要等待两份结果，应使用业务关联键记录已完成的分支、重复回复、超时与补偿策略。若只是独立订阅、各自按事件属性筛选，多条 Trigger 更直观。

## 5. 高级特性 {/* #高级特性 */}

### 5.1 事件过滤 {/* #事件过滤 */}

第 3 节的 `filter.attributes` 针对 CloudEvents 上下文属性精确匹配，多个属性都要成立。`data.amount` 是正文里的字段，不是该表的一项。不要把任意表达式塞进 `filter`。需要扩展过滤语法时先核对 Broker 实现与当前 CRD；依赖业务价格或订单状态的判断也可以放进独立服务。

### 5.2 事件转换 {/* #事件转换 */}

将原始订单变成“库存已预留”是一条新的事实。转换服务应在提交成功后产生不同类型的新事件，提供自己的来源与 ID，保留原订单号用于关联。若回复事件又投回同一个 Broker，不要让原 Trigger 再次匹配，否则可能形成循环。交付策略负责重投，不是字段改写器。

### 5.3 死信队列 {/* #死信队列 */}

第 3 节的 `retry: 2` 表示首次失败后最多再试两次，不是总共两次。`PT1S` 是一秒的 ISO 8601 时长；实际投递间隔还包含处理、超时和调度时间。下面假设出现了实现判定可重试的失败。

| 尝试 | 接收端发生了什么 | 发送方看到什么 |
|---|---|---|
| 第一次 | 库存已扣，响应返回前连接中断 | 未得到确认，准备重试 |
| 第二次 | 同一操作再次送达 | 如果消费者未去重，可能再扣一次 |
| 最后一次仍失败 | 可能从没到达，也可能已成功提交 | 有效配置了死信目标时，尝试向它交付 |

死信接收端也可能不可用。确认它本身 Ready、收到哪一条事件、何时持久化，再决定是否重放。重放前先查库存流水，不能把死信等同于“业务一定没执行”。Broker 和 Trigger 都有 `delivery` 时，核实实现支持和 Trigger 级覆盖规则，不把两个重试数直接相加。

## 6. 与 Knative Serving 集成 {/* #与-knative-serving-集成 */}

### 6.1 事件驱动的函数调用 {/* #事件驱动的函数调用 */}

追踪 `evt-104`：生产者交给 Broker，规则匹配后向库存服务发起 HTTP 投递。若库存 Revision 缩到零，这次交付本身就是[唤醒请求](./08-从零副本到首个响应.md)。Broker 的接收响应与库存服务的处理响应分属两次交互，不能只看到前一个成功就标记订单处理完成。

### 6.2 自动扩缩容集成 {/* #自动扩缩容集成 */}

假设交付端给一次尝试 5 秒，冷启动需要 12 秒。第一次可能已超时，后一次到来时 Pod 还在启动。即使第二次成功，也要排除第一次在下游继续执行的可能。重试会增加 HTTP 次数，KPA 看到的是负载，不是去重后的订单数。若订阅者是没有唤醒机制的普通零副本 Service，单纯延长超时没有用。

## 7. 监控和调试 {/* #监控和调试 */}

### 7.1 事件流监控 {/* #事件流监控 */}

```bash
kubectl -n demo get brokers.eventing.knative.dev orders -o json | jq '
  {url:.status.address.url, conditions:.status.conditions}'
kubectl -n demo get triggers.eventing.knative.dev -o json | jq '
  .items[] | {name:.metadata.name,broker:.spec.broker,
    filter:.spec.filter,filters:.spec.filters,target:.status.subscriberUri,
    delivery:.spec.delivery,conditions:.status.conditions}'
kubectl api-resources --api-group=sources.knative.dev
```

目标地址可能包含内部信息，分享前先脱敏。Trigger Ready 只能证明对应规则已经配置，不是每次交付的回执。若目标地址字段在所装版本中未提供，回到对象的完整状态和条件。

### 7.2 调试事件 {/* #调试事件 */}

把生产者的 `source + id`、Trigger 名、订阅者收到的事件、HTTP 结果、业务操作号、提交结果排在同一条时间线上。若发生转换，还需记录输入和输出 ID 的对应关系。不要用一条 Kubernetes Event 替代业务事件记录。

### 7.3 指标监控 {/* #指标监控 */}

分别统计接收数、命中数、尝试数、最终成功数、死信交付数和业务提交数。一个事件命中两个订阅者、其中一个多试一次，就可能产生三次投递尝试。用订单 ID 查日志和流水，不要用它作为监控时序标签。

## 8. 故障排除 {/* #故障排除 */}

### 8.1 常见问题 {/* #常见问题 */}

- Broker 已收到、Trigger 完全未匹配：先比对真实事件属性和规则，再看 Broker 名字与命名空间。
- 规则已匹配，没有成功响应：检查目标地址、路径、状态码、交付超时、版本路由和冷启动。
- 接收端成功，业务记录缺失：检查应用是否在可靠保存之前就提前确认。
- 重试已耗尽，死信也不存在：查死信目标配置、可达性、实际接收和存储，不能仅看原 Trigger。

### 8.2 调试技巧 {/* #调试技巧 */}

同一个事件多个订阅者中只有一个失败，优先按失败分支排查。向原 Broker 重新投递可能让其他已成功的分支再次执行。若选择定向补偿，仍应保留原始关联信息并复核去重边界。

## 9. 最佳实践 {/* #最佳实践 */}

### 9.1 事件设计 {/* #事件设计 */}

对同一消费者，可用 `消费者名 + source + id` 建立唯一约束。多个独立订阅者共享去重表时若少了消费者维度，先到的库存处理可能让通知服务误以为自己也已处理。

### 9.2 架构模式 {/* #架构模式 */}

能在同一数据库完成时，在同一个事务中插入去重记录并扣库存，提交成功再确认。先写去重记录、另一个事务扣库存，中途宕机会出现“记作已处理但没有扣库存”。若操作跨外部系统，还要用业务幂等键、事务外盒或对账补偿。Sequence 排好调用顺序不等于自动实现回滚。

### 9.3 性能优化 {/* #性能优化 */}

处理能力不足时，先区分新增事件、重试流量和积压年龄。若依赖系统已饱和，无限制增加并发会加重失败；若主要是冷启动，则比较保留热副本、调整交付预算与异步接收三种方案，并明确接收成功后由谁负责完成工作。

## 10. 总结 {/* #总结 */}

**自检：** 三次投递，两次响应失败，一次成功，能推断库存只扣了一次吗？

**答案：** 不能。用业务流水与唯一约束验证。失败可能发生在提交之后，成功也可能只是成功接受了异步任务。

## 11. 参考资料 {/* #参考文献 */}

[CloudEvents](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) · [事件源](https://knative.dev/docs/eventing/sources/) · [KafkaSource](https://knative.dev/docs/eventing/sources/kafka-source/) · [过滤与订阅](https://knative.dev/docs/eventing/triggers/) · [失败投递](https://knative.dev/docs/eventing/event-delivery/) · [Sequence](https://knative.dev/docs/eventing/flows/sequence/) · [Parallel](https://knative.dev/docs/eventing/flows/parallel/) · [ACK 事件驱动](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/overview-7/)
