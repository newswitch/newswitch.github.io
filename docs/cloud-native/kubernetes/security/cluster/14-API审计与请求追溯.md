---
title: "Kubernetes API 审计：从一次副本变更追到请求与结果"
sidebar_label: "14. API 审计与请求追溯"
sidebar_position: 14
description: "用副本数回退、创建被拒和 Pod 重建三个案例理解 API Server 审计策略、请求阶段、日志检索及归因边界。"
tags: [Kubernetes, 审计, RBAC, API Server]
---

# Kubernetes API 审计：从一次副本变更追到请求与结果

10:02，订单服务的期望副本数从 8 变成 3。开发说没发布，HPA 还在，Git 里写的也是 8。如何判断是人手动改的、自动伸缩触发的，还是发布系统重新同步了旧配置？

先明确要查的事实：**哪个集群的哪个对象，哪个字段，在什么时间发生了变化？** 就绪副本从 8 降到 3 可能只是五个副本探针失败。只有期望值也变了，才值得沿写请求回查。

## 1. 三种记录分别能证明什么

```bash
kubectl -n shop get deployment orders -o json |
  jq '{uid:.metadata.uid,generation:.metadata.generation,
       desired:.spec.replicas,ready:.status.readyReplicas,
       available:.status.availableReplicas}'
kubectl -n shop get hpa
kubectl -n shop get events --field-selector involvedObject.name=orders
```

| 记录 | 从哪里产生 | 回答的问题 | 不能单独证明 |
|---|---|---|---|
| 对象及其状态 | API 中当前保存的声明与控制器上报的状态 | 现在期望几份、可用几份 | 当时是谁提交的 |
| Kubernetes Event | 控制器、调度器、kubelet 等报告的事件 | 为什么调度失败、驱逐、重新伸缩 | 每次 API 写入都被完整记录 |
| API 审计事件 | API Server 依审计策略生成 | 请求身份、动作、对象、阶段与响应 | 容器内具体执行过程和最终业务效果 |

一次外部请求进入 API Server 后，审计上下文随处理过程补充身份、授权、准入和响应信息。策略决定哪些事件值得记录、记录到哪一层；后端负责落到本地文件或发送给审计接收服务。审计 Webhook 是投递日志的后端，不是决定业务请求是否合规的[准入 Webhook](./03-ValidatingWebhook.md)。

## 2. 为什么一次操作可能有多条记录

### 2.1 先按请求分组，再数操作

| 阶段 | 已知事实 | 不要误判 |
|---|---|---|
| `RequestReceived` | API 处理链收到请求 | 此时身份和最终授权结果可能还不完整 |
| `ResponseStarted` | 长请求如 watch 已发送响应头 | 并非每个普通写请求都会有这一行 |
| `ResponseComplete` | 响应处理完成 | 还要读返回码；拒绝也能走到这里 |
| `Panic` | 处理期间发生 panic | 不是普通的策略拒绝 |

同一 API 请求在不同阶段沿用同一个 `auditID`。若三台 API Server 汇总到一起，要先限定集群；客户端重试属于新的请求，不能只按对象名和秒数去重。`requestReceivedTimestamp` 是接收时间，`stageTimestamp` 是当前阶段时间。两者之差是处理到该阶段的时间，长连接的完整时长不是普通 API 写延迟。

另有三个常被混淆的编号：

- `objectRef.uid` 若存在，标识这一次资源实例；同名重建会改变 UID，资源还没创建成功时它可能为空。
- `AdmissionReview.request.uid` 用于配对一次 Webhook 调用和响应，不应当成整个 API 请求的审计编号。
- `metadata.generation` 是对象期望状态的代次，不是请求编号。控制器写状态通常不会产生新的期望代次。

### 2.2 从用户到控制器，中间换了身份

用户提交 Deployment，Deployment 控制器写 ReplicaSet，ReplicaSet 控制器再创建 Pod。这是三次不同的 API 交互，不能用第一个 `auditID` 串到底。用创建时间、对象 UID、`ownerReferences`、修订版本和控制器事件把对象关系补齐。

`user.username` 是 API Server 识别的请求主体。若存在 `impersonatedUser`，要同时保留原调用者与被模拟者。共享的发布服务账号通常只能指向某条自动化路径，具体是谁触发还需查对应流水线记录。`userAgent` 与来源地址只能辅助定位，不能单独证明操作者。

## 3. 按排查问题设计记录范围

审计策略按顺序首条匹配生效。下面是自管集群的最小教学示例，不是完整生产策略。它保留一般请求的元数据，只对 shop 中的伸缩子资源写入记录请求体；明确排除敏感对象的正文。注意策略使用 API **组名** `apps`，不是 `apps/v1`。

```yaml
apiVersion: audit.k8s.io/v1
kind: Policy
omitStages: ["RequestReceived"]
rules:
  - level: Metadata
    resources:
      - group: ""
        resources: ["secrets", "configmaps"]
  - level: Request
    namespaces: ["shop"]
    verbs: ["patch", "update"]
    resources:
      - group: apps
        resources: ["deployments/scale"]
  - level: Metadata
```

