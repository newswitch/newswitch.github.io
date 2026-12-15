---
title: "Canal、Maxwell、MySQL Binlog、位点、事件格式与数据路径"
sidebar_label: "01. Binlog 与事件路径"
sidebar_position: 1
description: "跟踪 MySQL 事务从 Binlog 到 Canal/Maxwell 消息的路径，理解位点、Schema 与删除语义。"
tags: [Canal, Maxwell, Binlog, CDC]
---

# Canal、Maxwell、MySQL Binlog、位点、事件格式与数据路径

## 1. 共同原理

```text
MySQL事务COMMIT
→ ROW格式Binlog
→ Canal/Maxwell以Replica协议注册server_id
→ 读取Rotate/Format/TableMap/Rows/Query Event
→ 结合表元数据解码列
→ 转换为JSON/内部Entry
→ Kafka/RocketMQ/客户端
→ 下游幂等落地
```

`TableMapEvent` 把表 ID 与列布局关联；Rows Event 主要是值，不总带完整列名。因此工具必须维护 Schema 元数据，DDL 处理失败会影响后续行解码。

## 2. 位点

file/position 指向具体 Binlog 文件位置；GTID 表示事务集合，更适合在具有一致事务历史的副本间切换。位点状态和 Schema 元数据必须一起保护。日志保留小于最长停机时间时，工具即使保存位点也无法续读。

## 3. 事件差异

Canal Entry 通常包含 Header、EventType、RowData 的 before/after columns；Maxwell 默认输出更直接的 JSON，例如 database、table、type、ts、data、old。消费者不能把两种格式当作相同契约，尤其要测试：

- UPDATE 中未变化字段是否完整；
- DELETE 的主键和旧值；
- 无主键表如何生成消息 Key；
- DDL 是否独立输出、下游是否消费；
- DECIMAL、BIT、JSON、时间和二进制编码；
- 事务 ID、顺序和重复事件信息。

## 4. Canal 模型

一个 Canal Instance 对应一组 MySQL 源、过滤和位点；Canal Server 可承载多个 Instance。客户端使用 `get`/`getWithoutAck`、`ack`、`rollback` 形成消费确认边界；MQ 模式由 Server 推送到 Kafka/RocketMQ。

## 5. Maxwell 模型

Maxwell 以较少组件完成 Binlog→JSON Producer，并使用自己的元数据库保存 Schema 和 Position。轻量不等于无状态：生产迁移和恢复仍要保护这些表。

### 5.1 用一次 UPDATE 理解旧值、位点与重复

假设订单 7 从 `status=created, amount=100` 更新为 `status=paid, amount=100`。Maxwell 的 `data` 通常表达新行，`old` 只包含变化字段的旧值；不能把缺少 `old.amount` 当成 amount 原来是 NULL。Canal 的列信息还需区分值、是否为 NULL、是否更新等标志，不能用一套 JSON 路径解析两种协议。[Maxwell 事件格式](https://maxwells-daemon.io/dataformat/)。

若消息已发送而位点持久化前进程退出，重启可能再次发送相同源变更。消费者应以可稳定标识变更的源事务/行事件信息去重，或用业务版本防旧事件覆盖新状态；只以 `order_id` 永久去重会把之后合法更新也丢掉。多行事务需要能区分同一事务内的多条变更，GTID 本身不一定是逐行唯一键。

位点保存解决“从哪继续读”，不能独自解决“目标是否已经生效”。同样，记录了位点也无法读取已被清理的 Binlog；此时需有可读日志备份或重新建立基线，而不是无限重试原位置。

## 6. 正确性实验

快照/基线由谁提供要单独明确；执行大事务、主键更新、DDL、删除、进程强杀和主从切换；按主键最终状态、事务水位和消息数对账。消费者默认至少一次并实现幂等。

参考：[Canal Admin Guide](https://github.com/alibaba/canal/wiki/AdminGuide)、[Maxwell Data Format](https://maxwells-daemon.io/dataformat/)。
