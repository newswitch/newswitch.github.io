---
title: "Swarm Manager、Raft、Service、Task 与网络"
sidebar_label: "01. Swarm Manager、Raft、Service、Task 与网络"
sidebar_position: 1
description: "解释集群协调、任务重建、VIP、DNSRR 和 Routing Mesh 的实际路径。"
tags: ["Docker", "Swarm", "容器"]
---

# Swarm Manager、Raft、Service、Task 与网络

## 1. Manager 与 Worker

Manager 负责期望状态、调度与 API；多个 Manager 用 Raft 达成一致，三成员多数为二、五成员多数为三。增加到偶数不一定提高可容忍故障数，跨高延迟区域也会影响提交时延。

失去多数时，已经运行的任务可能继续运行，但集群无法正常完成需要共识的管理变更。它不是“所有容器立刻停机”，也不是“完全没有影响”。[Raft in Swarm](https://docs.docker.com/engine/swarm/raft/)。

## 2. Service 与 Task 的身份

Service 是期望配置，Task 绑定特定执行生命周期。节点失联后管理面可能创建替代任务，旧节点若只是网络隔离仍可能短时运行旧任务；有状态业务需要自身一致性/fencing，不能仅靠副本协调避免双写。

Replicated Service 指定数量；Global Service 在适合节点运行任务。约束、资源保留、可用性与镜像拉取都会影响能否达到期望数量。

## 3. Service Discovery 与端口发布

VIP 模式为服务提供虚拟入口；DNSRR 返回任务地址供客户端/外部负载均衡选择。Routing Mesh 可让某节点的发布端口接收请求并转发到实际任务，即使本节点没有该任务。

Host 发布模式绕过这类 Mesh 路径，但端口与任务放置存在约束。Overlay 数据路径、MTU 和节点间端口仍需配置；管理通信的 mTLS 不代表所有应用 Overlay 数据都默认加密。[Routing Mesh](https://docs.docker.com/engine/swarm/ingress/)、[Overlay](https://docs.docker.com/engine/network/drivers/overlay/)。

## 4. 只读命令与输出

下面命令需连接已授权的 Docker Daemon，本文未执行；Docker Socket 本身通常是高权限边界：

```bash
docker info --format '{{.Swarm.LocalNodeState}}'
docker node ls
docker service ls
docker service ps learning-web
```

教学摘录：

```text
active
ID       HOSTNAME    STATUS   AVAILABILITY   MANAGER STATUS
node-a   manager-a   Ready    Active         Leader

ID        NAME           MODE         REPLICAS   IMAGE
svc-web   learning-web   replicated   2/3        example.invalid/web:1.0

ID       NAME             NODE       DESIRED STATE   CURRENT STATE
task-3   learning-web.3   worker-b   Running         Pending
```

node ls 通常需 Manager。2/3 表示运行副本未达期望，不说明一定资源不足；继续看 Task 的错误、放置约束、卷、Registry 与实际节点状态。不要通过发布 Join Token 来排查身份。

### 4.1 思考与答案 {/* #思考与答案 */}

**问：Routing Mesh 是否要求每台入口节点都有该服务容器？**

答：不要求，入口节点可将请求转发给实际任务，具体路径需结合发布模式。

**问：三 Manager 失去两台，现有任务还在能否说明集群健康？**

答：不能，共识管理已经受损，现有数据面运行不等于可调度、可更新或可恢复。
