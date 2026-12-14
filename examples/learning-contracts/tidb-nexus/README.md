# TiDB 与 Nexus 有限教学契约

```bash
node --test examples/learning-contracts/tidb-nexus/models.test.mjs
```

纯 Node 标准库、内存和仓库合成数据，共 15 项测试；不访问数据库、制品仓库、对象存储或网络。

- MVCC 只选择不晚于读时间的已提交示例版本，不模拟锁、事务自身写入、GC 或真实 TiKV 协议。
- PITR 只检查合成区间是否连续，不解码 TSO，也不读取 BR 文件或证明备份有效。
- Maven 只生成本组的 Release 资产路径，不实现依赖解析、Snapshot 元数据或完整 Maven 校验。
- Nexus 只比较恢复登记字段，不校验备份字节、一致点或真实恢复结果；示例默认明确 `restore_verified=false`。

这些测试用于复核文章推理，不是产品兼容认证或生产验收。
