---
title: "ShardingSphere DistSQL、指标、容量与故障排查"
sidebar_label: "07. ShardingSphere DistSQL、指标、容量与故障排查"
sidebar_position: 7
description: "用 Proxy 管理查询与 PREVIEW 定位路由，区分物理 EXPLAIN、框架和连接池等待，计算连接放大、扇出及 N-1 余量，并建立分层故障证据。"
tags: [ShardingSphere, DistSQL, PREVIEW, 连接池, 容量, 排障]
---

# ShardingSphere DistSQL、指标、容量与故障排查

ShardingSphere 的故障经常表现为“同样的 SQL 直连数据库正常，走入口就慢或查不到”。排查不能只在 Proxy 和数据库之间选一个背锅，需要先确认实际路由、规则、连接与数据位置。

## 1. 管理查询在哪里执行

DistSQL 是 ShardingSphere 的管理与诊断接口，不是物理 MySQL 原生命令。以下例子针对 **5.5.3 Proxy 管理连接**，应使用受限网络中的专用管理员账号；JDBC 并不自动提供一个相同的远程 Proxy 管理端口。

```sql
-- [R] 先选择逻辑库，再查看规则与目标
SHOW DATABASES;
USE sharding_db;
SHOW STORAGE UNITS;
SHOW SHARDING TABLE RULE t_order;
SHOW SHARDING TABLE NODES t_order;
SHOW SHARDING ALGORITHMS;
```

命令的作用对象不同：存储单元查询帮助核对后端连接定义，表规则查询展示逻辑规则，节点查询展示实际节点集合，算法查询检查被引用算法。结果可能包含基础设施信息，导出前应脱敏。

`SHOW SHARDING TABLE NODES t_order` 在本例中的教学结果是：

```text
name     | nodes
t_order  | ds_0.t_order_0, ds_0.t_order_1, ds_1.t_order_0, ds_1.t_order_1
```

