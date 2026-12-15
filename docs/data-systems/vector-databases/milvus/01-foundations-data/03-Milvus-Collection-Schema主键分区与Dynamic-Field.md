---
title: "Collection、Schema、Primary Key、Partition 与 Dynamic Field"
sidebar_label: "03. Collection、Schema、Primary Key、Partition 与 Dynamic Field"
sidebar_position: 3
description: "设计 Milvus Collection、向量/标量字段、主键、分区和租户边界。"
tags: [Milvus, Collection, Schema, Partition]
---

# Collection、Schema、Primary Key、Partition 与 Dynamic Field

Collection 是 Schema、索引和数据生命周期的主要边界。写入前固定：Embedding 版本、维度、metric、主键、标量过滤字段、租户和保留策略。

## 1. 字段 {/* #字段 */}

```text
primary key: Int64 or VarChar（手动/自动 ID）
vector: dense/sparse/binary according to model
scalar: tenant, time, type, ACL, version
dynamic field: unmodeled JSON-like fields（谨慎）
```

主键用于 get/delete/upsert 并为业务幂等提供稳定身份，但不能把普通重复 Insert 当成关系数据库 UNIQUE 冲突拒绝。若上游已有业务 ID，保存稳定 ID，并明确 Insert/Upsert、版本和乱序处理；自动 ID 需另存业务唯一键并处理重复。

## 2. Partition {/* #partition */}

Partition 可减少特定查询范围和管理数据，但过多分区增加 metadata、加载和调度成本。租户隔离可选独立 Collection、Partition Key 或标量过滤：

| 方式 | 隔离 | 规模风险 |
| --- | --- | --- |
| Collection/tenant | 强 | Collection 爆炸 |
| Partition/tenant | 中 | Partition 爆炸 |
| shared + tenant filter | 逻辑 | 必须强制 ACL filter |

## 3. Dynamic Field {/* #dynamic-field */}

适合低频、演进中的元数据，不等于不用 Schema。高频过滤字段应显式类型化；动态键无界会增加存储、过滤复杂度和治理风险。

## 4. 版本化 {/* #版本化 */}

模型/维度/metric 或不可兼容 Schema 变化时新建 Collection，离线回填、双读评测、Alias/应用路由切换，再保留回滚窗口。

## 5. 版本边界与 Schema 实验 {/* #版本边界与-schema-实验 */}

本文实验以 Milvus 3.0/PyMilvus 3.x 为基线。3.0 支持在线字段演进等新能力，但生产变更仍要先核对服务端、SDK 和备份工具的兼容矩阵；不要把 2.x 示例无条件复制到 3.0。

```python
from pymilvus import MilvusClient, DataType
c = MilvusClient(uri="http://localhost:19530", token="root:Milvus")
s = c.create_schema(auto_id=False, enable_dynamic_field=False)
s.add_field("id", DataType.INT64, is_primary=True)
s.add_field("tenant", DataType.VARCHAR, max_length=32)
s.add_field("embedding", DataType.FLOAT_VECTOR, dim=4)
c.create_collection("schema_lab", schema=s)
print(c.describe_collection("schema_lab"))
```

分别测试维度错误、超长字符串、重复主键和未知字段，保存服务端返回。主键、维度、距离度量、Embedding 版本、分区键与租户边界属于数据契约；dynamic field 适合低频可选元数据，不应成为逃避 Schema 治理的 JSON 垃圾桶。

## 6. 验收题 {/* #验收题 */}

- 主键如何支持幂等写入？
- 每租户一个 Partition 为什么不可无限扩展？
- Dynamic Field 何时应转为显式字段？
- 模型换维度为何需要新 Collection？

参考答案：

1. 稳定主键让重试指向同一业务对象，但真正幂等还依赖操作类型、版本和去重协议；重复 Insert 不会仅因有主键就自动获得唯一约束语义。
2. 分区有元数据、加载和调度成本，租户无界增长会放大管理与查询开销，应选择受控分区键或其他模型。
3. 字段成为稳定高频过滤、类型约束或索引对象时，应显式建模并版本化迁移。
4. 向量维度和语义属于契约，新维度不能与旧索引直接比较；通常需要新 Collection/字段、回填并评测后切换。

## 7. 参考资料 {/* #参考资料 */}

- [Manage collections](https://milvus.io/docs/manage-collections.md)
- [Schema](https://milvus.io/docs/schema.md)
