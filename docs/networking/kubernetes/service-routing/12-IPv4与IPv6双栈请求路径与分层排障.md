---
title: "IPv4 与 IPv6 双栈请求路径与分层排障"
sidebar_label: "12. IPv4 与 IPv6 双栈排障"
sidebar_position: 12
description: "沿同一次订单服务请求，区分 A/AAAA 查询、客户端选址、双栈 VIP、EndpointSlice、Pod 监听与回程路由，用四组对照解释 IPv4 正常而 IPv6 超时。"
tags: [Kubernetes, IPv6, 双栈, Service, EndpointSlice, 网络排障]
---

# IPv4 与 IPv6 双栈请求路径与分层排障

前端访问 `orders.shop.svc.cluster.local`，大部分请求在 10 毫秒内返回，偶尔有一批要等 260 毫秒。应用日志显示，订单服务处理请求只用了 4 毫秒。更奇怪的是，单独指定 IPv4 很快，指定 IPv6 却超时。慢掉的时间去哪了？

下面用一组教学数据推演。只在获授权的环境查询既有对象、访问已知的只读健康端点，不需要先重启组件。若还不熟悉 A、AAAA 和客户端的连接竞争，先读[双栈通信机制](../../fundamentals/ipv6/06-IPv4与IPv6双栈通信机制.md)。

## 1. 一次访问里有三次选择

假设使用[orders 的双栈 Service](./02-Service.md)，只有一个就绪后端，服务端口 80 映射到 Pod 端口 8080。先按普通 ClusterIP、无代理、无协议转换的情况分析。图中是逻辑选择过程，实际转发可能是节点规则，也可能在套接字层完成。

```mermaid
flowchart TD
    D["CoreDNS 返回候选地址"] --> C["客户端为一次新连接选地址"]
    C -->|"A"| A["IPv4 VIP · 10.96.8.20"]
    C -->|"AAAA"| B["IPv6 VIP · fd00:10:96::20"]
    A --> V4["IPv4 端点 · 10.244.3.7"]
    B --> V6["IPv6 端点 · fd00:10:244:3::7"]
    V4 --> P["同一个 orders-0 · TCP 8080"]
    V6 --> P
```

1. **客户端选地址。** DNS 返回候选，具体顺序受运行时、源地址、缓存和连接算法影响。`clusterIPs[0]` 不是拨号优先级。
2. **服务数据面选后端。** 普通 IPv6 VIP 使用相应的 IPv6 端点。控制器把地址分族写进 EndpointSlice，节点代理或网络插件监听变更并编程。每个包不需要先请求 API Server；切片有内容也不代表所有节点已安装新规则。
3. **协议栈选路径。** 数据包要到达可接收该地址族的套接字，响应还得回到正确的源端。若有地址转换，要让响应经过能还原对应连接状态的路径。路径可以不完全对称，但不能绕过必需的有状态设备。

两条线最后指向同一个 Pod。该 Pod 的 Readiness 可能只通过了其中一个地址上的探测，所以 `Ready=True` 不是两条网络都测过的证明。

## 2. 先把名字、地址、端口和副本对齐

以下在有读取权限的管理端执行。集群域名用 `cluster.local` 举例。地址和 UID 是示意值，实际诊断请替换成同一时刻的结果。

```bash
kubectl -n shop get svc orders -o custom-columns='POLICY:.spec.ipFamilyPolicy,FAMILIES:.spec.ipFamilies,VIP:.spec.clusterIPs,PORT:.spec.ports[*].port,TARGET:.spec.ports[*].targetPort'
kubectl -n shop get pods -l app=orders -o custom-columns='POD:.metadata.name,UID:.metadata.uid,NODE:.spec.nodeName,IPS:.status.podIPs[*].ip'
kubectl -n shop get endpointslices.discovery.k8s.io -l kubernetes.io/service-name=orders \
  -o jsonpath='{range .items[*]}{.addressType}{" "}{.ports[*].port}{"\n"}{range .endpoints[*]}{"  "}{.targetRef.name}{" "}{.targetRef.uid}{" "}{.addresses[*]}{" ready="}{.conditions.ready}{"\n"}{end}{end}'
```

```text
POLICY             FAMILIES    VIP                          PORT   TARGET
RequireDualStack   IPv4,IPv6   10.96.8.20,fd00:10:96::20   80     8080
POD        UID    NODE       IPS
orders-0   d93a   worker-b   10.244.3.7,fd00:10:244:3::7

IPv4 8080
  orders-0 d93a 10.244.3.7 ready=true
IPv6 8080
  orders-0 d93a fd00:10:244:3::7 ready=true
```

