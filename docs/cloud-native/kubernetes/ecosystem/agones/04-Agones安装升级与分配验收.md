---
title: "从安装 Agones 到验收第一台可分配游戏服"
sidebar_label: "04. Agones 安装升级与分配验收"
sidebar_position: 4
description: "从 Helm、CRD、Webhook 和聚合 API 到 SDK 就绪、实际分配与 UDP 回包，逐层判断一台游戏服能否接局。"
tags: [Kubernetes, Agones, Helm, GameServer]
---

# 从安装 Agones 到验收第一台可分配游戏服

假设平台显示 Agones 的 Pod 全部就绪，匹配系统却拿不到服务器。另一个区域恰好相反，匹配系统拿到了地址，玩家却一直卡在连接界面。两边该查同一组日志吗？

沿用[一台游戏服同时只接一局](./03-Agones游戏服务器与对局分配.md)的例子。把一局拆成三段，每段由不同的组件负责：

| 要完成的事 | 请求走向 | 可以带往下一段的证据 |
|---|---|---|
| 备好空闲进程 | 管理端 → Kubernetes API → 准入 Webhook → 持久化 Fleet → 控制器创建下级资源 → 游戏进程通过 SDK 报就绪 | 指定命名空间和标签下有 Ready 的 GameServer |
| 取得本局的使用权 | 匹配系统 → Kubernetes 聚合 API → Agones 分配逻辑 → 更新选中对象 | 这一次返回 Allocated、游戏服名字和连接端点 |
| 玩家实际进服 | 玩家 → 返回地址的 UDP 端口 → 节点的端口映射 → 游戏容器 | 目标进程收到报文，客户端收到与本次请求对应的回复 |

这个例子里，**玩家的数据报不经过 kube-apiserver，也不经过分配接口**。因此检查集群组件、领取一次服务器、从玩家网络访问是三种不同的测试。下面是文档推演，输出为示例。安装、创建 Fleet、分配和结束游戏都会改变状态，仅适合经授权的隔离环境。

切换云、Windows 或引擎时，继续读[平台差异与多语言接入](./12-平台差异与多语言接入.md)。

## 1. 先确定集群能否承载这个版本

