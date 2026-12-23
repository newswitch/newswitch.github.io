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

## 2. 名字存在是否就有后端

```text
应用解析器 → Pod 配置的 DNS 地址 → 可选的节点缓存 → CoreDNS
                                                    ├ 集群域：依据 API 对象应答
                                                    └ 外部域：按配置转发到上游
```

普通 ClusterIP Service 通常返回虚拟 IP，后端为零时名字也可能解析成功。无头 Service 不分配这个 VIP，常见的选择器模式下直接返回合格端点地址，需同时看就绪条件及 `publishNotReadyAddresses`。应用长时间缓存旧地址时，DNS 已更新也不保证已有连接会重建。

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

[DNS 记录](https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/) · [DNS 诊断](https://kubernetes.io/docs/tasks/administer-cluster/dns-debugging-resolution/) · [网络策略](../security/04-NetworkPolicy.md)
