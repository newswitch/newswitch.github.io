---
title: "Page、Heap Tuple、TOAST、FSM 与 Visibility Map"
sidebar_label: "06. Page、Heap Tuple、TOAST、FSM 与 Visibility Map"
sidebar_position: 6
description: "从页面和行版本理解 PostgreSQL 表文件、宽字段、空闲空间与 Index-Only Scan。"
tags: [PostgreSQL, Page, Heap, TOAST, Visibility Map]
---

# Page、Heap Tuple、TOAST、FSM 与 Visibility Map

PostgreSQL Heap 表由固定大小页面组成。页面含 header、line pointers、tuple 和空闲区；索引通常保存 TID（block, offset）指向 Heap tuple。

```text
relation file → blocks/pages → line pointer → heap tuple
```

Tuple header 保存 xmin/xmax、状态位、null bitmap 等 MVCC 信息，所以一行占用大于业务字段总和。

## 1. TOAST {/* #toast */}

超大变长字段可压缩并移出主表到 TOAST 表。查询不读取该列时可避免解压/外部读取；频繁读取大 JSON/文本会带来额外随机 I/O、CPU 和网络。更新宽字段也可能制造新 TOAST value。

## 2. FSM 与 VM {/* #fsm-与-vm */}

- Free Space Map 记录页面可用空间，帮助 INSERT/UPDATE 找位置；
- Visibility Map 标记页面 all-visible/all-frozen，帮助 VACUUM 和 Index-Only Scan；
- VM 不是业务数据副本，崩溃后可由数据库维护。

Index-Only Scan 仍可能访问 Heap：若 VM 未标记 all-visible，需要检查可见性。频繁更新的表即使索引覆盖，也未必获得纯索引扫描。

## 3. HOT Update {/* #hot-update */}

更新不改变普通索引所引用列、且原页有足够空间时可形成 HOT 链，减少索引写放大。PostgreSQL 18 对汇总型索引有例外，内核中的 BRIN 属于这一类，其摘要仍可能要更新，不能概括为“任何索引列变化都绝无 HOT”。Fillfactor 留空间可提高 HOT 机会，但增加表大小，需按更新模式测量。[HOT 条件](https://www.postgresql.org/docs/18/storage-hot.html)

## 4. 观察 {/* #观察 */}

使用 `pageinspect` 等扩展只在受控环境研究页面；生产优先 `pg_stat_*`、`pg_relation_size`、dead tuple 和 buffer 指标。不要手工修改 relation 文件。

## 5. 从页证据理解膨胀和 Index-only Scan {/* #从页证据理解膨胀和-index-only-scan */}

在实验库安装 `pageinspect`、`pgstattuple`，插入并反复更新一批行，比较 VACUUM 前后 heap tuple、dead tuple、FSM/VM 和执行计划：

```sql
CREATE EXTENSION IF NOT EXISTS pageinspect;
CREATE EXTENSION IF NOT EXISTS pgstattuple;
CREATE EXTENSION IF NOT EXISTS pg_visibility;
SELECT * FROM pgstattuple('public.heap_lab');
SELECT blkno, all_visible, all_frozen FROM pg_visibility_map('public.heap_lab') LIMIT 20;
EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM heap_lab WHERE id BETWEEN 1 AND 100;
```

扩展函数可能读取底层页并需要高权限，只在受控环境使用。HOT update 的索引引用和空间边界见上节；TOAST 只处理可变长大值，不会让宽行没有代价。VM 的 all-visible 位让 index-only scan 少访问 heap，VACUUM/写入会改变它。

膨胀治理先找长事务、autovacuum 进度、更新模式和 fillfactor，再决定 VACUUM、repack 或重建。直接 `VACUUM FULL` 会持有强锁并需要额外磁盘，不是默认修复。

## 6. 验收题 {/* #验收题 */}

- 索引为何通常还要回 Heap？
- TOAST 对宽列查询有何影响？
- VM 如何帮助 Index-Only Scan？
- Fillfactor 与 HOT 的权衡是什么？

参考答案：

1. 索引主要提供键与 TID，普通扫描仍需到 Heap 获取其他列并判断行版本；物理位置不是可见性证明。
2. TOAST 把部分大值压缩或移到外部，避免每次都塞进主行；读取这些值仍有额外 I/O/解压/传输，更新也有版本成本。
3. 覆盖所需列的索引结合页面 all-visible 标记，可省去部分 Heap 可见性检查；页面频繁修改时仍会出现 Heap Fetches。
4. 较低 Fillfactor 为同页新版本留空间，提高 HOT 机会并减少索引维护，但扩大表和扫描工作集，须按更新模式比较。

## 7. 参考资料 {/* #参考资料 */}

- [Database page layout](https://www.postgresql.org/docs/18/storage-page-layout.html)
- [TOAST](https://www.postgresql.org/docs/18/storage-toast.html)
