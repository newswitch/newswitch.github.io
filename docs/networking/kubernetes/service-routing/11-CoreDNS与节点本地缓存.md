---
title: "从 Pod 到 CoreDNS：节点本地缓存、条件转发与解析故障"
sidebar_label: "11. CoreDNS 与节点本地缓存"
sidebar_position: 11
description: "沿应用解析器、NodeLocal DNSCache、CoreDNS 和上游 DNS 定位旧答案、超时、SERVFAIL 与扩容误判。"
tags: [Kubernetes, CoreDNS, NodeLocal DNSCache, DNS]
---

# 从 Pod 到 CoreDNS：节点本地缓存、条件转发与解析故障

同一版 API 有两个副本，只有节点 B 上的副本说找不到数据库。运维在节点 A 查询成功，CoreDNS 的几个副本也都 Ready。这能证明 DNS 正常吗？

关键是确认两次查询是否走了同一条路径。这里沿用[跨命名空间的数据库](./09-Pod域名解析与CoreDNS排障.md)，先把查询固定为 `db.data.svc.cluster.local.` 的 A 记录，再逐层比较。示例以 Linux Pod、常见 CoreDNS 部署为准，地址和输出均为教学构造。

## 1. 一次域名查询里，哪些地方保存了状态

```mermaid
flowchart TD
    A["应用：已有连接或进程缓存"] -->|"需要解析"| R["解析器：选择名称、类型和 DNS 地址"]
    R -->|"使用节点缓存"| L["NodeLocal DNSCache"]
    R -->|"直接访问集群 DNS"| D["集群 DNS 服务与 CoreDNS 副本"]
    L -->|"集群域未命中"| D
    L -.->|"某些配置直接转发外部域"| U["上游递归或企业 DNS"]
    D -->|"集群域"| K["kubernetes 插件的本地对象视图"]
    API["API Server：Service 与 EndpointSlice 等"] -.->|"List 与 Watch"| K
    D -->|"其他域按转发配置"| U
```

