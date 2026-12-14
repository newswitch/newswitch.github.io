---
title: "TiFlash 列存、MPP 与 HTAP 资源隔离"
sidebar_label: "05. TiFlash 列存、MPP 与 HTAP 资源隔离"
sidebar_position: 5
description: "解释行存与列存、Raft Learner 异步复制、一致快照读取、MPP 交换代价和 HTAP 资源边界。"
tags: [TiDB, TiFlash, HTAP, MPP, 列式存储]
---

# TiFlash 列存、MPP 与 HTAP 资源隔离

按主键查一条订单，与扫描一年订单统计销售额，对存储和计算的要求不同。TiKV 行式访问适合事务和点查，TiFlash 用列式副本与并行计算加速分析。HTAP 是在同一体系里支持两类负载，不代表它们完全不争资源。

## 1. 列存为什么适合分析

假设表有 80 列，查询只读取金额和地区。列存可以主要读取所需列，同类数据也更容易压缩；大批量聚合可按列进行向量化处理。但按主键只取一行时，列存不一定优于行存。

TiFlash 的收益取决于扫描比例、所需列、聚合和连接方式、统计信息、资源与网络。不能把“安装了 TiFlash”直接等同于所有 SQL 加速。[TiFlash](https://docs.pingcap.com/tidb/stable/tiflash-overview/)

## 2. 异步复制为什么不等于随意读旧数据

TiFlash 以 Raft Learner 角色接收副本，不作为 TiKV 投票多数派的一部分。TiFlash 故障通常不应阻塞正常的 TiKV 事务提交；但查询读取 TiFlash 时仍需满足查询快照要求。

当复制进度落后于所需读时间戳时，读取必须等待进度满足条件，或由查询执行机制按错误、超时和计划规则处理，而不是无提示地把任意旧版本当成当前一致结果。异步描述复制方式，一致性描述允许返回什么，两者不是同一个维度。

因此，复制慢可能表现为分析查询变慢，而不是错误结果。要同时观察复制进度、存储延迟、网络和查询超时，不能只看 TiFlash 进程在线。

## 3. 部署节点后还要建立表副本

TiFlash 节点存在，不代表所有表自动有列式副本。在已部署 TiFlash 的隔离集群中，可以对前文学习表执行：

```sql
ALTER TABLE learning_tidb.accounts SET TIFLASH REPLICA 1;
SELECT TABLE_SCHEMA, TABLE_NAME, REPLICA_COUNT, AVAILABLE, PROGRESS
FROM information_schema.tiflash_replica
WHERE TABLE_SCHEMA = 'learning_tidb';
```

`AVAILABLE` 与 `PROGRESS` 用于判断相应副本状态。创建副本会复制数据并消耗带宽、存储和计算，生产操作前要预算容量，不能对所有大表无差别开启。

```sql
EXPLAIN
SELECT /*+ READ_FROM_STORAGE(TIFLASH[a]) */ tenant_id, SUM(balance)
FROM learning_tidb.accounts AS a
GROUP BY tenant_id;
```

Hint 用于观察和验证候选路径，仍需检查计划和告警。前文只有三行的小表无法证明列存吞吐收益；没有 TiFlash 副本时也不能把这条命令作为默认成功的学习步骤。[副本与读取](https://docs.pingcap.com/tidb/stable/tiflash-overview/)

## 4. MPP 把什么并行化

MPP 将查询划分成多个执行片段，在多个节点上并行扫描、连接和聚合，Exchange 负责在片段之间传递数据。广播小表、按连接键重新分布数据和局部聚合，会产生不同网络成本。[MPP 计划](https://docs.pingcap.com/tidb/stable/explain-mpp/)

如果某个连接键占了绝大多数行，即使任务数量很多，少数执行片段仍可能承担大部分工作。并行度增加也可能放大内存和网络，解决倾斜不能只靠继续开线程。

分析时先看扫描多少数据、过滤能否下推、连接输入大小、Exchange 数据量、各任务耗时与内存，再决定是改 SQL、统计信息、资源还是布局。

## 5. HTAP 需要哪些资源隔离

TiFlash 计算可以与 TiKV 事务计算分开，但初次建副本、持续复制、网络和底层存储仍有成本。一次大规模分析也可能消耗 TiDB SQL 层、共享入口和客户端连接。

按用户或工作负载限制分析并发、资源和超时，分别监控事务 P99 与分析吞吐。不要为了让报表更快，把所有查询强制到 TiFlash，或以牺牲在线事务延迟换取一次压测成绩。

## 6. 理解检查与答案

**问题：TiFlash 异步复制，是否意味着所有查询只能接受最终一致？**

答案：不是。正常一致快照读取需要校验复制进度满足读时间戳，落后可能带来等待或失败，而不是随意返回旧数据。

**问题：为什么装了 TiFlash，表仍走 TiKV？**

答案：可能未建立或未完成副本，算子不支持下推，或优化器判断行存更便宜。应看副本状态、统计信息和执行计划。

**问题：MPP 节点都在线，为什么仍只有少数节点忙？**

答案：数据与连接键可能倾斜，执行片段的工作量不同，还可能受扫描布局与网络交换限制；在线不代表负载均衡。
