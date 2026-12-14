---
title: "ShardingSphere JDBC、Proxy 与一条 SQL 的执行路径"
sidebar_label: "01. ShardingSphere JDBC、Proxy 与一条 SQL 的执行路径"
sidebar_position: 1
description: "沿参数化查询追踪协议入口、解析绑定、路由改写、连接执行和结果归并，区分应用计算、代理开销与后端数据库等待。"
tags: [ShardingSphere, JDBC, Proxy, SQL, 架构, 源码]
---

# ShardingSphere JDBC、Proxy 与一条 SQL 的执行路径

把 SQL 分发给数据库，并不是将 SQL 字符串替换几个表名。框架必须知道表、列、参数、分片规则和事务上下文，还要把多个后端结果恢复成应用期望的逻辑结果。

## 1. JDBC 与 Proxy 的部署边界

| 维度 | ShardingSphere-JDBC | ShardingSphere-Proxy |
| --- | --- | --- |
| 运行位置 | Java 应用进程中的依赖 | 独立计算/代理进程 |
| 应用接入 | JDBC Driver/DataSource | 兼容的数据库协议客户端 |
| 框架 CPU/堆内存 | 计入各个应用实例 | 计入 Proxy 节点 |
| 后端连接池 | 随应用实例分布 | 随 Proxy 节点分布 |
| 发布影响 | 与应用依赖升级关联 | 与 Proxy 升级、入口和会话排空关联 |

JDBC 少一层远程代理并不代表端到端必然更快；Proxy 集中治理也不代表连接会自动复用到最少。SQL 扇出、结果大小、实例数和后端等待可能更重要。官方入口：[JDBC](https://shardingsphere.apache.org/document/5.5.3/en/quick-start/shardingsphere-jdbc-quick-start/)、[Proxy](https://shardingsphere.apache.org/document/5.5.3/en/quick-start/shardingsphere-proxy-quick-start/)。

## 2. 跟随一条参数化查询

教学规则约定：两个存储单元 `ds_0/ds_1`，每个单元两张订单物理表；库按 `user_id % 2`，表按 `order_id % 2`。

```sql
SELECT order_id, amount
FROM t_order
WHERE user_id = ? AND order_id = ?;
```

参数为 `user_id=11, order_id=1003`。逻辑 SQL 只看到 `t_order`，计算后应定位到 `ds_1.t_order_1`。`ds_1` 是配置中的存储单元名，不一定就是实际 MySQL schema 名。

## 3. 解析与绑定：先确定 SQL 在说什么

解析器识别查询类型、表、条件、投影等结构；绑定阶段借助数据库元数据识别列和表的含义。参数化查询的具体数值则在执行时参与路由，不能仅凭带问号的 SQL 文本决定最终目标。

解析失败和后端 MySQL 语法失败是两层错误。框架不支持的语法可能还未发送给后端；因此“直接连 MySQL 能执行”只是兼容性线索，不是证明入口没有问题。

## 4. 路由：输出的是执行目标集合

本例产生一个目标；去掉 `user_id` 可能无法缩小数据库集合，去掉全部分片条件则可能扩大到所有配置节点。具体行为还取决于审计规则和算法支持，不能一概断言“缺键一定广播”。

路由依赖规则版本、元数据、参数和上下文。线上误路由应保存脱敏逻辑 SQL、参数类型、规则版本与实际目标，而不是只保存慢查询总时长。

## 5. 改写：为什么物理 SQL 不完全一样

```text
逻辑表：t_order
物理表：t_order_1

必要时还可能改写：分页范围、派生聚合列、生成键或其他规则相关片段
```

本例可以得到类似如下物理 SQL，格式化和引号可能不同：

```sql
SELECT order_id, amount
FROM t_order_1
WHERE user_id = 11 AND order_id = 1003;
```

只判断物理表名正确还不够，要同时核对参数顺序、改写投影和结果归并。SQL 日志可能包含业务敏感值，不宜无限期开启全量明文记录。

## 6. 执行：获取连接也会耗时

```text
等待计算线程/任务执行
→ 从相应存储单元的池取得连接
→ 按事务上下文执行物理 SQL
→ 等待后端锁、CPU、I/O 和网络
→ 接收结果
```

多个目标能否并发、占用多少连接，受执行策略、事务、连接模式和配置影响。一个逻辑连接不一定只消耗一个后端连接，也不应把执行线程数直接设成数据库 `max_connections`。

## 7. 归并：快的数据库也会被慢分片拖住

单目标查询通常不需要复杂的跨节点归并；多目标查询则可能合并排序、分页或聚合中间状态。对于需要所有分片结果的查询，总延迟常受最慢分片和归并开销影响，不是各库平均耗时。

例如各库的局部平均值不能直接再取平均，必须携带足够的计数和总和信息。框架可能使用流式或内存归并等策略，具体由 SQL 和执行计划决定；不能把大规模全局查询当成普通点查估算内存。

## 8. 从源码目录定位职责

阅读 [5.5.3 源码树](https://github.com/apache/shardingsphere/tree/5.5.3)时，可先按职责搜索，而不是从一个文件一路跳到底：

| 目录族 | 重点关注 |
| --- | --- |
| `jdbc/`、`proxy/` | 不同入口怎样构造连接、请求和会话上下文 |
| `parser/`、`infra/` | SQL 结构、元数据、执行与归并的公共抽象 |
| `features/sharding/` | 分片规则、路由与改写相关实现 |
| `kernel/`、`mode/` | 内核能力协作、配置与治理模式 |

类名和封装会随版本变化。先沿官方 [Parse/Route/Rewrite/Execute/Merger 原理入口](https://shardingsphere.apache.org/document/5.5.3/en/reference/sharding/)对照断点或调用关系，再查具体实现。

## 9. 用阶段解释一次慢请求

如果后端 SQL 只执行 5 ms，但入口请求花 300 ms，需要继续查框架排队、后端连接获取、其他分片、结果传输与归并。反过来，入口 CPU 很低但一个分片锁等待 2 s，也不能先提高 Proxy CPU 配额。

应对齐同一请求、同一时间和同一规则版本，分别记录排队、连接、各目标执行与返回大小。单靠“数据库平均延迟”不能完成归因。

## 10. 自检与解答

**问：同一条带问号 SQL 是否总是路由到同一个分片？**

答：不是。执行参数、规则和上下文共同决定路由，改变 user_id 或 order_id 可能改变库或表。

**问：每个 MySQL 的平均耗时都低，能否排除数据库层？**

答：不能。应检查该请求实际命中的最慢目标、尾延迟、连接等待和锁链；整体平均可能掩盖单个热点分片。

## 11. 延伸阅读

- [配置与最小模型](./02-依赖配置与最小分片模型.md)
- [ShardingSphere 架构](https://shardingsphere.apache.org/document/5.5.3/en/reference/architecture/)