`None` 不记录，`Metadata` 不采请求和响应正文，`Request` 增加请求体，`RequestResponse` 再增加响应体。若把最后一条放到最前面，伸缩请求也只剩元数据。若直接改 Deployment 主对象，本例同样只会留下元数据。不要为了补这一处证据就全局打开正文记录，工作负载配置、参数和返回内容也可能含敏感数据。

自管集群需核对每台 API Server 的 `--audit-policy-file` 与实际后端，例如文件路径 `--audit-log-path` 或 `--audit-webhook-config-file`。策略文件只放在运维机上不会生效；静态 Pod 还要核对进程可见的挂载。另查轮转、保留时间、投递失败、读取权限和脱敏，限制原始记录的传播。策略变更不会补出过去没采到的正文。

## 4. 谁把副本数从 8 改回了 3

假设已有授权访问的、按集群和故障时段筛过的 JSON Lines 文件，每行是一个审计事件。以下命令只输出定位所需的字段，不输出整个对象。示例使用 jq；云端导出的字段若被展开或改名，要先做映射。

```bash
jq -r '
  select(.stage == "ResponseComplete")
  | select(.objectRef.apiGroup == "apps" and .objectRef.resource == "deployments")
  | select(.objectRef.namespace == "shop" and .objectRef.name == "orders")
  | select(.verb == "update" or .verb == "patch")
  | [.stageTimestamp, .auditID, .user.username, (.impersonatedUser.username // "-"),
     .verb, (.objectRef.subresource // "main"), (.responseStatus.code // "-")]
  | @tsv
' audit.jsonl | sort
```

假设下表各行时间都是 UTC，同一集群的时钟已对齐。为便于阅读，身份和请求编号做了缩写：

```text
10:01:50  a1  autoscaler  -  update  scale   200
10:01:54  a2  deploy-ctl  -  update  status  200
10:02:03  a3  ci-sync     -  patch   main    200
10:02:09  a4  autoscaler  -  update  scale   409
```

1. `a1` 成功写了伸缩子资源。若按第 3 节采集，可核对 `requestObject.spec.replicas` 是否为 8。PATCH 请求体也可能是操作数组，不能总按完整对象读取。
2. `a2` 写的是状态，不是期望副本数。仅凭控制器最后一次修改时间不能认定它把规模改小了。
3. `a3` 命中主资源，值得检查，但 200 不说明补丁改了哪个字段。先排除 `dryRun=All` 的预演，再与当次提交差异、流水线时间线、变更前后的对象快照核对。
4. `a4` 返回冲突，本次更新没有成功。查后续重试；不要用最后一个发请求的身份充当最后的成功写入者。

如果流水线记录显示当次确实提交了 `replicas: 3`，快照也显示在这期间从 8 变成 3，而且没有其他成功写入，才有证据指向声明式同步覆盖伸缩目标。后续要协调[字段所有权](../../commands/03-kubectl声明式变更与安全删除.md)与[HPA](../../controllers/09-HPA.md)，而不是反复手动扩容。若只有表中四行，结论应止于“主资源补丁待核实”。

## 5. 创建被拒绝，为什么搜不到 Pod 名

若创建被拒绝，没有持久化的对象可查。控制器使用 `generateName` 时最终名称还可能未确定。先按时间、命名空间、资源类型与请求动作筛选，再看主体和拒绝阶段。

```bash
jq -c '
  select(.stage == "ResponseComplete" and .verb == "create")
  | select(.objectRef.namespace == "shop" and .objectRef.resource == "pods")
  | select(.responseStatus.code == 403)
  | {auditID, actor:.user.username, subresource:.objectRef.subresource,
     decision:.annotations["authorization.k8s.io/decision"],
     reason:.responseStatus.reason}
' audit.jsonl
```

授权注解若明确显示 `forbid`，先核对身份、组、资源和动词。若显示 `allow` 却最终是 403，结合响应原因和 ReplicaSet 的 FailedCreate 事件核对配额、Pod 安全标准或验证策略。注解缺失则不能替它填一个结论。上面的查询只覆盖 403；调用超时或服务内部失败也可能是别的返回码。

### 5.1 删除 Pod 后又出现同名实例，谁撤销了删除

先区分删除请求被接受、对象带上删除时间、旧实例退出和新实例创建。StatefulSet 控制器补出的 Pod 可以同名而 UID 不同，无需有人“撤销”删除。按时间查 `delete`、`create` 以及 `pods/eviction` 子资源请求；若涉及整批删除，也要考虑 `deletecollection`。缺少旧对象 UID 时，结合控制器归属、创建时间和旧实例日志，标出仍不能确认的部分。

## 6. 迁到 ACK 后从哪里查

在 [ACK 的 API Server 审计](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/work-with-cluster-auditing)中，先核对目标集群是否开启审计、关联了哪个 SLS Project 和日志库、事件是否仍在保留范围。按故障时间和命名空间找资源操作明细，再核对调用身份、子资源和返回码。控制台没有展示正文时，先确定实际采集级别，不能默认后台一定保存了完整请求。

