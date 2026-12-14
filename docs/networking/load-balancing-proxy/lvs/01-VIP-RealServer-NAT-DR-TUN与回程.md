---
title: "LVS VIP、Real Server、NAT、DR、TUN 与回程"
sidebar_label: "01. LVS VIP、Real Server、NAT、DR、TUN 与回程"
sidebar_position: 1
description: "解释客户端、Director、真实服务器与返回路径，区分三种转发模式和调度/连接状态。"
tags: [LVS, IPVS, 负载均衡]
---

# LVS VIP、Real Server、NAT、DR、TUN 与回程

## 1. 角色

VIP 是客户端入口地址，Director 接收并按调度规则选择 Real Server，Real Server 执行业务。健康检查通常由外部管理组件维护，不能把“IPVS 规则里有目标”当成应用健康。

连接调度和后续报文转发有状态关系，改权重不代表立即把既有连接移到新服务器。

## 2. 三种路径

| 模式 | 请求与返回 | 约束 |
| --- | --- | --- |
| NAT | 请求经 Director 改写，返回通常也需经过相应路径 | 回程、地址转换和 Director 容量 |
| DR | 请求在相应二层转发到目标，返回可直达客户端 | L2/ARP、目标 VIP 与回程设计 |
| TUN | 用相应隧道方式把请求送目标，返回可直达 | 封装、目标能力、MTU 和路由 |

这些不是任意拓扑下都可互换的参数。DR/TUN 目标看到的 VIP 与地址应答行为需要正确设计，不能直接把 VIP 同时绑在所有普通接口上。[Keepalived IPVS 文档](https://www.keepalived.org/doc/)、[内核说明](https://www.kernel.org/doc/html/latest/networking/ipvs-sysctl.html)。

## 3. 调度不创造应用能力

rr/wrr/lc/wlc 等策略使用相应权重/连接信息选择目标，权重不是实时性能预测。长连接、UDP、状态会话与热点请求可能使请求数和实际工作量不均衡。

Persistence 提供一定亲和性，不复制用户 Session 或事务状态；后端故障仍需应用重连与幂等。

## 4. 只读查看

```bash
ipvsadm -Ln
ipvsadm -Ln --stats
ipvsadm -Ln --rate
```

分别看规则、累计统计和相应速率，不能把 stats 累计字节当当前吞吐。输出必须与网络 Namespace 对齐，在错误 Namespace 查不到规则不证明系统没有 IPVS。

## 5. 回程故障

请求能到 Real Server 而客户端超时，可能是回程路由、源地址、ARP、过滤或 MTU。必须看两端及实际 L2/L3 路径，不能只在 Director 入站抓到 SYN 就宣布服务可达。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：DR 模式下所有返回流量是否都经过 Director？**

答：典型设计不是，目标可直接回客户端，因此回程和 VIP/ARP 配置是关键条件。

**问：把后端权重设为零，已有长连接是否立刻全部迁走？**

答：不能默认，新的调度和既有连接状态不同，需要按模式与应用设计排空。
