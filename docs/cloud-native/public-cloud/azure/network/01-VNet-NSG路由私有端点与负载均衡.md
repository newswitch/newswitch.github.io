---
title: "Azure VNet、NSG、路由、私有端点与负载均衡"
sidebar_label: "01. Azure VNet、NSG、路由、私有端点与负载均衡"
sidebar_position: 1
description: "区分虚拟网络、过滤、有效路由和 Private Endpoint，解释 Load Balancer、Application Gateway 与 Front Door 请求层次。"
tags: [Azure, 公有云, 平台工程]
---

# Azure VNet、NSG、路由、私有端点与负载均衡

## 1. 网络对象的职责

VNet/Subnet 提供地址和网络边界，NSG 提供相应有状态过滤，Route Table/有效路由决定下一跳，NAT Gateway 处理受支持的出站连接。NSG 允许不等于路由可达；路由可达也不代表目标监听。

```bash
az network vnet list --resource-group rg-learning --output table
az network nsg list --resource-group rg-learning --output table
```

这是读取对象，诊断实际 NIC 时还要看有效规则和路由，不能只读一个可能未关联的 NSG。[NSG](https://learn.microsoft.com/en-us/azure/virtual-network/network-security-groups-overview)。

## 2. Private Endpoint 与 DNS

Private Endpoint 为受支持服务提供私有地址接入，仍需正确 DNS、服务配置与数据授权。客户端解析到公网地址时，可能绕过预期私网路径；解析正确也不表示服务身份获得权限。

把网络限制打开到公网虽然可能让测试成功，却会改变安全边界，不能算查明了原私网问题。[Private Endpoint](https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-overview)。

## 3. 三类入口

| 产品 | 主要层次 | 要核对的对象 |
| --- | --- | --- |
| Azure Load Balancer | 对应 L4 流量转发 | Frontend、规则、Backend Pool、Probe |
| Application Gateway | 区域应用入口 | Listener、TLS、路由、Backend、Probe、WAF |
| Front Door | 全球应用入口/边缘能力 | 域名、证书、Origin Group、路由与缓存/策略 |

具体 SKU 与当前正式能力要按官方矩阵，不能把三个产品都当成一组相同参数。[负载均衡选择](https://learn.microsoft.com/en-us/azure/architecture/guide/technology-choices/load-balancing-overview)。

## 4. HTTPS 有多个段

客户端到入口与入口到后端可能分别建立 TLS，证书、Host/SNI 和信任链分别验证。入口证书没过期，不证明后端证书可信；健康检查使用的 Host、路径和成功码也可能与用户请求不同。

排查按 DNS、前端握手、路由、目标健康、后端握手与应用日志定位错误来源，避免把全部 502/504 都判成公网问题。

## 5. 连接容量与成本

出站 SNAT 端口、空闲超时、连接池和重试风暴会互相影响。多 AZ、跨区域与边缘回源带来流量和处理成本；不能仅降低超时就解决端口耗尽，必须控制短连接和无界重试。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Private Endpoint 创建成功，为什么应用仍从公网访问？**

答：可能是客户端 DNS、私有 DNS 关联或缓存未按预期解析，应先检查真实解析和连接目标。

**问：Application Gateway 返回 502，能直接归因于后端服务宕机吗？**

答：不能，后端 TLS、Host、Probe、路由和网络都可能导致该结果，需要入口及目标证据。
