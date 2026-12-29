---
title: "另一个命名空间的数据库，为什么只写 db 就连不上"
sidebar_label: "09. Pod 域名解析与 CoreDNS 排障"
sidebar_position: 9
description: "从 Pod 的 resolv.conf 到 CoreDNS 和 Service 记录，区分 DNS 名称、服务地址、后端连通性与授权。"
tags: [DNS, Kubernetes, CoreDNS, Service]
---

# 另一个命名空间的数据库，为什么只写 db 就连不上

`apps` 命名空间的 API 要连接 `data` 命名空间中名为 `db` 的 Service。数据库在本命名空间访问正常，应用里写 `db:5432` 却失败。Namespace 是名称作用域，**不同命名空间本身并不禁止通信**，但解析、网络策略和数据库授权分别决定能走到哪一步。

## 1. 第一次查询发给谁

在发起请求的容器查看 `/etc/resolv.conf`，不要用笔记本或节点上的配置代替。以下为构造输出：

```text
nameserver 192.0.2.53
search apps.svc.cluster.local svc.cluster.local cluster.local
options ndots:5
```

假设集群域为 `cluster.local`，客户端采用常见的搜索域规则。输入 `db` 时会优先尝试 `db.apps.svc.cluster.local`。若恰好存在同名服务，甚至可能连到了错误的数据库。输入 `db.data` 时可能先尝试 `db.data.apps.svc.cluster.local`，再通过第二个搜索后缀命中 `db.data.svc.cluster.local`。

`ndots:5` 是影响优先尝试绝对名称还是搜索后缀的点数阈值，并非固定查询五次。尾部带点的 `db.data.svc.cluster.local.` 明确表示绝对名称，适合 DNS 对照测试。实际顺序还受解析器、缓存、A/AAAA 查询和错误响应影响。不能未经验证就把带尾点的名字替换进生产连接串，应用解析或 TLS 名称校验可能不同。

### 1.1 同一个镜像，为什么换成主机网络就找不到 db

比较**最终的 Pod**，不要只比较 Deployment 模板。准入组件可能修改了 DNS 设置，容器运行时还要根据 Pod 和节点配置生成解析文件。

```bash
kubectl -n apps get pod api-b -o jsonpath='{.spec.hostNetwork}{" "}{.spec.dnsPolicy}{" "}{.spec.dnsConfig}{"\n"}'
kubectl -n apps exec api-b -- cat /etc/resolv.conf
```

| Linux Pod 的设置 | 解析起点 | 要当心的地方 |
|---|---|---|
| 普通 Pod，未指定策略 | 默认 `ClusterFirst` | 集群域由集群 DNS 处理，外部域按配置转发 |
| `Default` | 继承 kubelet 使用的节点解析配置 | 名字叫 Default，却不是默认选择的策略 |
| `hostNetwork: true` 且仍用 `ClusterFirst` | 回落到 Default 语义 | 宿主机 DNS 未必认识 `svc`；要用集群 DNS，应核对 `ClusterFirstWithHostNet` |
| `None` | 由 `dnsConfig` 显式给出，必须有 nameservers | 别只填服务器，忽略集群域的搜索后缀和选项 |

`dnsConfig` 还可与其他策略合并，不能看到模板里写了一项就认定它替换了所有解析设置。若只有新副本出现差异，继续看[节点本地代理与实际查询路径](./11-CoreDNS与节点本地缓存.md)。

### 1.2 getent 能解析，dig 却说没有，谁错了

假设 `getent hosts db.data.svc.cluster.local.` 和 DNS 查询结果不同。先核对是否真在比较相同名字和地址族，再查容器的 `/etc/hosts`、名称解析顺序和应用使用的解析器。系统解析可以命中 hosts 条目，`dig` 直接问 DNS；二者不同不一定是 CoreDNS 异常。

