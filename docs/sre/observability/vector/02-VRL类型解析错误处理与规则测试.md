---
title: "VRL 类型、解析、错误处理与规则测试"
sidebar_label: "02. VRL 解析与规则测试"
sidebar_position: 2
description: "解释 VRL 事件字段、可失败函数、错误分流、JSON 与正则解析，以及 Vector 原生规则单元测试。"
tags: [Vector, VRL, 正则, 测试]
---

# VRL 类型、解析、错误处理与规则测试

VRL（Vector Remap Language）是面向单个事件的转换语言。`.` 表示当前事件，`.message` 是一个字段。程序中的局部变量只参与本次计算，不会自动成为输出字段；写入 `.status` 才会改变事件。

## 1. 解析不是字符串替换

下面两条输入在文本上都含有 `200`，语义不同：

```json
{"status":"200","message":"order accepted"}
```

```text
status=200 message=order accepted
```

第一条适合 JSON 解析；第二条需要约定分隔规则，或使用明确的正则。先确定格式再选解析器，不能把所有日志都塞进一个贪婪表达式。

JSON 中的 `"200"` 仍是字符串。若后端要求数值，必须进行类型转换，并决定空值、非法值和范围外数值的处理方式。VRL 的 [类型系统与函数参考](https://vector.dev/docs/reference/vrl/functions/)说明了不同函数的输入和返回类型。

## 2. 为什么函数后面有感叹号

`parse_json`、`to_int` 等可能失败。写 `parse_json!(...)` 表示解析失败时中止本次程序，而不是“忽略错误后继续”。不加 `!` 时，可以显式接收结果和错误，针对错误分支处理。

```vrl
raw = string!(.message)
parsed, err = parse_json(raw)
if err != null {
  .parse_ok = false
  .parse_reason = "invalid_json"
} else {
  .parsed = parsed
  .parse_ok = true
}
```

这段只处理 JSON 语法成功与否，尚未保证 `parsed` 是对象，也未保证包含业务必填字段。合法的 JSON 数组、数字和 `null` 同样需要单独判断。类型正确不等于业务正确。

## 3. 正常出口与坏数据出口

配套的 `examples/observability/vector-lab/vector.yaml` 使用严格对象解析：

```yaml
transforms:
  normalize:
    type: remap
    inputs: [input]
    drop_on_error: true
    drop_on_abort: true
    reroute_dropped: true
    source: |
      raw = string!(.message)
      parsed = object!(parse_json!(raw))
      .event = parsed
      .event.status = to_int!(.event.status)
      .event.original = raw
      .pipeline = "orders-v1"
      del(.message)
```

字段解析成功后形成 `.event.status` 整数；失败事件从 `normalize.dropped` 接出，不能只配置正常输出。具体错误元数据路径受日志命名空间等配置影响，消费方不要硬编码猜测。[Remap 文档](https://vector.dev/docs/reference/configuration/transforms/remap/)说明了三个错误开关的语义。

原始内容的保留要考虑敏感信息。这里的 `original` 便于学习和对账，生产应脱敏、访问隔离并设置短保留期；坏数据出口也可能成为凭据和个人信息的集中存储点。

## 4. 正则要限定输入语义

例如只解析明确约定的状态行：

```vrl
fields = parse_regex!(string!(.message), r'^status=(?P<status>[0-9]{3}) request_id=(?P<request_id>[A-Za-z0-9_-]{1,64})$')
.status = to_int!(fields.status)
.request_id = fields.request_id
```

`^`、`$` 限制整行，命名分组让字段来源明确。长度上限防止无限长的请求标识进入索引。VRL 使用的正则语法不应直接照搬 PCRE 的所有特性；不支持的环视或反向引用需要改变解析设计，而不是反复加转义。

日志输入长度、规则数量和标签基数仍会影响成本，不能因为一个引擎规避了某类回溯问题，就忽视超长文本和大量动态字段。结构化日志通常比继续堆叠解析表达式更可靠。

## 5. 时间和脱敏不要留给后端猜

时间应区分业务发生时间、采集时间和后端接受时间。解析一个没有时区的时间串时，必须明确时区；不能因采集节点在北京，就把所有来源都当作北京时间。迟到事件不应自动被误判为采集器停顿。

脱敏应针对字段而非只对整行做模糊替换：例如删除令牌字段，同时检查 `original`、异常堆栈和坏数据出口是否又保留了同一个值。把用户 ID 放到指标标签之前，还要评估基数；日志字段丰富不代表指标标签应该同样丰富。

## 6. 用原生单元测试固定规则

下面测试将事件直接注入 `normalize`，不需要真实读取文件或发送到后端：

```yaml
tests:
  - name: status_becomes_integer
    inputs:
      - insert_at: normalize
        type: log
        log_fields:
          message: '{"event_id":"order-42","status":"200"}'
    outputs:
      - extract_from: normalize
        conditions:
          - type: vrl
            source: |
              assert_eq!(.event.status, 200)
              assert_eq!(.event.event_id, "order-42")
```

完整配置还包含非法 JSON 的坏数据出口测试。在装有目标 Vector 版本的隔离环境执行：

```bash
vector validate --no-environment examples/observability/vector-lab/vector.yaml
vector test examples/observability/vector-lab/vector.yaml
```

`vector test` 才是 VRL 规则语义验证；仅用 YAML 解析器读通文件不能替代它。原生测试的结构见 [Vector 单元测试](https://vector.dev/docs/reference/configuration/unit-tests/)。

回归样本还应包含空字符串、缺字段、字段为 `null`、数组根、数字溢出、非法时间、超长日志、换行和敏感字段。若规则修改把正常事件都送进坏数据出口，配置仍可能启动成功，但数据质量已经失败。

## 7. 自检与解答

**问题：`parse_json!` 失败后，事件一定丢失吗？**

不一定。结果取决于 Remap 错误配置及坏数据出口连接。严格处理应明确 `drop_on_error`、`drop_on_abort`、`reroute_dropped`，并验证异常路径，而不是从感叹号推断整个管道的投递结果。

**问题：JSON 解析成功为什么还可能是坏数据？**

因为 JSON 只定义数据语法。根类型、必填字段、数值单位、时间范围和业务 Schema 仍需校验。

**问题：把错误状态转成 0，是不是就提高了可用性？**

这只是把异常隐藏成了正常数值，可能污染告警和统计。只有业务契约明确允许默认值、且保留错误标志时才应这样处理。
