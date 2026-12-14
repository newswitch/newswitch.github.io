---
title: "GCP 全局 VPC、区域子网、防火墙、NAT 与负载均衡"
sidebar_label: "01. GCP 全局 VPC、区域子网、防火墙、NAT 与负载均衡"
sidebar_position: 1
description: "解释 Google Cloud 网络资源范围、过滤与代理路径，以及 Cloud NAT、负载均衡和健康检查的不同职责。"
tags: [GCP, 公有云, 平台工程]
---

# GCP 全局 VPC、区域子网、防火墙、NAT 与负载均衡

## 1. 资源范围很重要

GCP VPC 是全球范围的网络资源，Subnet 是区域范围；虚机 NIC 使用相应子网。项目、VPC、Region、Zone 不能互相替代。防火墙策略、路由、Private Service Connect 等能力又处于不同管理层。[VPC](https://docs.cloud.google.com/vpc/docs/vpc)。

网络规划先明确地址不重叠、子网区域、路由、私有服务与出口，再部署业务；“同一个项目”不自动表示所有网络互通。

## 2. 过滤与路由分别判断

```bash
gcloud compute networks list --project=learning-project
gcloud compute networks subnets list --project=learning-project
gcloud compute firewall-rules list --project=learning-project
```

这些命令查询资源，不开放端口。实际有效策略可能还包含层级/网络防火墙策略，单看一类规则不能证明全路径允许。

判断顺序：源/目标地址、路由和下一跳、适用过滤、协议端口、目标监听、返回路径。健康检查来源与终端用户来源不同，按所选 LB 的官方范围配置，不把所有入口都开放给互联网。

## 3. Cloud NAT 不是入站发布

Cloud NAT 为相应没有外部地址的资源提供受支持的出站访问，不等于给它们创建任意公网入站入口。端口分配、连接复用和容量会影响大量短连接场景；NAT 错误不能靠增加应用线程无限重试来解决。[Cloud NAT](https://docs.cloud.google.com/nat/docs/overview)。

## 4. 负载均衡必须先选类型

全球/区域、外部/内部、代理/直通、HTTP/HTTPS/TCP 等产品形态影响地址范围、TLS、客户端源地址、后端与健康检查。不能把所有类型都画成同一个 Nginx 式代理。

请求路径应画出 Forwarding Rule、目标代理或相应后端关系、Backend Service/NEG、健康检查和真实实例/Pod。入口证书正确不代表后端 TLS 或应用证书正确。[负载均衡](https://docs.cloud.google.com/load-balancing/docs/load-balancing-overview)。

## 5. 排查与成本

区分连接被拒绝、握手超时、LB 生成错误和后端业务错误；关联请求时间、后端健康、日志与应用 Trace。跨区域/出站和 NAT 处理可能计费，优化网络拓扑时同时检查故障域与延迟，不能只缩短路由就牺牲隔离。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：全球 VPC 是否意味着全球子网只有一个？**

答：不是，VPC 全球范围与子网区域范围分别定义资源管理和地址部署，实际路由和服务限制仍需核对。

**问：Cloud NAT 配好后，公网用户能直接访问私网虚机吗？**

答：不能这样推断。NAT 出站与入站服务发布是不同职责，公网入口还需合适的 LB/地址、路由和过滤。
