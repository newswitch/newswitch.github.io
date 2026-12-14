---
title: "OpenSearch DSL、聚合、Mapping、ISM 与写入别名"
sidebar_label: "03. OpenSearch DSL、聚合、Mapping、ISM 与写入别名"
sidebar_position: 3
description: "用有限订单查询说明 text/keyword、filter/query、聚合和分页，解释生命周期状态机与原子别名切换。"
tags: [OpenSearch, 搜索, 运维]
---

# OpenSearch DSL、聚合、Mapping、ISM 与写入别名

## 1. 字段与访问模式

text 供相应分词检索，keyword 供精确匹配、排序或聚合等需求；日期、数值、嵌套对象也需正确 Mapping。动态 Mapping 方便接入，但错误类型可能无法原地任意改正，需要新索引和受控重建。

索引设计先写真实过滤、排序、时间范围与聚合，不为每个输入字段默认建无限映射。[字段类型](https://docs.opensearch.org/latest/field-types/)。

## 2. 查询示例

```http
GET /learning-orders/_search
```

请求体：

```json
{
  "size": 20,
  "query": {"bool": {"filter": [
    {"term": {"tenant_id": 7}},
    {"range": {"created_at": {"gte": "2026-12-01T00:00:00Z"}}}
  ]}},
  "sort": [{"created_at": "desc"}]
}
```

filter 用于不需要相关性计分的条件；term 不等于中文分词的 match。排序字段与 Mapping 必须匹配，实际返回不保证只由这份示例请求决定。[Query DSL](https://docs.opensearch.org/latest/query-dsl/)。

## 3. 分页与聚合

深 from/size 分页可能放大每分片工作量，长分页可考虑稳定排序和受支持的 search_after/PIT 等机制；并发更新下不稳定排序会造成遗漏/重复。

高基数 terms、嵌套聚合和大结果可能耗内存，返回 10 个桶不代表只处理 10 个值。解释计划/Profiling 本身有开销，限环境和查询范围。

## 4. ISM 生命周期

Index State Management 按状态、动作和转换条件管理索引生命周期。Rollover、迁移、只读与删除不是同一动作，时间/容量条件也不等于业务保留约束。

策略已挂上不代表每一步已经成功；观察当前状态、失败和重试。删除状态会移除数据，必须确认保留和快照，不作为“清理学习索引”的无风险步骤。[ISM](https://docs.opensearch.org/latest/im-plugin/ism/index/)。

## 5. 别名与重建

新索引写入/回填、校验、增量追平与 Alias 切换应协同。原子别名更新只改变路由，不自动补齐重建期间的写入，也不自动让所有客户端缓存失效。保留旧索引和回退窗口，但旧/新数据差异需要对账。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：term 查询没有搜到中文句子，是否说明索引坏了？**

答：不一定，text 字段经过分词，精确 term 与 match 语义不同，应检查 Mapping、Analyzer 和查询目标。

**问：Alias 切换是原子的，是否就保证重建不丢写入？**

答：不能，回填、增量同步和切换时间的写入仍需单独协调，路由原子性不等于数据复制完整。