- **应用进程**可能在缓存答案，也可能根本没有再查 DNS，而是在复用一条数据库连接。
- **节点缓存**通常以 DaemonSet 部署，同一节点的多个 Pod 可以共用它。命中后直接回答，中心 CoreDNS 不会看到这次请求。
- **CoreDNS 副本**既可能缓存 DNS 答案，又会通过 [kubernetes 插件](https://coredns.io/plugins/kubernetes/)维护对象视图。前者按 DNS 缓存规则过期，后者通过 Kubernetes API 事件更新。一次查名通常不对应一次实时的 API 查询。
- **上游 DNS**负责它能解析的区域。集群内名称不存在，并不意味着应该把它发给公共递归服务。

这四处的更新节奏不同。某个 CoreDNS 刚启动，若在启动等待期内没有完成 API 同步，之后可以开始服务，但尚未同步的集群记录可能返回 SERVFAIL。此时应查 API 连通、读取与监听权限及同步日志，而不是先去改数据库 Service。

## 2. 为什么 Pod 里仍写着 DNS Service IP

[上游 NodeLocal DNSCache 的参考部署](https://kubernetes.io/docs/tasks/administer-cluster/nodelocaldns/)给出了两条不同路径。组件安装成功、节点上有进程、客户端确实使用它，是三个不同判断。

| 参考数据面 | 本地代理如何接收查询 | 常见误判 |
|---|---|---|
| kube-proxy 的 iptables 模式 | 示例让本地代理同时监听本地地址和原集群 DNS Service IP | resolv.conf 仍是 Service IP 就断言没有经过缓存 |
| kube-proxy 的 IPVS 模式 | Service IP 已由 IPVS 接口使用，本地代理只监听本地地址；需匹配 kubelet 的集群 DNS 配置 | 只部署 DaemonSet，旧 Pod 仍沿原地址查询 |

表格解释已有环境，不是建议切换代理模式。nftables、替代数据面、云上准入注入可能有其他实现。尤其是 `dig @DNS服务IP`，在第一种部署里未必能绕开本地缓存。

为什么值得多一层？本地命中可省去跨节点查询。参考部署还可避开部分 UDP Service DNAT 和连接跟踪开销，并让缓存未命中后的上行查询使用 TCP。代价是每台机器多一个需要维护的进程和独立缓存。只在一台机器发生的超时，要先比较该节点代理的监听、重启、资源限制和上游可达性。

## 3. 如何读 Corefile，为什么只有公司域名失败

下面是为了读懂分流规则而缩短的 Corefile，不是完整部署配置。两个上游地址都只是文档示例。

```text
corp.example:53 {
    errors
    cache 20
    forward . 192.0.2.53
}

.:53 {
    errors
    kubernetes cluster.local {
        ttl 10
    }
    cache 30
    forward . 192.0.2.54
}
```

[CoreDNS 处理查询时](https://coredns.io/manual/toc/)先选匹配查询名的最具体服务区块。区块内部的插件执行顺序由构建时的插件链决定，不能简单按文本从上到下解释成脚本。

1. `build.corp.example.` 匹配企业区域，向 `192.0.2.53` 转发。它返回 NXDOMAIN 并不意味着应再拿同一个私有名字去问另一个上游。
2. `db.data.svc.cluster.local.` 进入根区块，由 kubernetes 插件处理。例子没有为集群域设置 `fallthrough`，不存在的集群服务由该插件直接给出否定答案。
3. 其他名字，例如 `docs.example.`，在未命中缓存时走根区块的默认上游。若开启了节点缓存，还要看节点代理是否把企业域直接发给了另一套 DNS。

[自定义域名服务器](https://kubernetes.io/docs/tasks/administer-cluster/dns-custom-nameservers/)时，若转发目标使用 `/etc/resolv.conf`，读到的是 **CoreDNS 容器**内的文件。检查这条路径会不会把查询又发回同一解析器。[loop 插件](https://coredns.io/plugins/loop/)可以发现一部分简单的启动期环路，没有报错不能证明所有条件转发都没有循环。

**自检：** 默认域正常，只有企业域返回 SERVFAIL，但转发器显示上游健康，矛盾吗？

**答案：** 不矛盾。[forward 插件](https://coredns.io/plugins/forward/)的健康检查重在确认能收到 DNS 响应。上游返回错误码也可能被判定为网络可达。要用相同的企业域名、记录类型和请求来源对照实际应答，确认它有无该分域的解析能力。

## 4. 数据库已经创建，为什么另一个节点还说不存在

先分清[响应缓存](https://coredns.io/plugins/cache/)和对象同步。第 3 节中的 `ttl 10` 是插件生成记录时使用的 TTL；`cache 30` 限制这一层缓存时间的上界，不会简单把所有答案改成 30 秒。还要看正缓存、否定缓存各自的最低保留时间，以及是否启用了过期回答等选项。

下面假设 B 的本地缓存拿到了一个可保留 15 秒的否定答案，中心副本上的旧否定缓存已在第二次查询前失效。数字仅用于推演：

```text
时刻       查询位置            结果
10:00:00   节点 B 的本地代理   NXDOMAIN，此时 db 尚未创建
10:00:03   API                db Service 创建完成
10:00:08   一个中心副本        NOERROR，A = 10.96.8.20
10:00:09   节点 B 的本地代理   NXDOMAIN
10:00:16   节点 B 的本地代理   NOERROR，A = 10.96.8.20
```

这组结果与本地负缓存相符，但不是唯一解释。中心可能有多个副本，若其中一个尚未同步，本地代理的上游与手工指定的副本也可能不同。要比较所有相关副本、重复查询的时间和剩余 TTL。不要把中心缓存、节点缓存和应用缓存的 TTL 简单相加；后级可能收到的是上一级的剩余寿命，并且各层的最小值和刷新规则不同。

| 同一个问题的返回 | 已知事实 | 应继续确认 |
|---|---|---|
| NXDOMAIN | 这一层认为查询名不存在 | 查询的完整名字、搜索域、负缓存、服务是否发布，是否配置 `ignore empty_service` |
| NOERROR，答案里没有所需类型 | 请求得到正常响应，但没有拿到目标记录 | 检查 CNAME 链、A 与 AAAA 的区别；不能仅凭空输出认定不存在 |
| SERVFAIL | 某个 DNS 服务返回处理失败 | 看集群对象同步、上游响应和缓存的失败结果 |
| 超时 | 在等待时间内没有可用响应 | 先查第一跳、策略、协议、上游超时和资源饱和，不能直接归为无记录 |

更完整的时间推演见 [TTL 与负缓存](../../services/dns/02-DNS-TTL负缓存与服务切换.md)。只看 `dig +short` 会丢掉状态码和部分区分这些情况所需的信息。

## 5. 如何设计一次可解释的对照

管理端先查调用方位置、集群 DNS、后端和配置。下面的名字与标签是常见示例，实际以安装清单为准。若集群没有某标签，先找真实组件名。

```bash
kubectl -n apps get pod api-b -o wide
kubectl -n kube-system get svc kube-dns -o wide
kubectl -n kube-system get endpointslice -l kubernetes.io/service-name=kube-dns -o wide
kubectl -n kube-system get pods -l k8s-app=kube-dns -o wide
kubectl -n kube-system get daemonsets
kubectl -n kube-system get configmap coredns -o jsonpath='{.data.Corefile}'
```

接下来假设在有权限、带 `dig` 的原调用方环境中，确认本地缓存地址为 `169.254.20.10`，某中心副本地址为 `10.244.2.53`。仅在允许直查该副本时比较；不要照抄地址。若临时换了诊断 Pod，调度位置、DNS 设置和策略标签都可能不同。

```bash
cat /etc/resolv.conf
dig db.data.svc.cluster.local. A +time=2 +tries=1
dig @169.254.20.10 db.data.svc.cluster.local. A +time=2 +tries=1
dig @10.244.2.53 db.data.svc.cluster.local. A +time=2 +tries=1
dig @10.244.2.53 db.data.svc.cluster.local. A +tcp +time=2 +tries=1
```

1. 第一次读取默认配置，查看输出的 SERVER、状态码和答案。`dig` 不是业务进程本身，不能替代对应用解析器和连接池的检查。
2. 比较同一时刻的节点代理与中心副本，必要时对每个就绪副本分别读取。直查 Pod IP 会改变目的地址和策略匹配，失败不能单独证明 DNS 插件故障。
3. 对同一个副本比较 UDP 与 TCP。普通 `dig` 遇到截断可能自动转 TCP；要单独观察截断标志，可在默认 UDP 查询中使用 `+ignore`。只有 TCP 失败时，重点核对 53/TCP 放行与监听；只在较大应答失败时，再看包大小、路径 MTU 与回退。
4. 将同一组查询移到正常节点。若只有一个节点的代理失败，查该节点的本地代理及上游路径；若所有代理都失败而中心副本正常，查共同的转发配置和网络策略。

如果业务容器没有诊断工具，应先利用已有应用日志、DNS 指标和平台提供的只读信息。命令用途可对照[上游 DNS 故障定位](https://kubernetes.io/docs/tasks/administer-cluster/dns-debugging-resolution/)。

### 5.1 已经允许访问 CoreDNS，为什么只有缓存命中的名称能用

集群域名解析至少要区分两条流。假设应用查询的两个内部名称都有有效后端，节点本地已有第一个名称的答案，第二个需要转发。

| 连接 | 实际发起者 | 检查什么 |
|---|---|---|
| 应用 → 本机 DNS 代理 | 业务 Pod | 名称服务器地址是否在该节点监听，数据面如何处理到本机的流量 |
| 本机 DNS 代理 → 中心 CoreDNS | 缓存代理，而非原来的业务 Pod | 代理使用哪条上游路径、哪个源地址、哪个协议，目的端入站能否识别它 |

[NodeLocal DNSCache](https://kubernetes.io/docs/tasks/administer-cluster/nodelocaldns/) 的上游查询可以使用 TCP，即使应用给缓存发的是 UDP。若本机代理已收到查询，命中时正常，未命中时却出现到上游的 TCP 53 超时，应先核对代理所在节点到中心的路径和中心入站。给业务 Pod 再加一条 UDP 53 出站，改变不了代理的那条连接。

反过来，若节点代理根本没收到查询，先核实应用有没有使用进程缓存以及节点代理是否真的接管了该地址。宿主网络代理不一定能被普通 Pod 选择器识别，参见[节点流量与策略边界](../security/04-NetworkPolicy.md)。即使 DNS 两跳都成功，数据库的数据连接也要[单独核对握手](../security/05-网络策略执行点与跨层丢包定位.md)。

## 6. 节点翻倍了，DNS 也要翻倍吗

[按集群规模扩缩 DNS](https://kubernetes.io/docs/tasks/administer-cluster/dns-horizontal-autoscaling/)是一种估算方式，不是按实时 DNS 查询数调节。以 cluster-proportional-autoscaler 的 linear 参数为例，假设纳入计算的是 40 台、合计 1024 核，`coresPerReplica=256`、`nodesPerReplica=16`，暂不考虑副本上下限等其他约束。

```text
按核数：ceil(1024 / 256) = 4
按节点：ceil(40 / 16)   = 3
两者取大，目标副本数为 4
```

若节点数量、核数不变，但突然上线一批频繁查询外部域名的任务，这个计算仍会给出 4。相反，若节点数增加而本地缓存高度命中，中心查询量也可能没按比例增长。

举例：节点缓存合计每秒处理 10 000 次查询，命中率 92%，约 800 次没有命中。**这不是中心 CoreDNS 一定收到的 QPS**：部分外部域从本地直接转发，也可能存在重试、预取和绕过缓存的客户端。核对[不同层的监控口径](../../services/dns/04-CoreDNS核心监控指标采集与告警.md)，再决定该增加中心副本、改善本地缓存，还是修正调用方过度查询。

**回到开头：** 只有 B 节点上的应用无法解析，先比较同一全名在应用、B 节点的代理、各中心副本上的结果。若 B 的代理本身能答出新地址，业务仍报旧地址，下一步应查应用缓存、实际查询的名字与连接池；此时扩容 CoreDNS 不能使那条旧连接自动换目的地。
