# 异步业务 SLI 的有限教学契约

对应 `docs/sre/reliability/business-sli/`。只演示已归一化输入下的操作身份、事件冲突、成熟时间和统计边界，不实现真实业务或厂商协议。

```bash
node --test examples/observability/business-sli/contracts.test.mjs
```

27 项 Node 标准库内存测试不访问网络、数据库、模型或指标系统，不执行 SQL、支付、回调、退款或压测。时间输入为毫秒整数；`trusted`、来源、业务版本和 `payloadHash` 均为合成前提，不验证签名/哈希，也不实现完整业务状态机和全局事件存储。示例只比较同一操作的指定权威来源，其他来源的对账由真实系统负责。

`cohort-example.sql` 是正文同一份 PostgreSQL 18 VALUES 查询，预期 valid=4、good=2、bad=1、unknown=1，区间50%～75%、覆盖75%。仓库静态检查只比对 SQL 文本与有限样本，不认证 PostgreSQL 实际执行、并发、索引或业务主库安全。

`business-sli.rules.yaml` 和 `business-sli.test.yaml` 可在独立的正式版 Prometheus 工具环境中使用 `promtool check rules`、`promtool test rules` 验证。这里的通用 Node 检查仅解析 YAML、核对字段与算术，不等同于运行 PromQL 引擎、完整规则测试或实际抓取验收。

指标假设单一权威导出或互不重叠的分片；Gauge窗口来自同代快照，重复副本需另行治理。人口集合是否完整、真实授权、跨时钟准确性、持久化/恢复与端到端Exactly Once都不由内存测试证明。