[Kubernetes 的 hostAliases](https://kubernetes.io/docs/tasks/network/customize-hosts-file-for-pods/)会让 kubelet 在生成 hosts 文件时加入显式映射。若 `db.data.svc.cluster.local` 被固定到旧 IP，Service 重建不会改这份映射。可以从 `kubectl -n apps get pod api-b -o jsonpath='{.spec.hostAliases}'` 查来源，而不是临时手改容器内的文件。

## 2. 名字存在是否就有后端

```text
应用解析器 → Pod 配置的 DNS 地址 → 可选的节点缓存 → CoreDNS
                                                    ├ 集群域：依据 API 对象应答
                                                    └ 外部域：按配置转发到上游
```

普通 ClusterIP Service 通常返回虚拟 IP，后端为零时名字也可能解析成功。无头 Service 不分配这个 VIP，常见的选择器模式下直接返回合格端点地址，需同时看就绪条件及 `publishNotReadyAddresses`。应用长时间缓存旧地址时，DNS 已更新也不保证已有连接会重建。

### 2.1 双栈 Service：解析有两个地址，为什么首个请求慢

普通 ClusterIP Service 的 A 和 AAAA 记录分别指向对应地址族的服务 IP；无头 Service 则需要看后端地址。先核对实际对象，不能从客户端的一次 DNS 返回推断配置。

```bash
kubectl get svc db -n data -o jsonpath='{.spec.ipFamilyPolicy}{" "}{.spec.ipFamilies}{" "}{.spec.clusterIPs}{"\n"}'
kubectl get endpointslice -n data -l kubernetes.io/service-name=db -o custom-columns='FAMILY:.addressType,ADDRESSES:.endpoints[*].addresses'
```

```text
PreferDualStack ["IPv4","IPv6"] ["10.96.8.20","fd00:10:96::20"]
FAMILY   ADDRESSES
IPv4     10.244.3.7
IPv6     fd00:10:244::7
```

示意中 `clusterIP` 对应首个地址，但这不是客户端的拨号指令。[双栈策略](https://kubernetes.io/docs/concepts/services-networking/dual-stack/)中，PreferDualStack 在单栈环境可退回单栈，RequireDualStack 则要求两种地址族。即使确实分到了两个地址，不同客户端也可能串行尝试、并行竞速或只用一个地址族。

在同一客户端容器中，按实际集群域名和已获准访问的数据库端口检查。下面的 nc 只建立 TCP 连接，不能证明数据库认证或 SQL 查询正常，且选项取决于镜像版本。

```bash
dig +short A db.data.svc.cluster.local
dig +short AAAA db.data.svc.cluster.local
nc -4 -vz -w 2 db.data.svc.cluster.local 5432
nc -6 -vz -w 2 db.data.svc.cluster.local 5432
```

若两种记录都有、只有 IPv6 超时，继续对比同族的 Service 与就绪端点、路由、策略和监听地址。如果应用日志也显示先尝试 IPv6 再回退 IPv4，才能把首包延迟与回退关联。仅有 AAAA 不能证明应用先用了它，更不能据此删除记录。

### 2.2 为什么 AAAA 没有答案，域名却并不存在故障

下面都查询同一个绝对名称。用 `+short` 看不到状态码，空白输出会把不同情况混在一起。改为保留响应头与答案区。

```bash
dig +noall +comments +answer orders.shop.svc.cluster.local. A
dig +noall +comments +answer orders.shop.svc.cluster.local. AAAA
```

| A 的结果 | AAAA 的结果 | 先查什么 |
|---|---|---|
| 返回 IPv4 | `NOERROR`，无 AAAA，且不是别名链 | 名称存在但缺少这种记录，常称 NODATA。先看 Service 是否只有 IPv4 |
| 返回 IPv4 | `NXDOMAIN` | 名称不存在与 A 成功相矛盾。先核对查询的名字、时间、缓存层、DNS 视图与响应服务器 |
| 返回 IPv4 | 超时 | 不能推断没有 IPv6 地址。对比同一 DNS 服务器、UDP/TCP、重试和上游处理 |
| 两者都有地址 | 应用仍只用了 IPv4 | 看运行时的地址筛选、连接竞争、缓存与池复用，不只查 DNS |

按 [Kubernetes DNS 记录规则](https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/)，普通 Service 返回相应 VIP；无头服务要回到可发布端点，结合就绪条件和 `publishNotReadyAddresses` 判断。不要把无头服务缺少 AAAA 与普通 Service 的 IPv6 地址池耗尽画等号。

### 2.3 DNS 服务器只有 IPv4，能否查 IPv6 地址

可以。命令 `dig -4` 限制与 DNS 服务器通信时使用 IPv4；问题类型 `AAAA` 才决定询问 IPv6 地址。下面的 IP 必须换成这个客户端实际使用且获准查询的 DNS 地址。若使用 NodeLocal DNSCache，优先看容器的 `/etc/resolv.conf`。

```bash
dig -4 @10.96.0.10 orders.shop.svc.cluster.local. AAAA +noall +comments +answer
```

```text
;; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 731
;; flags: qr aa rd; QUERY: 1, ANSWER: 1, AUTHORITY: 0, ADDITIONAL: 0
orders.shop.svc.cluster.local.  5  IN  AAAA  fd00:10:96::20
```

以上为节选示意。此时可以确认通过 IPv4 得到了 IPv6 目标地址，不能证明客户端有可用的 IPv6 源地址或去程路由。下一步用[双栈四格对照](./12-IPv4与IPv6双栈请求路径与分层排障.md)分开验证。

## 3. 每个对照只改变一个条件

```bash
# 在同一应用容器中，假设镜像提供 getent
cat /etc/resolv.conf
getent hosts db
getent hosts db.data
getent hosts db.data.svc.cluster.local.
# 在有读取权限的管理端
kubectl -n data get svc db -o wide
kubectl -n data get endpointslice -l kubernetes.io/service-name=db
kubectl -n kube-system get svc kube-dns
kubectl -n kube-system get pods -l k8s-app=kube-dns -o wide
kubectl -n apps get networkpolicy
kubectl -n data get networkpolicy
```

- 仅短名失败：先查调用方命名空间与搜索后缀。`getent` 走系统解析路径，若实际程序使用独立解析器，还需对照它的缓存和搜索设置。
- 多个集群域名都超时：从容器实际的 nameserver 追到本地缓存或 DNS Service，检查就绪端点与 UDP/TCP 53 的可达性。不同发行版的标签或名称可能不同。
- 集群域正常、外部域失败：检查 CoreDNS 转发、上游可达性与条件转发规则。
- 已拿到正确地址：转查 Service 端口映射、后端监听、源端出站与目标端入站策略。数据库明确返回认证错误时，还要核实目标实例和登录身份。

**问题：** 两个命名空间都没配置 NetworkPolicy，是否保证能访问？

**答案：** 不能保证。集群级策略、服务网格、路由、防火墙、监听地址和数据库权限仍可能阻断。先说清在哪一步得到什么响应，再下结论。

[DNS 记录](https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/) · [DNS 诊断](https://kubernetes.io/docs/tasks/administer-cluster/dns-debugging-resolution/) · [网络策略](../security/04-NetworkPolicy.md) · [查本地缓存、上游和 SERVFAIL](./11-CoreDNS与节点本地缓存.md)
