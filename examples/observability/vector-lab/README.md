# Vector 配置学习样例

`vector.yaml` 只使用 stdin 和 console，正常事件写标准输出，错误事件写标准错误；不读取生产日志、不联系后端。它针对标准日志事件的 `.message` 字段。

在独立安装的目标正式版 Vector 中执行：

```bash
vector --version
vector validate --no-environment vector.yaml
vector test vector.yaml
printf '%s\n' '{"event_id":"order-42","status":"200"}' | vector --config vector.yaml
```

期望正常事件的 `event.status` 为整数 200，原始消息保存在 `event.original`；非法 JSON 保留在坏数据出口。本仓库的离线检查只解析 YAML、校对文章片段和教学算术，不替代 Vector 原生编译、规则测试、持久队列与外部后端验收。
