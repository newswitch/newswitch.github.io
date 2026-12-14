# 训练维护与恢复的局部契约

对应 `docs/ai-systems/training/job-lifecycle/`。

```bash
node --test examples/ai-systems/training-lifecycle-contracts/restore.test.mjs
```

17 项标准库内存测试检查合成 manifest、分片身份/步骤、提交状态、跨 world size 计划输入及维护预算。不读取真实 Checkpoint，不计算或验证文件哈希，不启动训练、GPU、调度器或集群，也不执行故障注入。

`verified`、`validated` 都是外部证据的教学输入，不是本模块实际完成的校验。一个目标 world size 与计划字段匹配，不证明具体框架可以重分片。真实 DCP 分片也不要求每 Rank 恰好一个文件；预期集合由实际保存格式决定。
