---
title: "AWS VPC、安全组、ACL、NAT 与 ELB 请求路径"
sidebar_label: "01. AWS VPC、安全组、ACL、NAT 与 ELB 请求路径"
sidebar_position: 1
description: "解释 AWS 路由与过滤、Internet/NAT 访问和 ALB/NLB 差异，通过健康检查与错误来源定位请求失败。"
tags: [AWS, 公有云, 平台工程]
---

# AWS VPC、安全组、ACL、NAT 与 ELB 请求路径

## 1. 从客户端到目标

公网请求可能经过 DNS、Internet-facing LB、LB Subnet/网络接口、安全策略、Target Group 和实际实例/Pod。反向返回路径同样需要可达。私网实例访问外网则可能通过 NAT Gateway，入站服务入口和出站 NAT 不是同一个组件。

VPC、Subnet、Route Table、Internet Gateway、安全组和 Network ACL 各司其职；有公网 IP 也不自动保证路由和规则允许访问。[VPC 安全](https://docs.aws.amazon.com/vpc/latest/userguide/VPC_Security.html)。

## 2. 安全组与 ACL

安全组是有状态资源级过滤，Network ACL 是相应子网级无状态过滤，规则评估和返回流量处理不同。排查要确认实际 ENI 关联、路由和两端策略；ACL 允许请求端口但阻断返回临时端口，也可能造成失败。

不把默认安全组当成普遍允许，不以 0.0.0.0/0 放开管理端口来排查；使用指定源和时间受限的授权变更。

## 3. ALB 与 NLB

ALB 主要在 HTTP 层进行监听、Host/Path 路由等处理，NLB 的协议与连接处理不同。TLS 在哪层终止、目标地址类型、客户端地址传递、空闲超时与健康检查，都要按具体 LB 类型说明。

```bash
aws elbv2 describe-load-balancers --region ap-southeast-1 --profile learning-readonly
aws elbv2 describe-target-groups --region ap-southeast-1 --profile learning-readonly
```

查询不创建 LB；需要对应只读权限。目标健康详情需对已确认的 Target Group 查询，不能凭某台主机 curl 成功推断 LB 视角健康。

## 4. 健康检查与业务请求可能不一致

检查协议、端口、路径、Host、成功码、超时和源网络。检查一个静态 /health 返回 200，不代表数据库依赖和全部 API 都可用；健康检查过重又可能放大故障。摘除和连接排空要考虑已有连接，尤其 WebSocket/SSE 长连接。

502/503/504 需要区分 LB 产生还是后端产生，结合访问日志、目标健康原因和应用日志判断。[ALB 排障](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-troubleshooting.html)。

## 5. 容量与费用也是网络属性

NAT 连接端口、LB 容量、跨 AZ 数据、出站流量和日志都可能成为成本或性能瓶颈。把服务分散多 AZ 可提升故障隔离，却不代表可以忽略跨 AZ 依赖和剩余容量。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：实例私网请求成功，ALB 仍报 503，先看哪里？**

答：先看 Target Group 是否存在健康目标、路由和健康检查，再检查 LB 到目标的实际网络，不立即重启实例。

**问：安全组允许返回流量，为什么还可能超时？**

答：仍可能受路由、无状态 ACL、NAT、应用监听或目标健康影响，有状态安全组不是完整网络路径。