[Agones 安装矩阵](https://agones.dev/site/docs/installation/)列出 1.63.0 在 GKE 测试的 Kubernetes 版本为 **1.35、1.36、1.37**。即使你正在读 Kubernetes 1.38 的文档，也不能把 1.38 算入这份支持列表。换托管平台或自建集群时还要核对网络、节点和控制面条件。

```bash
kubectl config current-context
kubectl version
kubectl get nodes -o wide
helm version
```

在管理终端先确认上下文和服务端版本。按[集群准备说明](https://agones.dev/site/docs/installation/creating-cluster/)检查以下三件事：

1. **谁能调用谁？** 自建控制面要支持并启用变更与验证准入 Webhook，能够访问其后端和聚合 API 服务。管理端能连到 API Server，不代表 API Server 能反向访问集群内的服务。
2. **进程落在哪里？** 预留系统组件的副本容量，生产环境优先考虑独立系统节点池。游戏节点还要有足够的 CPU、内存和未冲突的主机端口。系统组件和游戏服分命名空间，只解决对象组织和部分权限问题，不会自动把进程分到不同机器。
3. **谁能访问这个地址？** 示例使用动态 UDP 端口，默认候选范围是 7000–8000。先确认这些端口可由集群网络实现映射，再按授权客户端来源检查路由和防火墙。仅在单个端口放行一次，不保证下一次分配也可达；内网地址也不会因放行端口变成公网地址。

## 2. 用 Helm 安装时，哪些选择会改变后面的结果

[安装方式](https://agones.dev/site/docs/installation/install-agones/)二选一。下面主线用 Helm，把控制组件放在 `agones-system`，游戏服务器放在 `games`。不要再在同一个集群用另一套清单安装一次：CRD、Webhook、APIService 等对象属于整个集群，换个命名空间不能隔离它们。

### 2.1 先核对包版本，再看渲染出的资源

[Helm 安装页](https://agones.dev/site/docs/installation/install-agones/helm/)对这版列出的前提为 Helm 4.1.3 及以上。前两条命令会更新本地仓库信息。先找 `APP VERSION` 为 1.63.0 的行，再以该行的 `CHART VERSION` 为准；下面假设查到的包版本也为 1.63.0。

```bash
helm repo add agones https://agones.dev/chart/stable
helm repo update agones
helm search repo agones/agones --versions
chart_version=1.63.0
helm show chart agones/agones --version "$chart_version"
```

准备 `games-values.yaml`。Chart 默认面向 `default`，仅在 `kubectl` 命令里加 `-n games` 不会让 Chart 为该空间准备游戏服所需的身份与权限。下面只配置一个游戏空间。

```yaml
gameservers:
  namespaces: [games]
  minPort: 7000
  maxPort: 8000
agones:
  allocator:
    service:
      serviceType: ClusterIP
  ping:
    install: false
```

本例从 Kubernetes API 发起分配，不需要为独立的 Allocator 服务创建外部负载均衡，也不安装可选的 Ping 服务。这样配置**不影响动态游戏端口的用途**。若匹配系统走集群外的 gRPC 或 REST 接口，还要单独验证它的入口、路由和客户端身份。

```bash
helm template agones agones/agones --namespace agones-system \
  --version "$chart_version" -f games-values.yaml |
  grep -E '^kind:|^  (name|namespace|type):'
```

预览用于核对资源类型和命名空间，并不执行准入或验证连通性。完整渲染结果可能包含 Secret，不要贴到公共日志。确认目标环境无冲突后，以下才是写操作；若业务空间已存在，先确认归属，不重复创建。

```bash
kubectl create namespace games
helm install agones agones/agones --namespace agones-system --create-namespace \
  --version "$chart_version" -f games-values.yaml
```

安装后把用户提交的值与实际对象对照。下面只显示必要字段。`helm get values` 能说明提交了什么，不能证明控制器启动成功；实际的 Service 类型、游戏命名空间下的 ServiceAccount、控制器参数及后面分配到的端口才是下一层证据。

```bash
helm get values agones -n agones-system -o json | jq '{gameservers, ping:.agones.ping.install, allocator:.agones.allocator.service.serviceType}'
kubectl -n agones-system get svc
kubectl -n games get serviceaccounts
kubectl -n agones-system get deploy -o json | jq '
  .items[].spec.template.spec.containers[] |
  {name,portArgs:[.args[]? | select(test("min-port|max-port"))]}'
```

### 2.2 为什么不能把公开 YAML 原样当生产配置

[官方 YAML 示例](https://agones.dev/site/docs/installation/install-agones/yaml/)可在另一个隔离环境帮助理解资源组成。下面是其独立安装路径，不继承上面的命名空间、服务类型或端口设置，使用前要审查清单和对外暴露的服务。

```bash
kubectl create namespace agones-system
kubectl apply --server-side -f https://raw.githubusercontent.com/googleforgames/agones/release-1.63.0/install/yaml/install.yaml
```

公开清单包含预生成、公开已知的 Webhook TLS 凭据，不能作为生产环境的独有身份。Helm 默认可以为扩展服务生成证书；使用自己的签发系统时，要同时维护服务端证书、服务 DNS 名和调用方信任的 CA。只换服务端证书但不更新信任链，就可能出现组件仍在运行、创建请求却被拒绝的现象。以下验收回到 **Helm + games** 的主线。

## 3. 五层验收：每一层都留下一条下一步能用的证据

### 3.1 系统组件：有进程，API Server 找得到它吗

```bash
kubectl -n agones-system get deploy,pod,svc
kubectl get crd gameservers.agones.dev gameserversets.agones.dev fleets.agones.dev
kubectl get mutatingwebhookconfigurations,validatingwebhookconfigurations
kubectl get apiservice v1.allocation.agones.dev -o json |
  jq '{backend:.spec.service, conditions:.status.conditions}'
```

[确认组件启动](https://agones.dev/site/docs/installation/confirm/)时，对照实际安装配置核对副本、就绪条件和重启记录，不机械要求某个 Pod 总数。这里有三种不同的注册：

- **CRD** 让 API Server 认识 Fleet、GameServerSet、GameServer 等资源，检查 `Established=True`。控制器观察这些对象并创建或调整下一级对象。
- **准入 Webhook** 在符合规则的资源写入时参与设置默认值或校验。若错误是 `failed calling webhook`，先看具体被调用的 Webhook 名称、服务引用及错误内容。服务无后端、连接超时、证书名不匹配、业务字段被拒绝是不同的分支。
- **APIService** 把 `allocation.agones.dev/v1` 的请求交给扩展 API 后端。`GameServerAllocation` 是一次分配请求，不能靠寻找同名 CRD 来验收。查看 `Available=True` 及其原因，确认 API 发现正常；这一步尚未检查有没有空闲服。

Agones 的扩展组件负责准入和聚合分配接口。不要从 Deployment 名反推 Service 名。若聚合服务不可用，按上一步实际返回的 `backend` 定位：

```bash
svc_ref=$(kubectl get apiservice v1.allocation.agones.dev -o json)
ns=$(jq -r '.spec.service.namespace' <<<"$svc_ref")
svc=$(jq -r '.spec.service.name' <<<"$svc_ref")
kubectl -n "$ns" get svc "$svc"
kubectl -n "$ns" get endpointslices -l "kubernetes.io/service-name=$svc"
```

以上使用 Bash 与 jq。没有可用端点时检查选择器、Pod 就绪和目标端口；有端点却超时时检查控制面到后端的路径；报 `x509` 时按报错检查证书有效期、服务名和相应注册对象中的 `caBundle`。切勿通过跳过证书校验来证明安装成功。

### 3.2 资源创建：Fleet 保存成功，为什么没有游戏进程

使用[官方 Fleet 入门示例](https://agones.dev/site/docs/getting-started/create-fleet/)，先审阅固定版本的清单，确认名称、镜像和资源限制。下列第一条会创建或更新 `simple-game-server`，会占用节点资源，勿覆盖同名业务。

```bash
kubectl -n games apply -f https://raw.githubusercontent.com/googleforgames/agones/release-1.63.0/examples/simple-game-server/fleet.yaml
kubectl -n games get fleets,gameserversets,gameservers,pods
kubectl -n games describe fleet simple-game-server
kubectl -n games get events --sort-by=.metadata.creationTimestamp
```

Fleet 控制器管理版本和下级集合，GameServerSet 控制器按目标数量补充或缩减实例，GameServer 控制器管理单个游戏服及对应 Pod。按 `Fleet → GameServerSet → GameServer → Pod` 找**第一个缺失的对象**。提交时就被拒绝，查 API 返回、调用者权限和准入；已有 Fleet 却没有下一级，查控制器、父对象事件及其创建权限。已有 Pod 且 Pending，就转向节点资源、端口冲突和调度事件。仅凭 `fleet ... created`，不能断定镜像已经拉下来。

### 3.3 SDK 就绪：有两个 Pod，就能接两局吗

```bash
kubectl -n games get gameservers -l agones.dev/fleet=simple-game-server \
  -o custom-columns='NAME:.metadata.name,STATE:.status.state,ADDRESS:.status.address,PORT:.status.ports[*].port'
```

假设看到以下读数：

```text
NAME                           STATE      ADDRESS       PORT
simple-game-server-abc12-a1234 Ready      192.0.2.18    7421
simple-game-server-abc12-b5678 Scheduled  192.0.2.19    7610
```

按本例的默认就绪要求，此刻只有第一台可作为候选。第二台已经有地址和端口，也可能仍在加载地图。先比对游戏容器与 SDK 容器日志，确认进程完成初始化后是否调用 `Ready()`、是否持续发送 `Health()`，再看状态更新是否成功。若一直在重启，先查上一次的退出原因。直接调大副本数，很可能只得到更多卡在同一位置的进程。

### 3.4 真实分配：拿到响应不等于领到服务器

以下操作使用 Kubernetes 聚合 API，**会消耗一台可用游戏服**。确认它是独立测试池，且没有其他匹配系统竞争。只发一次，保留返回。请求内的标签 `demo-match` 用于事后找回候选，不是服务端的幂等保证。

```bash
kubectl -n games create -f - -o yaml <<'YAML'
apiVersion: allocation.agones.dev/v1
kind: GameServerAllocation
spec:
  selectors:
    - matchLabels:
        agones.dev/fleet: simple-game-server
  metadata:
    labels:
      demo-match: m42
YAML
```

假设返回包含：

```yaml
status:
  state: Allocated
  gameServerName: simple-game-server-abc12-a1234
  address: 192.0.2.18
  ports:
    - name: default
      port: 7421
```

| 结果 | 下一步 |
|---|---|
| `Allocated` | 保存对局与游戏服的对应关系，按端口名称和协议取端点。上例只有一个 UDP 端口 |
| `UnAllocated` | 没有分到。先核对命名空间、标签、Ready 数和并发领取情况；不要使用先前查列表得到的地址 |
| `Forbidden` 或无法发现资源 | 先查调用身份对分配资源的 create 权限、聚合 API 注册和可用性，增加 Fleet 数量无济于事 |
| 客户端超时、未拿到响应 | 结果未知，先查匹配系统的对局记录和带关联标签的 GameServer，不能直接再领一台 |

```bash
kubectl -n games get gameservers -l demo-match=m42 -o wide
```

查询暂时为空也不证明上次请求没有执行。要考虑请求仍在处理、状态传播延迟以及对象已经回收。匹配系统应按对局 ID 协调并发、保存结果并处理超时后的对账，避免同一局启动两个并行分配。

### 3.5 客户端连通：为什么已经 Allocated 还进不去

在**能代表玩家网络**的授权测试机，按[简单游戏服协议](https://agones.dev/site/docs/getting-started/create-gameserver/)验证双向数据。`192.0.2.18` 是文档示例地址，要替换为刚才真实响应的地址和端口；不要填 Pod IP 或容器内部的监听端口。

```bash
nc -u 192.0.2.18 7421
```

交互输入 `hello-m42` 并回车，预期收到 `ACK: hello-m42`。UDP 没有 TCP 那样的连接握手，命令没有报错不能证明对端收到了包。以下判断依赖同一时段、同一目标地址与端口的证据：

| 观察点 | 优先检查 |
|---|---|
| 节点入口没有看到对应报文 | 玩家是否能路由到返回地址，端口与协议、外层防火墙及 NAT 映射是否正确 |
| 节点有入包，游戏进程没有收到 | GameServer 对应的 Pod 是否仍在该节点，主机端口到容器端口映射、网络插件与实际 UDP 监听 |
| 游戏进程发出了回复，客户端没收到 | 回程路由、地址转换、客户端侧网络策略及超时 |
| 示例能回显，正式客户端依旧失败 | 另查协议版本、入场凭据和应用握手；回显测试不等于真正的游戏登录 |

仅本例的简单服务器支持输入 `EXIT` 触发 SDK 关服。它会结束该实例；先确认是自己的测试对局，再观察原对象退出和 Fleet 恢复期望数量。**关掉一个进程不等于释放整个测试环境**，Fleet 还会补副本。收尾应按资源归属确认测试工作负载、端口和对外服务都已按计划回收。要理解代码收到退出请求后怎样保存结果、退出并处理终止信号，见[游戏主循环与 SDK 健康检查](./05-游戏主循环SDK与健康检查.md)。

## 4. 升级失败，回退的是哪一段流量

[Agones 升级指引](https://agones.dev/site/docs/installation/upgrading/)优先推荐多集群逐步迁移。原因可以用两局游戏说明：`m42` 已经在旧集群运行了二十分钟，`m43` 还在排队。改变分配请求的去向，可以让 `m43` 在新集群开局，但不会自动把 `m42` 的内存、UDP 会话和玩家状态搬过去。

1. **留底与预检。** 核对新旧 Kubernetes、Agones、Chart 和 SDK 兼容性，比较 CRD 版本、准入和聚合 API 注册、证书与端口池。留存现有配置、业务清单和可恢复的数据，凭据按敏感数据单独管理。备份了 Fleet 清单不代表备份了对局进度。
2. **先接测试局。** 新集群完成上面五层验收，再让少量新局进入。分别看分配成功率、分配耗时、玩家首次连接成功率和 Ready 余量。新集群可分配但玩家不通，仍要停止扩大切流。
3. **决定前进还是回退。** 先确认旧池还有空闲容量。如果新环境异常，将后续新分配转回旧池；已在新池开局的玩家仍需维持原入口和进程。正常迁移则停止向旧池分配新局，等存量对局结束并与业务记录对账，再回收旧资源。

只有一个集群时，先评估能否暂停新分配、排空存量、预留维护窗口和恢复路径。`helm rollback` 不能保证 CRD、数据格式、证书和活动会话一起回到旧状态。卸载还可能触发清理钩子，删除 CRD 会危及其全部实例，不能把卸载重装当成普通重试。

## 5. 自检与答案

**问题：** 新集群的系统 Pod 全绿，旧池还有两局。新环境的测试请求返回了 `Allocated`，但只有从节点内发出的 UDP 报文能收到回显。能切走所有新流量并关旧池吗？

**答案：** 不能。分配已经消耗了一个实例，无须反复领服。拿同一端点从玩家侧验证入口和回程，排除仅内网可达、映射或放行协议错误。即便新环境修复，旧池仍要等两局结束，或由业务提供经过验证的会话迁移机制。
