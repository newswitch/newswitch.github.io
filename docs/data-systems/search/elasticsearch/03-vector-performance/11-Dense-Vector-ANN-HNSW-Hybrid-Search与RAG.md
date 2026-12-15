---
title: "Dense Vector、ANN、HNSW、Hybrid Search 与 RAG"
sidebar_label: "11. Dense Vector、ANN、HNSW、Hybrid Search 与 RAG"
sidebar_position: 11
description: "理解 Elasticsearch 向量索引、ANN、混合召回、重排和 RAG 质量成本。"
tags: [Elasticsearch, Vector, HNSW, Hybrid Search, RAG]
---

# Dense Vector、ANN、HNSW、Hybrid Search 与 RAG

写入链路：文档切分 → Embedding 模型 → dense vector + metadata → HNSW/向量索引。查询链路：同版本模型生成 query vector → ANN Top-K → 关键词/过滤混合 → rerank → LLM。

## 1. HNSW 权衡 {/* #hnsw-权衡 */}

构图参数影响索引时间/内存/召回，查询候选参数影响 Recall 与延迟。向量存储和图结构可能显著增加内存/磁盘；量化降低成本但引入误差。参数名称随版本变化，以 mapping/API 为准。

## 2. Hybrid {/* #hybrid */}

BM25 擅长精确术语，Vector 擅长语义。可分别检索再用 RRF 等融合，或在单请求组合。两路 score 尺度不同，不应直接随意相加；使用标注集评估 Recall@K/NDCG 和最终答案正确率。

## 3. Filter {/* #filter */}

租户、ACL、时间和类型过滤必须进入检索路径。高选择性过滤会改变 ANN 候选需求；先向量检索后在应用丢弃无权结果既有泄露风险又会返回不足。

## 4. RAG 边界 {/* #rag-边界 */}

搜索相关不等于答案正确。记录 chunk/version/model/query/候选/重排和引用；无相关文档时允许拒答。更换 Embedding 需新索引回填和双读评测。

## 5. 可重复的召回实验 {/* #可重复的召回实验 */}

实验必须固定 embedding 模型、模型版本、维度、归一化方式和距离度量。用一小份数据执行精确检索建立 ground truth，再比较 HNSW 的 Recall@K、P95 和索引大小；只看查询耗时无法判断结果质量。

下面三维向量仅用于展示请求结构，前提是测试索引的 `embedding` 已映射为相同维度的 dense_vector、`tenant` 支持精确过滤。真实模型应使用自身维度和一致模型生成的向量，不能把任意三个数直接用于生产索引。[kNN 前置条件](https://www.elastic.co/docs/solutions/search/vector/knn)

```http
GET rag_docs/_search
{
  "knn": {"field":"embedding","query_vector":[0.1,0.2,0.3],"k":10,"num_candidates":100,"filter":{"term":{"tenant":"a"}}},
  "_source":["doc_id","chunk","tenant"]
}
```

逐步改变 `num_candidates`，画出 recall/latency 曲线。过滤条件必须进入向量查询并做租户越权测试；检索后还要验证 chunk、去重、rerank、引用和答案质量。模型升级不能直接复用旧向量，应新建字段/索引完成双写、回填、对比和切换。

## 6. 验收题 {/* #验收题 */}

- HNSW 搜索参数怎样交换 Recall 与 P99？
- BM25 与向量为什么需要融合而非简单相加？
- ACL Filter 为什么不能放在应用后处理？
- 模型升级为何通常要重建向量？

参考答案：

1. 搜索更多候选通常提高找回真实近邻的机会，但增加计算、内存访问和尾延迟，需固定数据/过滤下比较 Recall@K 与 P99，不保证单调获得足够收益。
2. 两路得分的范围和含义不同，未经校准相加会由某一路支配；RRF 等按排名融合或受评估的分数归一化更有明确依据。
3. 不应仅靠后处理：无权候选可能进入日志/Rerank/LLM，还会挤占有权候选名额。权限应在可信检索执行点约束，并验证所有入口。
4. 新模型的向量空间、维度或归一化语义可能改变，旧文档与新查询向量不能假设可比较；需版本化重建并评测切换。

## 7. 参考资料 {/* #参考资料 */}

- [Vector search](https://www.elastic.co/docs/solutions/search/vector)
- [kNN search](https://www.elastic.co/docs/solutions/search/vector/knn)
