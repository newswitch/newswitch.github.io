---
title: "SLS 索引、查询、SQL、告警与 CLI"
sidebar_label: "03. SLS 索引、查询、SQL、告警与 CLI"
sidebar_position: 3
description: "用结构化应用日志解释索引类型、搜索与 SQL、错误率和 P99、时间窗口、CLI 查询、结果完整性与告警通知。"
tags: [SLS, SQL, 索引, 告警, CLI, P99]
---

# SLS 索引、查询、SQL、告警与 CLI

SLS 的查询通常先筛选日志，再做 SQL 分析。正确结果依赖日志范围、字段类型、索引、时间窗口和完整性，不只是 SQL 没有报错。

## 1. 建立字段类型契约

沿用订单 API 日志，建议明确以下类型与单位：

| 字段 | 教学类型 | 用途 |
| --- | --- | --- |
| service/environment | text | 限定服务与环境 |
| status | long | HTTP 状态码计算 |
| duration_ms | double | 毫秒延迟分布 |
| trace_id/request_id | text | 关联记录，不默认用作看板维度 |
| path_template | text | 归一化接口，避免每个订单 ID 成为维度 |

全文索引和字段索引职责不同；字段参与 SQL 分析时需要对应设置。新建索引对历史数据的覆盖需要单独处理，详见 [创建索引](https://www.alibabacloud.com/help/en/sls/create-indexes)。

## 2. 搜索与 SQL 的两段语法

```sql
service:"order-api" AND environment:"learning"
| SELECT status, count(*) AS requests
  FROM log
  GROUP BY status
  ORDER BY requests DESC
  LIMIT 20
```

竖线前是搜索表达式，不是关系数据库 WHERE；后面才是 SQL 分析。上面的字段需要存在并有适当索引，控制台/API 的时间范围也应明确。[查询分析入门](https://www.alibabacloud.com/help/en/sls/quick-guide-to-query-and-analysis)。

教学结果可能是 200 对应 8 条、503 对应 2 条。它统计的是所选日志记录，不自动等于十次独立业务请求。

## 3. 错误率的分母必须一致

```sql
service:"order-api" AND environment:"learning"
| SELECT count(*) AS total,
         sum(CASE WHEN status >= 500 AND status < 600 THEN 1 ELSE 0 END) AS server_errors,
         100.0 * sum(CASE WHEN status >= 500 AND status < 600 THEN 1 ELSE 0 END)
         / nullif(count(*), 0) AS server_error_pct
  FROM log
```

若十条中两条为 503，则比例为 20%。这不是支付失败率，也没有将日志重复、客户端取消或采集丢失自动修正。没有请求时比例可能为空，告警应明确空数据、零流量与数据链断开的处理方式。

## 4. P99 与分组

```sql
service:"order-api" AND environment:"learning"
| SELECT path_template,
         count(*) AS samples,
         approx_percentile(duration_ms, 0.99) AS p99_ms
  FROM log
  GROUP BY path_template
  ORDER BY p99_ms DESC
  LIMIT 20
```

`approx_percentile` 是近似分位数函数，样本量、迟到与采样都会影响解释；不能把它称为逐条精确的业务承诺。[近似函数](https://help.aliyun.com/en/sls/approximate-functions)。

不要平均各机器的 P99 当作全局 P99。应在正确事件集合上聚合，或使用支持相应合并语义的分布数据。

## 5. 时间、迟到与查询完整性

时间选择器、日志时间与 SQL 里的时间条件可能共同影响范围。排查时记录带时区的起止时间，避免把迟到日志排除后认定业务没有发生。

程序查询还要检查结果状态、分页与行数限制。API 返回一部分结果或 `Incomplete` 时，不能当最终全量；应遵循目标接口的重试/分页机制，设置有限重试与超时。导出原始日志和 SQL 聚合结果的分页方式也不一定相同。

## 6. SLS CLI 的只读查询

先确认使用的是 `aliyunlog` 专用 CLI，不要把它和 Alibaba Cloud CLI 的所有子命令视为同一接口：

```bash
# [R] 本机帮助与版本
aliyunlog --version
aliyunlog --help

# [R] 使用已通过安全方式配置的身份；查询仍可能收费并返回敏感信息
aliyunlog log get_log_all \
  --project="sls-learning-project" \
  --logstore="app-access" \
  --from_time="2026-12-14 10:00:00+08:00" \
  --to_time="2026-12-14 10:05:00+08:00" \
  --query='service:"order-api"|SELECT status,count(*) AS requests FROM log GROUP BY status LIMIT 20' \
  --format-output=json
```

资源名和时间是占位教学条件。CLI 凭据来源、端点和 STS 刷新要按实际版本配置，不把 AccessKey 放入命令行。`get_log_all` 能帮助批量获取，但不意味着绕过全部服务端查询、扫描与导出限制。[命令参考](https://www.alibabacloud.com/help/en/sls/developer-reference/get-log-all)。

## 7. 从查询到告警

```text
调度周期 → 查询窗口 → 结果/完整性 → 条件与连续次数
→ 分组/抑制 → 通知策略 → 渠道接受 → 人员确认 → 恢复
```

三分钟窗口每分钟执行一次会重叠，不能把每次结果的计数相加当作总事件数。允许迟到时可适当后移窗口，但要权衡发现时间；告警查询本身失败也应被监控。

低流量接口可增加最小有效样本或同时观察绝对失败数，避免一次失败导致比例看板剧烈波动。通知进入 Webhook 不等于已有人确认，渠道限流与重试还需要独立证据。

## 8. 自检与解答

**问：两台机器的 P99 分别是 100 ms 和 900 ms，全局是否为 500 ms？**

答：不能这样计算。流量权重和延迟分布未知，平均局部分位数不产生全局分位数。

**问：查询返回空，是否就可以发“服务恢复”通知？**

答：不能直接判断。可能是无业务、采集断流、时间错位或索引问题，应把无数据状态与健康结果分开。

**问：get_log_all 是否意味着永远不会受到任何查询限制？**

答：不是。仍需遵守接口、SQL 结果、时间范围和配额限制，并检查完整性；工具名称不构成全量保证。

## 9. 参考资料

- [SLS 下载与导出](https://www.alibabacloud.com/help/en/sls/download-logs)
- [CLI 身份与端点配置](https://help.aliyun.com/en/sls/developer-reference/configure-log-service-cli)