这是缩小格式的示例，不能把它当作实际环境采样；字段依据 [节点查询](https://shardingsphere.apache.org/document/5.5.3/en/user-manual/shardingsphere-proxy/distsql/syntax/rql/rule-query/sharding/show-sharding-table-nodes/)。

## 2. PREVIEW 看路由，EXPLAIN 看后端计划

```sql
-- [R] 预览物理目标与改写，不执行这条业务查询
PREVIEW SELECT order_id, amount FROM t_order
WHERE user_id = 11 AND order_id = 1003;
```

沿系列规则，可得到类似结果：

```text
data_source_name | actual_sql
ds_1             | SELECT order_id, amount FROM t_order_1 WHERE user_id = 11 AND order_id = 1003
```

再去掉 user_id，可以比较数据库目标是否扩大。具体输出格式由版本与 SQL 决定；接口定义见 [PREVIEW SQL](https://shardingsphere.apache.org/document/5.5.3/en/user-manual/shardingsphere-proxy/distsql/syntax/rul/preview-sql/)。

PREVIEW 不能证明后端表存在、权限满足、复制追平或执行高效。要看物理索引和执行计划，应在已确认的后端库对改写 SQL 做 `EXPLAIN`：

```sql
-- [R] 在 ds_1 对应的物理 schema 上执行
EXPLAIN SELECT order_id, amount FROM t_order_1
WHERE user_id = 11 AND order_id = 1003;
```

不要把 `EXPLAIN ANALYZE` 一律当作不执行语句的查询；部分数据库的该命令会真正执行，需要另评估成本。

## 3. DistSQL 也有写操作

REGISTER/ALTER/UNREGISTER 存储单元、修改分片规则、导入配置、迁移切换等会改变状态。不要为了排障先执行“刷新一遍所有配置”或删除注册项。

只读采证应先取得逻辑库、规则版本、节点和算法，再与最后变更比较。导出完整配置可能含凭据，不能直接贴进公开问题。管理接口权限需独立于业务流量开放。[DistSQL 分类](https://shardingsphere.apache.org/document/5.5.3/en/user-manual/shardingsphere-proxy/distsql/)。

## 4. 指标按层拆开

| 层 | 重点指标或证据 | 不能得出的结论 |
| --- | --- | --- |
| 业务 | 成功率、P99、事务结果未知数 | HTTP 200 不一定代表业务正确 |
| 计算节点 | CPU、堆/GC、线程、队列、逻辑 SQL 延迟 | CPU 低不能排除连接等待 |
| 连接池 | 活跃、空闲、等待、超时及生命周期 | 总连接正常不代表每个存储单元都正常 |
| 路由与执行 | 目标数、物理 SQL、各目标耗时、返回行数 | 单个快分片不代表整个请求快 |
| 后端 | 锁、慢查询、复制、磁盘、连接与错误 | 全库均值可能掩盖热点 |
| 治理 | 连接状态、规则/元数据变更、节点身份 | 端口通不等于配置已经一致 |

ShardingSphere Agent 提供观测扩展，但导出的具体指标名、标签和插件取决于启用版本与配置，应从实际 `/metrics` 或采集端确认后写查询，不编造通用指标名。[Agent Metrics](https://shardingsphere.apache.org/document/5.5.3/en/user-manual/shardingsphere-agent/metrics/)。

## 5. 连接预算为何会放大

教学假设：十个 JDBC 应用实例，每实例对四个存储单元的连接池上限为二十。那么后端连接容量预算上界为：

```text
10 × 4 × 20 = 800
```

这不是声称启动即建立八百连接：实际还与 minimumIdle、惰性创建、业务路由和连接生命周期有关。若十个应用实例访问的是两台 Proxy，后端池主要随 Proxy 实例增长，不能再机械乘十个应用副本；但前端连接及会话资源仍需预算。

还要按**每个后端**计算，不仅看全局总和。一个热分片连接池耗尽，即使其他三个节点很闲，也可能导致所有关键请求排队。

## 6. 扇出和故障余量

1000 次逻辑请求每秒、每次平均访问四个目标时，教学物理请求量约为 4000 次每秒，实际需考虑合并、批处理与重试。缺少分片条件的发布可能在业务 QPS 不变时显著放大数据库压力。

用 Little 定律估算：某后端每秒处理 1000 个访问、平均占用连接 20 ms，平均在途访问约为 20。它不是“连接池设二十就足够”的结论，因为到达突发、长尾和事务持有时间需要额外余量。

两台 Proxy 平均各承担 50% 负载，失去一台后幸存节点承担约两倍流量；若此前每台资源已使用 70%，不能假定 N-1 仍安全。故障容量要同时看计算、连接和各后端瓶颈。

## 7. 五类典型问题

| 现象 | 证据与判断顺序 | 不宜先做的动作 |
| --- | --- | --- |
| 新数据查不到 | 请求参数→PREVIEW→实际数据位置→副本位点→规则版本 | 立即全局清缓存或改分片算法 |
| 直连快，入口慢 | 同一物理 SQL→连接等待→扇出→其他目标→归并 | 只增加 Proxy CPU |
| 发布后连接飙升 | 应用/Proxy 副本变化、池配置、读写组、路由放大 | 把所有池上限同步翻倍 |
| 部分 SQL 执行失败 | 入口解析错误与后端错误分层、元数据/驱动、支持限制 | 根据 MySQL 能执行就断定网络故障 |
| 切主后异常 | 旧主隔离、规则角色、旧连接、权限/只读与事务结果 | 反复重启所有组件 |

## 8. 一次慢请求的最小证据包

保存 UTC/本地偏移明确的时间、请求 ID、脱敏逻辑 SQL 和参数类型、计算节点和规则版本、PREVIEW/实际目标、各阶段耗时、池等待、后端锁和慢日志，以及最近变更。

临时 SQL 日志应限定时间、对象、授权和采样，结束后恢复；业务参数和配置秘密不进入公开记录。先用只读证据收敛问题，再考虑有回退条件的配置修改。

## 9. 自检与解答

**问：PREVIEW 只有一个目标，是否说明请求一定很快？**

答：不是。它只收敛了路由范围，目标仍可能存在锁、慢 SQL、连接等待和 I/O 瓶颈。

**问：应用实例翻倍，数据库连接是否一定翻倍？**

答：不一定。JDBC 内物理池和独立 Proxy 后端池的归属不同，还取决于实际配置和使用；应按进程、池和后端逐层计算。

**问：业务 QPS 没变，为什么 MySQL 压力变大？**

答：可能是单请求扇出、重试、返回行数或事务时长增加。应比较发布前后实际路由和物理请求，不只看逻辑 QPS。

## 10. 参考资料

- [SHOW STORAGE UNITS](https://shardingsphere.apache.org/document/5.5.3/en/user-manual/shardingsphere-proxy/distsql/syntax/rql/storage-unit-query/show-storage-units/)
- [MySQL EXPLAIN](https://dev.mysql.com/doc/refman/8.4/en/explain.html)
