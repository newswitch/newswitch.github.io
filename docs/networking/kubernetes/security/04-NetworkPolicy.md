---
title: "NetworkPolicy"
sidebar_label: "04. NetworkPolicy"
sidebar_position: 4
description: "Kubernetes NetworkPolicy 是一种声明式的网络安全策略，用于控制 Pod 之间的网络通信。本文详细介绍了 NetworkPolicy 的工作原理、配置方法、使用场景和最佳实践。"
tags: [Kubernetes, 安全, PartII, 学习路线]
---

# NetworkPolicy

> NetworkPolicy 是 Kubernetes 网络安全的基石，通过声明式策略实现微服务间的最小权限通信，有效提升集群安全性和可控性。

## 1. 概述 {/* #概述 */}

NetworkPolicy 是 Kubernetes 提供的网络安全功能，用于控制 Pod 之间以及 Pod 与外部网络端点之间的通信。它通过标签选择器来选择目标 Pod，并定义允许的入站和出站流量规则。

NetworkPolicy 主要作用于网络层（L3）和传输层（L4），即控制基于 IP 地址和端口的访问。如果需要在应用层（L7）进行更细粒度的访问控制，建议使用 [Istio](https://istio.io) 等服务网格解决方案。

在深入配置和应用 NetworkPolicy 之前，需要了解其依赖的网络插件和基本工作原理。

## 2. 前提条件 {/* #前提条件 */}

API Server 接受策略对象，负责执行的是网络数据面。比如 [Calico](../cni/03-Calico.md)、[Cilium](../cni/04-Cilium.md) 可以提供策略能力；[Flannel](../cni/02-Flannel.md) 负责的基础互通本身不等于有策略执行器。组合部署要查是谁在计算并安装规则。不能把“对象创建成功”当成“这台节点已执行隔离”。

## 3. Pod 的网络隔离状态 {/* #pod-的网络隔离状态 */}

从一次普通的 Pod 到 Pod 新连接理解[标准 NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/)。先排除宿主网络、节点本地特殊流量和厂商额外策略。每个 Pod 有两个独立的问题：出站是否受限，入站是否受限。

1. 对源 Pod，找本命名空间中选中它且包含 `Egress` 的策略。若没有，标准策略不限制它的出站；若有，求这些策略允许的出站流量的**并集**。
2. 对目标 Pod，独立地用 `Ingress` 做同样的判断。
3. 连接要同时通过两端。已允许连接的应答流量隐式允许；如果数据库要另起一个连接回调应用，那是新连接，要交换源、目标重新判断。

```text
同方向：策略 A 放行 或 策略 B 放行
一条连接：源端出站允许 且 目标入站允许
实际可用：再满足 DNS、路由、其他防火墙、监听与应用认证
```

这里没有“最后一条覆盖前一条”的顺序。已有一条允许所有入站的策略时，追加更窄的入站策略不会撤销原来的许可。

## 4. NetworkPolicy 资源规范 {/* #networkpolicy-资源规范 */}

在实际应用中，合理配置 NetworkPolicy 资源是实现网络安全的关键。下面介绍其基本结构和核心字段。

### 4.1 基本结构 {/* #基本结构 */}

以下是 NetworkPolicy 的典型 YAML 配置示例：

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: example-network-policy
  namespace: default
spec:
  podSelector:
    matchLabels:
      app: web
  policyTypes:
  - Ingress
  - Egress
  ingress:
  - from:
    - podSelector:
        matchLabels:
          app: frontend
    ports:
    - protocol: TCP
      port: 8080
  egress:
  - to:
    - podSelector:
        matchLabels:
          app: database
    ports:
    - protocol: TCP
      port: 3306
```

### 4.2 核心字段说明 {/* #核心字段说明 */}

- **podSelector**：用于选择应用此策略的目标 Pod。空的 podSelector（`{}`）会选择当前命名空间中的所有 Pod。
- **policyTypes**：省略时总会包含 `Ingress`，存在非空出站规则时还会包含 `Egress`。所以只想隔离出站，尤其是 `egress: []`，应显式写 `policyTypes: [Egress]`。见[字段默认值](https://kubernetes.io/docs/reference/kubernetes-api/policy-resources/network-policy-v1/)。
- **ingress**：定义入站流量规则，包含 `from`（流量源）和 `ports`（允许的端口）配置。
- **egress**：定义出站流量规则，包含 `to`（流量目标）和 `ports`（允许的端口）配置。

例如，某命名空间原本没有策略。新策略的 `spec` 里只有 `podSelector: {}` 和 `egress: []`。如果插件执行这些策略，选中的 Pod 会被隔离**入站**，普通其他 Pod 发起的新连接会失败；它们自己向外发起的连接反而没有被这条策略限制。补上 `policyTypes: [Egress]` 后，隔离方向才符合原意。已有其他策略时还要合并判断，不能只看这一份文件。

### 4.3 流量源和目标选择器 {/* #流量源和目标选择器 */}

NetworkPolicy 支持三种方式来指定流量的源或目标：

1. **podSelector**：选择当前命名空间中的 Pod。
2. **namespaceSelector**：选择指定命名空间中的所有 Pod。
3. **ipBlock**：指定 IP 地址段。

下面三个列表项是三条可选来源，满足任何一条即可；不是同时要求前端、生产命名空间和指定网段。

```yaml
ingress:
- from:
  - podSelector:
      matchLabels:
        role: frontend
  - namespaceSelector:
      matchLabels:
        environment: production
  - ipBlock:
      cidr: 192.168.1.0/24
      except:
      - 192.168.1.10/32
```

### 4.4 空列表里有没有一条规则，结果正好相反

假设已明确写了 `policyTypes: [Ingress]`，目标是普通 Pod，且只有这一份策略。先数列表项，再判断每一项内的条件。

| `spec` 中的片段 | 允许哪些其他普通 Pod 主动连接 |
|---|---|
| `ingress: []` | 零条规则，没有任何一条可以匹配 |
| `ingress: [{}]` | 有一条规则，来源和端口均未限制 |
| `ingress: [{from: [], ports: []}]` | 仍有一条规则，两个空条件列表均不限制 |
| `ingress: [{from: [{podSelector: {}}]}]` | 来源限策略所在命名空间中的 Pod，不限定端口 |

端口也要看层次。下面是单条规则内的 `ports` 片段：

```yaml
ports:
  - protocol: TCP
    port: 8000
    endPort: 8003
```

这里匹配目的端口 8000 至 8003，含两端。`endPort` 要搭配数字起点且不能更小；不支持范围的插件可能只执行起点。若只有 8000 正常，除了检查监听，还要核对执行器支持情况。单个命名端口可以引用目标 Pod 的端口名，不能用作范围起点，也不要拿 Service 的端口名称代替。

## 5. 实际应用示例 {/* #实际应用示例 */}

通过具体示例，可以更好地理解 NetworkPolicy 的配置和应用场景。

### 5.1 示例 1：数据库访问控制 {/* #示例-1数据库访问控制 */}

以下入站规则为 production 内标签为 `app: backend` 的 Pod 打开 MySQL 的 TCP 3306。还应检查其他入站策略、源端出站与数据库自身授权。

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: database-policy
  namespace: production
spec:
  podSelector:
    matchLabels:
      app: mysql
  policyTypes:
  - Ingress
  ingress:
  - from:
    - podSelector:
        matchLabels:
          app: backend
    ports:
    - protocol: TCP
      port: 3306
```

### 5.2 示例 2：跨命名空间通信 {/* #示例-2跨命名空间通信 */}

以下策略通过命名空间内置的名称标签选择 `frontend` 和 `mobile` 中的所有 Pod，允许它们访问 api 命名空间中指定的 API 服务端 Pod 的 TCP 8080：

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: cross-namespace-policy
  namespace: api
spec:
  podSelector:
    matchLabels:
      app: api-server
  policyTypes:
  - Ingress
  ingress:
  - from:
    - namespaceSelector:
        matchLabels:
          kubernetes.io/metadata.name: frontend
    - namespaceSelector:
        matchLabels:
          kubernetes.io/metadata.name: mobile
    ports:
    - protocol: TCP
      port: 8080
```

### 5.3 两个命名空间都默认拒绝，如何只开一条数据库连接

沿用[跨命名空间解析](../service-routing/09-Pod域名解析与CoreDNS排障.md)的例子。`apps` 中的 `app=api` 调用 `data` 中的 `app=db`，Service 和目标 Pod 都用 TCP 5432。假定两边已有第 6.1 节的默认隔离，无其他放行。先只看数据库这条流，不把解析器混进来。

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: api-to-db
  namespace: apps
spec:
  podSelector:
    matchLabels: {app: api}
  policyTypes: [Egress]
  egress:
    - to:
        - namespaceSelector:
            matchLabels: {kubernetes.io/metadata.name: data}
          podSelector:
            matchLabels: {app: db}
      ports:
        - {protocol: TCP, port: 5432}
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: db-from-api
  namespace: data
spec:
  podSelector:
    matchLabels: {app: db}
  policyTypes: [Ingress]
  ingress:
    - from:
        - namespaceSelector:
            matchLabels: {kubernetes.io/metadata.name: apps}
          podSelector:
            matchLabels: {app: api}
      ports:
        - {protocol: TCP, port: 5432}
```

看第二份的 `from`。两个选择器属于**同一个**列表项，要求来源同时在 apps 且标签为 api。如果在 `podSelector` 前另起一个短横线，就变成“apps 中的任意 Pod，或者 data 本地的 api Pod”。后者是因为单独的 Pod 选择器相对于策略所在的命名空间求值。

| 发起者 | 正确写法下的数据库入站 | 拆成两项后的数据库入站 |
|---|---|---|
| apps 中的 api | 允许 | 允许 |
| apps 中的 worker | 不允许 | 允许 |
| data 中的 api | 不允许 | 允许 |

这张表只算目标入站。即使错误地放宽了入站，worker 的出站还可能被拦住，所以一次连接失败不能证明入站配置正确。通过 `kubectl -n data describe networkpolicy db-from-api` 查看解析出的来源分组，并对照[策略声明示例](https://kubernetes.io/docs/tasks/administer-cluster/declare-network-policy/)。

### 5.4 用 IP 能连，换回名称就失败

上一节两个策略都不允许 DNS 查询。若客户端使用普通的 CoreDNS Pod，执行器能按翻译后的端点匹配，且 DNS 服务端允许这些请求，可额外为 apps 中的 api 定义下面这份**出站规则**。实际标签要先从集群确认。

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: api-to-cluster-dns
  namespace: apps
spec:
  podSelector:
    matchLabels: {app: api}
  policyTypes: [Egress]
  egress:
    - to:
        - namespaceSelector:
            matchLabels: {kubernetes.io/metadata.name: kube-system}
          podSelector:
            matchLabels: {k8s-app: kube-dns}
      ports:
        - {protocol: UDP, port: 53}
        - {protocol: TCP, port: 53}
```

DNS 不是固定只用 UDP，大响应截断后可能需要 TCP。若走[节点本地缓存](../service-routing/11-CoreDNS与节点本地缓存.md)，第一跳可能是宿主网络中的地址，不能假定上面的 Pod 选择器会命中。也不要将整个 Service 网段加入白名单。Service 地址转换和策略检查的先后由具体实现决定，要查执行器看到的地址、端口和流量记录。

```bash
kubectl get namespace apps data kube-system --show-labels
kubectl -n apps get pods -l app=api -o wide --show-labels
kubectl -n data get pods -l app=db -o wide --show-labels
kubectl -n kube-system get pods -l k8s-app=kube-dns -o wide
kubectl -n apps describe networkpolicy
kubectl -n data describe networkpolicy
```

**自检：** 增加默认隔离后，连接池仍能查询，是否说明策略没有生效？

**答案：** 不能。标准 API 不规定每种实现如何处理策略变化前已建立的连接。核对所有放行规则，用相同源身份、相同目标和端口对比新连接与旧连接，再结合策略执行器记录。若新连接已收到数据库返回的认证错误，说明这次已经到达会讲数据库协议的服务，还要核实对端身份。

### 5.5 已经允许外部 API，为什么合作方仍然拒绝

下面的示例只表达一条目的规则：选中 apps 中的 api Pod，允许发往外部 IPv4 地址 TCP 443 的流量。假设是直连，配套 DNS 规则沿用上一节。首次用 Egress 策略选中工作负载会改变隔离状态，不能脱离其他依赖直接应用。

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: api-to-partner
  namespace: apps
spec:
  podSelector:
    matchLabels: {app: api}
  policyTypes: [Egress]
  egress:
    - to:
        - ipBlock:
            cidr: 198.51.100.20/32
      ports:
        - {protocol: TCP, port: 443}
```

读这份配置要能回答三个反例：

- 另一份选中同一 Pod 的策略允许所有出站，这条 `/32` 能收窄它吗？不能，标准 NetworkPolicy 的允许范围取并集。
- 域名改到另一个 A 记录或新增 AAAA，会自动跟随吗？不会。这里没有域名匹配，也不校验证书或 URL。若连接先到显式代理，第一段目标甚至不是外部 IP。
- 合作方要求只接受 `203.0.113.8`，应把它填进 `to` 吗？不应。那是对方看到的**源**，这里限制本端访问的**目的**。出口身份要沿[实际出站路径](../cni/06-Pod出站网络与固定出口排障.md)核对。

经过 Service 或其他地址转换时，策略看到转换前还是转换后的地址依实现而异。策略更新是否影响存量连接也不能跨插件假定；用相同来源的新连接核实，另查连接池。`hostNetwork` 的策略行为也不可一概而论。见 [NetworkPolicy 的地址转换与存量连接限制](https://kubernetes.io/docs/concepts/services-networking/network-policies/)。

### 5.6 允许一个外部站点，为什么切到 IPv6 就失败

假设合作方提供固定的 IPv4 与 IPv6 地址，本端直接访问。下面是第 5.5 节网络策略中 `spec.egress` 的一条目的示意，两个文档地址仅用于解释规则；不是新增一份可独立部署的策略。原有 DNS、其他依赖与其他策略仍要一起评估。

```yaml
egress:
  - to:
      - ipBlock:
          cidr: 198.51.100.20/32
      - ipBlock:
          cidr: "2001:db8:20::8/128"
    ports:
      - protocol: TCP
        port: 443
```

同一 `to` 列表下的两个目标是“或”，端口条件与目标条件是“且”。`/32` 指一个 IPv4 地址，`/128` 指一个 IPv6 地址。IPv4 的 `0.0.0.0/0` 也不包含 IPv6。排障时不要为了验证一个目的地址直接放开 `::/0`。

- 对外 API 若走显式代理，应用这一跳的目的地址可能是代理。若经 DNS64/NAT64，应用看到的可能是合成地址。要在实际策略执行点确认地址，不应默认查询结果就是那里看到的包。
- 对集群内部的订单 Pod，优先用命名空间和 Pod 选择器描述通信对象，而不是把每次调度后变化的 Pod IP 写死。源 Pod 的出站、目标 Pod 的入站都要允许，并核对 CNI 在两族上的策略支持。
- [标准 NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/)没有可移植的 ICMPv6 类型规则。小请求正常、大响应停顿时，核对插件与底层防火墙是否正确处理必要的 ICMPv6 控制消息，不要用一条 TCP 443 放行规则推断整个 IPv6 控制路径正常。

同一客户端若只有一族失败，用[VIP 与 Pod 地址的对照](../service-routing/12-IPv4与IPv6双栈请求路径与分层排障.md)先确认故障是否依赖 Service 转发，再去看对应节点上的策略与丢弃计数。

### 5.7 同机的两个 Pod，算不算本机节点流量

先区分发包的身份。下面都以普通数据库 Pod 为目标，假设它已经被 Ingress 方向策略选中。

| 来源 | 标准策略下如何判断 |
|---|---|
| 同一节点上的另一个普通业务 Pod | 仍然计算两端规则；本地交换不等于免检 |
| 数据库所在节点自身，例如默认由该节点 kubelet 发出的 TCP 探测 | 标准 NetworkPolicy 不能阻断目标 Pod 与其所在节点自身之间的流量；主机防火墙等仍可能限制 |
| 另一个节点上的普通业务 Pod | 同样计算两端，再核对跨节点链路 |
| 使用 `hostNetwork: true` 的代理 | 标准没有统一规定插件能否按 Pod 身份区分它；可能被当作节点 IP 流量，需查具体实现 |

不要把“策略无法区分 Pod 内的多个容器”与“它们对外不受控”混淆。普通业务容器、初始化容器、边车容器共享这个 Pod 的网络边界。初始化容器要连配置服务，也得纳入出站依赖。详见[上游的节点和宿主网络说明](https://kubernetes.io/docs/concepts/services-networking/network-policies/#networkpolicy-and-hostnetwork-pods)与[探针来源对照](../../../cloud-native/kubernetes/pods-workloads/09-存活与就绪探针.md)。

### 5.8 为什么新副本启动时第一次访问失败

分两条时间线看[策略生效时序](https://kubernetes.io/docs/concepts/services-networking/network-policies/)：

1. **新建策略，网络插件还没处理它。** 此时启动的 Pod 可能尚未受到新策略保护。提交两份 YAML 的先后顺序，不是两个节点完成编程的顺序。
2. **插件已经处理了策略，随后再建 Pod。** 对符合规范的实现，适用的隔离应在容器启动前就有效，但允许规则可能稍后才到齐。初始化容器第一次请求 DNS 或配置服务可能超时，过一会儿才恢复。

API 没有统一的“所有节点策略已生效”回执。将 Pod 创建时间、初始化日志、端点身份、执行器同步情况和首次**新建**连接结果排到同一条时间线上。短时间失败后自行恢复也可能是 DNS 缓存或服务尚未就绪，不能只凭一次重试就认定是策略同步。应用对可重试的初始化读取可设计有上限的退避；长期失败要保留错误阶段。

## 6. 常用默认策略 {/* #常用默认策略 */}

在实际生产环境中，建议为命名空间设置默认拒绝或允许策略。以下为常见的默认策略示例。

### 6.1 拒绝所有流量 {/* #拒绝所有流量 */}

以下示例让本命名空间所有 Pod 在两个方向都进入隔离，本策略不授予任何许可。其他标准策略仍然可以放行。下列三个示例是对照，不要一起套用；否则两个全放行规则会把隔离效果抵消。

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny-all
spec:
  podSelector: {}
  policyTypes:
  - Ingress
  - Egress
```

### 6.2 允许所有入站流量 {/* #允许所有入站流量 */}

该策略允许所有入站流量：

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-all-ingress
spec:
  podSelector: {}
  policyTypes:
  - Ingress
  ingress:
  - {}
```

### 6.3 允许所有出站流量 {/* #允许所有出站流量 */}

该策略允许所有出站流量：

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-all-egress
spec:
  podSelector: {}
  policyTypes:
  - Egress
  egress:
  - {}
```

## 7. 最佳实践 {/* #最佳实践 */}

为了充分发挥 NetworkPolicy 的安全能力，建议遵循以下最佳实践：

| 类别           | 建议与说明                                                                 | 具体举例或工具           |
|----------------|--------------------------------------------------------------------------|-------------------------|
| 零信任模型     | 为每个命名空间创建默认拒绝策略，按需添加允许规则                           | default-deny-all 策略   |
| 精确标签选择   | 使用具体标签选择器，避免过宽规则，必要时用 matchExpressions                | app/backend、role/db    |
| 分层安全策略   | 结合 RBAC、Pod Security Standards 等机制，实现多层防护                    | RBAC、PSS、NetworkPolicy|
| 策略定期审查   | 定期检查和更新策略，适应业务变化                                          | —                       |
| 测试验证       | 应用前在测试环境验证效果，使用 kubectl describe networkpolicy 和测试 Pod   | kubectl、netshoot       |
| 监控与日志     | 配合 Prometheus、Grafana 等工具监控策略效果和违规流量                     | Prometheus、Grafana     |
| 策略管理工具   | 使用策略即代码工具（如 Kyverno）或可视化编辑器管理复杂策略                 | Kyverno、editor.networkpolicy.io |
| 性能考虑       | 高流量环境下进行性能测试，关注 CNI 插件性能                               | —                       |

## 8. 限制和注意事项 {/* #限制和注意事项 */}

在实际使用 NetworkPolicy 时，还需关注以下限制和注意事项：

- NetworkPolicy 不能阻止同一 Pod 内容器之间的通信。
- 不支持基于用户身份的访问控制，需要结合其他认证机制。
- 应用层（L7）访问控制需结合服务网格（如 Istio）等方案。
- 策略规则是累加的，多个 NetworkPolicy 的规则会合并生效，规则顺序不影响最终结果。
- 某些 CNI 插件可能对 NetworkPolicy 功能支持不完整，建议查阅插件文档。
- 不要假定系统命名空间或控制面天然豁免。普通 Pod、hostNetwork 工作负载、本机节点流量及云安全组的处理边界不同，先核对实际实现。
- 在部分云厂商托管 Kubernetes 服务中，NetworkPolicy 可能有额外限制。

## 9. 总结 {/* #总结 */}

先算源端出站，再算目标入站，最后验证数据面。若两边都允许而连接仍然超时，继续读[网络策略执行点与跨层丢包定位](./05-网络策略执行点与跨层丢包定位.md)：用同一条 TCP 连接分开检查请求、回包和子网边界。建议结合实际业务需求，充分利用 NetworkPolicy 的能力，构建安全、可控的 Kubernetes 网络环境。

## 10. 参考资料 {/* #参考文献 */}

- [Network Policies - Kubernetes 官方文档](https://kubernetes.io/docs/concepts/services-networking/network-policies/)
- [Declare Network Policy - Kubernetes 官方教程](https://kubernetes.io/docs/tasks/administer-cluster/declare-network-policy/)
- [Network Policy Editor - editor.networkpolicy.io](https://editor.networkpolicy.io/)
- [Calico 的数据面与策略](../cni/03-Calico.md)
- [Cilium Network Policies - docs.cilium.io](https://docs.cilium.io/en/stable/security/policy/)