云平台上“谁调整了集群资源”和 Kubernetes 内“谁修改了 Deployment”是两个问题。前者找对应云服务的操作记录，后者找 API 审计。若云控制器根据 Service 更新了负载均衡器，两边的主体和编号可能不同，需要用外部资源标识、控制器事件和时间线关联。

### 6.1 谁在反复列举 Pod

先取一个已限定集群、故障时窗和访问权限的脱敏样本。以下假设 `audit.ndjson` 每行是一条 Kubernetes 审计 Event，保留了完成阶段。若平台把字段平铺或外包一层，先对照实际结构。用 `jq` 汇总有限样本，不把全天日志一次读入内存。

```bash
jq -s '
  map(select(.stage == "ResponseComplete"
    and .verb == "list" and .objectRef.resource == "pods"
    and .auditID != null))
  | unique_by(.auditID)
  | group_by([(.impersonatedUser.username // .user.username),
              .userAgent, .objectRef.namespace, .responseStatus.code])
  | map({principal:(.[0].impersonatedUser.username // .[0].user.username),
         agent:.[0].userAgent, namespace:.[0].objectRef.namespace,
         code:.[0].responseStatus.code, attempts:length})
  | sort_by(.attempts) | reverse | .[:5]
' audit.ndjson
```

```text
整理后的示例
主体                                          客户端         空间   状态   次数
system:serviceaccount:tools:inventory          inventory/1    null   200    480
system:serviceaccount:tools:inventory          inventory/1    null   429     60
system:serviceaccount:team-a:status-board      board/2        team-a 200     35
```

第一组说明窗口内有 480 次已记录的成功 LIST 尝试，不是 480 个独立用户或 480 次完整同步。对无命名空间的记录，回看脱敏后的 `requestURI` 路径，确认是跨空间列举还是字段缺失。再核实有无 `limit`、`continue`、选择器；无需对外分享令牌值。使用模拟身份时还需单独追溯原始主体和授权。

这份统计主动排除了仍在进行中的请求、没有完成阶段的事件和 WATCH。若策略省略了 ResponseComplete，要换可用阶段重新定义口径，不把空数组解释成零请求。客户端名可自报，多个副本常共用同一身份。结合[控制面大盘](../../../public-cloud/alibaba-cloud/ack/02-从ACK手册到自建集群.md)、发布窗口和每个进程的初始化计数，才能判断是否存在[重复观察](../../extensions/development/05-client-go-informer源码分析.md)。

**自检：** 只找到一条发布账号的成功 PATCH，没有请求体，能否断定操作者和修改字段？

**答案：** 不能。它说明该身份的请求得到了成功响应。还要确认是否预演、变更内容、对象版本，以及哪个人或自动化任务使用了这个身份。若该时段根本没有记录，要区分策略未命中、查询范围错误、投递异常和保留期已过。

参考：[审计阶段、策略与后端](https://kubernetes.io/docs/tasks/debug/debug-cluster/audit/) · [审计事件字段](https://kubernetes.io/docs/reference/config-api/apiserver-audit.v1/) · [RBAC 权限核对](../identity/03-RBAC.md)

## 7. 用户创建成功，Operator 为什么仍然报拒绝

想象一个自定义对象 `Backup/nightly` 触发 Job。下面是按字段缩写的审计示例，非真实日志：

```text
09:00:00 a1  alice                    create backups       201
09:00:01 b2  system:serviceaccount:ops:backup-controller create jobs 403
09:00:02 c3  system:serviceaccount:ops:backup-controller patch backups/status 200
```

第一行只证明用户的请求成功；第二行是另一份凭据、另一种资源、另一次鉴权；第三行可能只是成功写回“备份失败”。按对象 UID、命名空间、控制器时间和 ownerReferences 串联，不会有一个 auditID 贯穿三次调用。

- 看 [认证与授权](./02-认证与鉴权.md)：401 先核实凭据；403 要结合授权决策注解、响应消息和策略事件。管理机用 `kubectl auth can-i create jobs.batch -n shop --as=system:serviceaccount:ops:backup-controller` 仅模拟授权，执行者需有模拟权限，依赖组授权时还要还原实际组。返回 yes 也不代表准入通过。
- 看 [准入](../../controllers/10-准入控制器.md)：授权允许仍可能被校验拒绝。Webhook 明确拒绝与调用超时不同；后者要核对服务端点、证书、超时预算与失败策略。客户端超时而落盘结果未知，按名字、UID 和期望字段查回再决定是否重试。
- 看 [版本转换](../../architecture/08-CRD版本转换与存储迁移.md)：控制器按另一个版本列举对象也可能因转换失败而收不到事件。若完全没有第二行，先查审计策略是否记录，再查 [Operator](../../extensions/01-api-operators/05-控制器与Operator模式.md) 的选主、监听权限、缓存同步和队列，不能直接认定缺创建权限。

**如果已经写出两个相同备份怎么办？** 控制器应按源对象 UID 和一次计划时间构造稳定操作标识，重试先核验已有结果与归属。仅比较资源名会把同名重建误当成旧任务。
