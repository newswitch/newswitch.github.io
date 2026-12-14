---
title: "TiUP 部署、拓扑、安全与集群维护"
sidebar_label: "03. TiUP 部署、拓扑、安全与集群维护"
sidebar_position: 3
description: "区分 TiUP Playground、多机 TiUP 和 Kubernetes Operator，解释拓扑、端口、安全初始化、扩缩容与升级边界。"
tags: [TiDB, TiUP, Kubernetes, 部署, 高可用]
---

# TiUP 部署、拓扑、安全与集群维护

TiDB 能启动与具备生产容错能力是两件事。本机 Playground 用于观察组件；多机 TiUP 用于管理主机上的实例；Kubernetes 场景需要匹配的 TiDB Operator、存储与调度方案，不应把同一份配置直接搬到三种环境。

## 1. 本机学习先限制规模

安装并核对 TiUP 来源后，在有足够资源的独立 Linux/macOS 学习机执行：

```bash
tiup playground v8.5.8 --db 1 --pd 1 --kv 1 --tiflash 0
mysql --host 127.0.0.1 --port 4000 --user root
```

这里一份 PD、一份 TiKV 不具备节点级容错；初始无密码接入只能用于隔离学习。不要把端口暴露给不可信网络。默认临时 Playground 的数据生命周期与长期集群不同，要持久学习数据时按文档使用独立 Tag，并确认目录及退出行为。[快速开始](https://docs.pingcap.com/tidb/stable/quick-start-with-tidb/)

学习命令应在专用机器使用。已有集群或资源紧张的工作电脑，不应为阅读示例而再启动一套多副本数据库。

## 2. 多机拓扑先规划故障域

`examples/data-systems/tidb/topology.example.yaml` 描述 3 PD、3 TiKV、2 TiDB 的基本字段：PD 位于 `10.20.0.11—13`，TiKV 位于 `.21—23`，TiDB 位于 `.31—32`。监控与 `.31` 共置仅为教学简化，不代表资源隔离建议。

部署前检查操作系统、时间同步、名称解析、SSH 与 sudo 边界、端口、磁盘和文件系统、容量、证书以及故障域标签。TiKV 的低延迟持久存储和跨节点网络直接影响事务，不能只按总 CPU 核数规划。

```bash
tiup cluster check ./topology.example.yaml --user deploy
tiup cluster deploy learning-tidb v8.5.8 ./topology.example.yaml --user deploy
tiup cluster start learning-tidb --init
tiup cluster display learning-tidb
```

这些命令用于读者自己的隔离主机：检查会连接远端，部署会安装组件，启动会改变集群状态。`--init` 生成初始 root 密码，应在私密终端保存并后续轮换，不能把实际输出贴到公开文章。[TiUP 部署](https://docs.pingcap.com/tidb/stable/production-deployment-using-tiup/)

示例拓扑没有提供完整 TLS、故障域标签、主机加固或生产容量，必须补齐后才能用于实际交付。三份进程放在一台物理机上不会变成三个独立故障域。

## 3. 主要端口和访问方

| 角色 | 常见默认端口 | 应允许的访问方 |
| --- | --- | --- |
| TiDB SQL | 4000 | 授权应用、数据库管理端 |
| TiDB 状态 | 10080 | 监控及受控管理端 |
| PD 客户端/成员 | 2379 / 2380 | 集群组件及授权运维端 |
| TiKV 服务/状态 | 20160 / 20180 | 集群组件及监控端 |
| 监控 UI | 所选监控组件端口 | 经认证的管理入口 |

客户端 TLS、组件间 TLS、管理入口和数据库账号是不同层。只给应用入口加 HTTPS 反向代理，不能替代 SQL TLS 或 TiKV/PD 的内部访问隔离。

## 4. Kubernetes 部署有哪些额外问题

Operator 通过资源对象持续管理成员和配置，Pod 重建不应等于数据库数据重建。必须明确 PVC、拓扑分散、反亲和、PDB、节点维护、证书和备份存储；底层存储若丢失，StatefulSet 的名字稳定也不会恢复数据。

应使用与目标 TiDB/Kubernetes 版本兼容的 Operator 正式版本和官方 Chart/CRD，不在未核对 Schema 的情况下复制旧 CR。学习入口见[官方 Kubernetes 部署](https://docs.pingcap.com/tidb/stable/tidb-in-kubernetes/)。

## 5. 扩缩容与升级

扩 TiDB SQL 层后需要调整接入和连接池；扩 TiKV 后 Region 迁移和均衡需要时间，并消耗网络与磁盘；扩 PD 主要改变控制面容错和规模，不会直接提高所有 SQL 吞吐。

缩 TiKV 时应通过受支持的下线过程迁走副本，观察下线状态、容量与副本健康，不能直接删除目录或云盘。升级前核对版本路径、组件兼容、备份和回滚限制，先验证代表性负载；数据库存储格式改变后，回退二进制不一定安全。

## 6. 验收不止看 Up

使用 `tiup cluster display` 核对成员，再验证 SQL 连接、数据库身份、简单读写、监控、故障域分布、Region 副本和备份。受控故障测试需要另有环境与授权，不能用生产随机停机来证明三副本可用。

## 7. 理解检查与答案

**问题：Playground 启动三个 TiKV，能证明整机故障可用吗？**

答案：不能，同一主机可能同时丢掉所有实例，进程数量与独立故障域不是一回事。

**问题：扩 TiDB Server 能解决所有写入热点吗？**

答案：不能，热点可能集中在某个 Key/Region、存储盘或锁上，增加 SQL 节点不能自动拆开这些瓶颈。

**问题：TiKV 下线时为什么不能直接删 Pod 和 PVC？**

答案：需要先保证副本迁移、容量和多数派健康。直接删除可能损失尚未迁移的数据，甚至使部分 Region 不可用。
