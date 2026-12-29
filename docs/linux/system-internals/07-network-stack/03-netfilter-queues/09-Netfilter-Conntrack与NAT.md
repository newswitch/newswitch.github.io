---
title: "Netfilter、Conntrack 与 NAT：包在主机内何时被过滤和改写"
sidebar_label: "09. Netfilter、Conntrack 与 NAT"
sidebar_position: 9
description: "解释 Netfilter Hook、iptables/nftables、连接跟踪状态、NAT 映射、表满丢包和 Kubernetes Service 关联。"
tags: [Linux, Netfilter, Conntrack, NAT, iptables]
---

# Netfilter、Conntrack 与 NAT：包在主机内何时被过滤和改写

Netfilter 在 IPv4/IPv6 包路径设置 Hook，iptables/nftables 等规则系统在这些位置过滤、标记、跟踪或改写包。规则顺序必须结合包是本地输入、本地产生还是转发来解释。

## 1. 五个经典 Hook

```text
入站设备
  → PREROUTING
  → 路由判断
     ├→ 本机：INPUT → 本地 Socket
     └→ 转发：FORWARD → POSTROUTING → 出站设备

本地产生：OUTPUT → 路由/处理 → POSTROUTING → 出站设备
```

Bridge、路由、隧道、Network Namespace 和 eBPF 可使路径更复杂，不能机械认为每个包一定经过所有 Hook。

## 2. Conntrack 记录什么

连接跟踪为双向流维护 tuple、状态、超时和 NAT 关联：

- TCP 根据握手/关闭等状态推进。
- UDP 没有握手，按观察到的双向流和超时维护伪连接状态。
- RELATED 可表示与已有连接相关的新流或 ICMP 错误。

`ESTABLISHED` conntrack 状态与 TCP Socket 的 `ESTABLISHED` 不是完全相同层次。

## 3. NAT

DNAT 改目的地址/端口，SNAT/MASQUERADE 改源地址/端口。通常在流的首包建立映射，后续包按 conntrack 状态快速应用双向转换。

NAT 改写后需要增量更新或重新计算校验和，并受端口资源、哈希表和状态超时影响。

## 4. 表满为什么静默超时

```bash
sysctl net.netfilter.nf_conntrack_count net.netfilter.nf_conntrack_max
journalctl -k | grep -i conntrack
conntrack -S 2>/dev/null
```

表满或插入失败时，新流包可能被丢弃，表现为偶发连接超时、重试成功，已有连接可能仍工作。只调大 max 会增加内存并延迟再次耗尽，还要找短连接、扫描、超时和流量模型根因。

### 4.1 节点加了 CPU，跟踪表就会自动变大吗

