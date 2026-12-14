# 告警通知离线契约

对应 `docs/sre/observability/alert-notifications/`。Python 3.11+，仅使用标准库，不安装包、不读环境变量、不含真实凭据、不发送网络请求。

```bash
python -B -m unittest discover -s examples/observability/notification-contract -p "test_*.py" -v
```

从仓库根目录运行。测试使用合成 v4 Webhook 载荷，涵盖混合状态、截断、输入限制、UTF-8 预算、提及控制、两种消息体、短时重复识别、签名与返回码分类。Node 专题检查另用 `crypto` 独立核对签名值。

`render_text` 的 firing/resolved 计数只覆盖当前数组，`truncated` 提醒存在未包含告警。它不生成接收端认证，不实现 HTTP 大小限制、不可信代理验证、持久 Outbox、Worker、限流、重试调度、租约或人工确认。

`snapshot_key` 忽略 Annotation，必须配合短时 TTL；不能永久去重，否则定期提醒和文案更新可能丢失。`classify_response` 只分类，不发送、不自动重试，平台业务码的可重试白名单需要明确确认。

`dingtalk_signature` 返回未 URL 编码的 Base64，调用方应编码一次；示例不返回或打印含 Token 的 URL。正式发送前需在授权测试群验证实际平台契约与当前限制，不能把这些离线测试称为机器人接口兼容认证。