对齐 `targetRef.uid` 才能确认两行来自同一代 Pod。这个指针可能不存在，例如手工维护的外部端点，此时按管理者提供的后端映射核对。真实服务有多个端口时，还要按端口名和协议匹配，不能把所有地址与所有端口任意组合。一个地址族也可能有多张切片，参见 [EndpointSlice 的分组规则](https://kubernetes.io/docs/concepts/services-networking/endpoint-slices/)。

如果此处只有一族，先查这层为何没有另一族：Service 是否真的分配了两族、匹配的 Pod 是否有两族地址、控制器是否管理这个 Service。别先根据客户端的错误改网卡。

## 3. 用四次请求把问题分成两半

在**同一个故障客户端容器**中做对照，不要把管理员电脑的结果与 Pod 混在一起。下面假设容器已有 dig 和支持 IPv6 的 curl，业务本身直连，没有显式代理或网格改写，`/healthz` 是已确认无副作用的路径。

```bash
dig +noall +comments +answer orders.shop.svc.cluster.local. A
dig +noall +comments +answer orders.shop.svc.cluster.local. AAAA
```

预期分别得到 `10.96.8.20` 和 `fd00:10:96::20`。如果没有答案，先看是查询超时、NXDOMAIN，还是 NOERROR 且该类型无数据。若都有答案，用 [curl 的地址指定和连接目标选项](https://curl.se/docs/manpage.html) 分别固定服务地址、后端地址。IPv6 地址在这里要用方括号。

```bash
host=orders.shop.svc.cluster.local
check_http() {
  curl -sS --connect-timeout 2 --max-time 4 -o /dev/null \
    -w 'peer=%{remote_ip} tcp=%{time_connect} total=%{time_total} http=%{http_code}\n' \
    "$@" "http://$host/healthz"
}

check_http -4 --resolve "$host:80:10.96.8.20"
check_http -6 --resolve "$host:80:[fd00:10:96::20]"
check_http -4 --connect-to "$host:80:10.244.3.7:8080"
check_http -6 --connect-to "$host:80:[fd00:10:244:3::7]:8080"
```

`--resolve` 替换指定主机与端口的解析结果，仍访问 VIP；`--connect-to` 把实际连接改到 Pod 地址和 8080，保留 URL 中的逻辑主机名。这比直接改 URL 更适合对照基于 Host 的服务。两种命令都不代表应用自己的 DNS 选择过程。

假设得到下面的结果。表里的超时来自 curl 的错误输出，`http=000` 表示未获得 HTTP 状态码，不能单凭它断定是 TCP 超时。

| 路径 | 本例观察 | 此刻可以下的结论 |
|---|---|---|
| IPv4 VIP:80 | HTTP 200，9 ms | IPv4 的服务路径有一次成功 |
| IPv6 VIP:80 | 建连超时，约 2 s | 跳过 DNS 后仍可复现 |
| IPv4 Pod:8080 | HTTP 200，7 ms | 同一副本的 IPv4 直连正常 |
| IPv6 Pod:8080 | 建连超时，约 2 s | 不依赖 VIP 也失败，优先查两条 IPv6 路径共有的部分 |

**换一种结果会怎样？** 若 IPv6 Pod 直连成功，VIP 失败，先确认 VIP 选中的也是这个副本。核对服务端口、切片、`internalTrafficPolicy: Local`、来源节点的 IPv6 转发规则和策略生效位置。若同一客户端能直连一个远端 Pod，而本机无可用端点，Local 策略本身就能解释差异。不能凭一次直连成功就认定 kube-proxy 有故障。

## 4. 看见请求到达服务端，能证明网络通吗

先在**客户端网络命名空间**检查去程，再在**服务端网络命名空间**查询返回路径。例中客户端为 `fd00:10:244:1::9`，实际应以服务端观察到的来源为准，经过 SNAT 或代理时不一定是原 Pod 地址。

```bash
# 客户端
ip -6 addr show
ip -6 route get fd00:10:244:3::7

# 服务端
ss -lnt4 'sport = :8080'
ss -lnt6 'sport = :8080'
ip -6 route get fd00:10:244:1::9
```

看到 `0.0.0.0:8080` 只能证明存在 IPv4 监听。看到 `[::]:8080` 还要考虑套接字的 `IPV6_V6ONLY` 设置；一条 IPv6 通配监听能否兼收 IPv4 不能只凭显示样式决定。`ip route get` 是本机路由选择结果，不是远端收到了包的证明。

在有授权且具备抓包权限时，可在两端分别观察同一次 IPv6 **直连**的少量包。示例只看 TCP 头部摘要，不保存负载。若网络插件在其他位置转换地址，要在对应位置调整过滤条件；不需要为排查给业务容器追加特权。

```bash
timeout 8s tcpdump -ni any -nn -s 96 -c 12 \
  'ip6 and host fd00:10:244:3::7 and tcp port 8080'
```

按五元组、相对时刻和 TCP 标志对齐。下表假设已核对观测接口，且时钟差异已处理：

| 客户端 | 服务端 | 下一处检查 |
|---|---|---|
| 没发出 SYN | 没收到 | 应用是否选到 IPv6、本地路由和源地址、代理、连接复用 |
| 发 SYN，收不到响应 | 没看到 SYN | 来源节点出站、跨节点路由、策略与目的节点入站，逐段增加观测点 |
| 发 SYN | 收到 SYN，返回 RST | 端口和监听、显式拒绝规则；RST 不是静默丢包 |
| 不断重发 SYN | 收到 SYN 并发出 SYN-ACK | 查回程和接收端过滤，不能仅凭两端结果锁定哪台设备 |
| 握手完成，大响应卡住 | 重传增大 | 另查路径 MTU、ICMPv6 Packet Too Big、丢包及应用读取速度 |

### 4.1 把本例推到可以定位的程度

沿用上面的两次 IPv6 超时，继续取得下列**假设证据**：

```text
客户端 Pod      SYN 发出，未收到 SYN-ACK
服务端 Pod      收到 SYN，发出 SYN-ACK
服务端所在节点   收到了 Pod 发出的 SYN-ACK，未见向客户端节点转发
```

若网络设计明确使用 Linux 主路由表直连转发，且没有隧道、策略路由或 BPF 接管，在 **worker-b 宿主机**进一步核对到客户端 Pod 前缀的路由及其来源。假设健康节点有 `fd00:10:244:1::/64`，故障节点路由查询明确返回 `Network is unreachable`，网络控制器又报告这条前缀未安装，才有依据把本例定位到 **worker-b 缺少回客户端网段的 IPv6 路由**。

仅看到路由表少了某个精确前缀还不够，覆盖它的聚合路由也可能有效。若实际依赖隧道或 BPF，改查对应转发表、远端节点映射和丢弃计数。恢复的判据是预期路径重新出现、同一次握手两端都完整、四格请求都达到预期，不是只看到节点恢复 Ready。

## 5. 为什么固定 IPv6 等两秒，平时却只慢约 250 毫秒

两秒是前面测试人为设定的连接超时。真实客户端可能按 [Happy Eyeballs 的连接竞争思路](https://www.rfc-editor.org/rfc/rfc8305.html)，在第一条连接还未失败时就发起另一个候选。下面是与开头数据相符的一次**客户端跟踪示意**，不是从总耗时反推的抓包结果：

```text
  0 ms   已经拿到两族地址，向 IPv6 VIP 发起连接
250 ms   IPv6 仍未完成，另向 IPv4 VIP 发起连接
255 ms   IPv4 建连成功，客户端取消未完成的另一条连接
260 ms   收到 HTTP 响应，其中服务端处理用时 4 ms
```

这样既能解释“多数请求很快”，也能解释“慢的时候应用日志仍然很快”：连接池复用已经建好的 IPv4 连接，下一次新建连接才可能再付出等待成本。只有实际时间线显示这两次尝试，才能确认该次延迟来自连接竞争。250 毫秒不是 DNS 固有延迟，不是所有客户端的常量，也不能据此推断每个请求都重试了一次 HTTP。

若四格都快、域名访问仍慢，回到[解析器与查询顺序](./09-Pod域名解析与CoreDNS排障.md)看搜索域、缓存、不同地址的连接时刻和代理。若只有大响应受影响，转到[IPv6 路径 MTU](../../fundamentals/ipv6/05-IPv6路由ICMPv6与路径MTU.md)，不要把小包握手成功当作传输完整性的证明。

## 6. 换到外部入口和出口，哪些判断仍成立

- **外部访问集群：** 客户端到入口、入口到后端是不同的路径。入口可能终止连接，再以另一族回源。分别查[负载均衡地址、通告和健康检查](./08-LoadBalancer与MetalLB地址通告.md)，不要用浏览器能通过 IPv6 打开页面证明后端也是 IPv6。
- **Pod 访问外部 API：** 先核对解析出的实际目标，再看该族的路由、[策略](../security/04-NetworkPolicy.md)和对端看到的来源。[IPv4 固定出口](../cni/06-Pod出站网络与固定出口排障.md)不自动成为 IPv6 的出口身份。
- **从云上迁出：** 拆分[ACK 地址分配与入口参数](../../../cloud-native/public-cloud/alibaba-cloud/ack/01-ACK控制面节点池网络存储身份与升级.md)和[迁移前后要验证的网络行为](../../../cloud-native/public-cloud/alibaba-cloud/ack/02-从ACK手册到自建集群.md)，例如平台只提供 IPv6 前端时，不要把测试结果写成端到端双栈。

## 7. 自检与答案

**问：A 和 AAAA 都有答案，两张切片都有地址，为什么先不改 DNS？** 因为固定 IPv6 地址、排除名字解析后仍可复现同一问题。要优先解释这个独立失败；这不等于声明所有 DNS 请求都正常。

**问：把订单 Service 改成无头，再访问域名能代替四格测试吗？** 不能。无头服务改变了解析结果、后端选择者和端口使用方式，还可能改变缓存与负载分布。直接在测试请求中固定目标更容易保持其他条件不变。

**问：强制客户端只用 IPv4，延迟立即恢复，算修好了吗？** 只能说明避开了故障路径。若业务要求双栈，仍需单独验证 IPv6 新连接、业务响应及跨节点回程，并保留分地址族的观测。