先确认流量走的是 Netfilter。按 [kube-proxy 配置定义](https://kubernetes.io/docs/reference/config-api/kube-proxy-config.v1alpha1/)，启用相应管理时，目标上限按 `max(核数 × conntrack.maxPerCore, conntrack.min)` 计算。假设配置是每核 32768、下限 131072，那么 2 核和 4 核的计算值都为 131072，8 核才是 262144。若 `maxPerCore: 0`，则保持现值并忽略 `min`，不是容量变成零。算出的是配置意图，仍要在目标节点核实生效值、组件启动时间和其他参数管理者。

```text
同一节点、同一启动周期，conntrack -S 各 CPU 计数汇总示例
时间       count / max      insert_failed   drop   early_drop
14:00:00   130000 / 131072       30          100       320
14:00:30   130900 / 131072       32          580       960
```

占用只增加 900，期间 `early_drop` 增加 640，说明有旧条目被提前淘汰；`drop` 增加 480。淘汰旧条目可能给新流腾出位置，不能把两列相加当作失败请求数。再对齐内核表满日志、新建连接失败和同池健康节点。只看到 `insert_failed` 增加两次不能证明容量耗尽，瞬时读到表未满也不能排除峰值。

[内核的 count 与 max](https://docs.kernel.org/networking/nf_conntrack-sysctl.html) 描述当前表，不包含另一个设备上的 NAT 状态。若插件维护独立的 BPF 表，应另看[数据面映射与回收](../../../../cloud-native/public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md)。

### 4.2 同一个网关，为什么老连接通、新连接慢

把一条经过 NAT 的 TCP 连接想象成一张登记卡。内核要能按原方向和应答方向查到它，普通情况下是**一个连接跟踪对象，两个方向的哈希索引**。NAT 所需信息可以附着在这个对象上，并非还要为同一连接额外记一份完整对象。

已有流能匹配现存记录；另一个新源端口发来的 SYN 可能需要新记录。以 Linux 主线的 [nf_conntrack_core.c](https://github.com/torvalds/linux/blob/master/net/netfilter/nf_conntrack_core.c) 为例，分配阶段发现超过上限时会尝试提前淘汰符合条件的条目。没有腾出位置，才可能记录 `table full, dropping packet` 并使新流失败。日志有速率限制，不能用日志行数计算丢包数。确认插入阶段还有重复元组、并发竞争等其他失败路径。

```text
旧连接的请求成功 ── 表明这条现存路径还能工作
新连接的 SYN 重传 ─ 表明握手没按时完成
同一转发节点表满告警、drop 增长，入口见 SYN 而出口缺失
                  └─ 才有理由把该节点的跟踪表压力列为主要嫌疑
```

先排除还没到该节点、包被其他规则拦截、抓错命名空间以及抓包工具自身漏包。若出口同样发出了 SYN 而对端没有回包，应接着查下游和回程。HTTP 502 只是代理层观察，不对应唯一内核错误。

### 4.3 用到达速率估算容量

稳态下可以用 `平均存量 ≈ 每秒新建的不同跟踪流 × 平均在表时间`。这里不是业务请求数，也不是配置文件中某一个状态的最大超时。假设普通 TCP 流每秒新建 1800 条、平均留表 50 秒，另有 UDP 流每秒 900 条、平均留表 20 秒，加 12000 条长期连接：

```text
1800 × 50 + 900 × 20 + 12000 = 120000
若上限 131072，平均只剩 11072 条余量。
若一次突发 5 秒内每秒额外创建 3000 条，且额外流尚未过期，需求再增 15000。
```

如果主要增长的是关得很快的短连接，先查上游连接池、空闲回收和重试风暴。一刀切缩短 ESTABLISHED 超时，可能先破坏有长时间空闲的正常会话。`ss` 显示的是本机套接字，转发流可能根本没有本地 socket；TCP 的 TIME_WAIT 也不是 conntrack 同名状态的计时器。

容量与查表成本是两件事。按[内核参数说明](https://docs.kernel.org/networking/nf_conntrack-sysctl.html)，稳定且已确认的普通连接按双向索引粗估，12 万条、65536 个桶，平均每桶约 `2 × 120000 / 65536 ≈ 3.66` 个索引。这不是实际最长链，也不能据此直接算出内存用量。增大上限只是允许将来容纳更多连接，不会瞬间改变现有流量。评估时还应看哈希桶、slab 增长、查找开销及内核版本。

从[逐 CPU 统计](../../../../networking/commands/04-firewall-conntrack/19-conntrack命令详解.md)回到[Service 偶发超时的完整案例](../../../../sre/incidents/09-凌晨一点的那通告警-Pod直连正常但ClusterIP偶发超时.md)。

## 5. 规则性能和可观测性

iptables 规则、nftables 集合、conntrack 和 eBPF Service 数据面具有不同匹配结构和可观测接口。规则数量大不自动等于性能差，需测新建连接路径、每包成本和 CPU Cache 行为。

```bash
nft list ruleset
iptables-save
conntrack -L 2>/dev/null | head
```

规则与状态可能包含敏感地址/端口，采集时遵守安全边界。

## 6. Kubernetes Service

iptables/ipvs/eBPF 模式会把 ClusterIP/NodePort 流量映射到后端 Pod，并可能使用 conntrack/NAT。Pod IP 直连正常、ClusterIP 超时，说明应重点检查 Service 数据面、conntrack、后端选择、SNAT 和返回路径，但不能预先断定唯一根因。

## 7. 练习与答案

**问题：把 INPUT 链放行是否能解决所有转发流量？**

答案：不能。本机终止流量走 INPUT，路由转发主要经过 FORWARD，本地产生走 OUTPUT；还要考虑其他 Hook、table 和 Namespace。

**问题：conntrack count 接近 max，为什么调大上限不是完整修复？**

答案：根因可能是连接速率、异常扫描、过长超时或应用短连接；增大上限提高内存消耗，只改变耗尽时间。

下一篇：[网络队列与 Backlog](./10-网络队列与Backlog.md)
