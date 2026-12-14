---
title: "Logstash 处理链、PQ、DLQ 与配置边界"
sidebar_label: "02. Logstash 处理链、PQ、DLQ 与配置边界"
sidebar_position: 2
description: "解释输入过滤输出、持久化队列、错误事件和重试，区分语法验证与端到端可靠性。"
tags: ["日志", "ELK", "EFK", "Logstash"]
---

# Logstash 处理链、PQ、DLQ 与配置边界

## 1. 一条事件的生命周期

Input 插件接收数据，Codec 形成事件，Filter 解析/变换，Output 批量发送。Worker 数、批大小、插件并发和后端速率共同影响吞吐；增加 Worker 不会修复 Elasticsearch 拒绝写入。

事件应保留事件时间与接收时间，解析失败添加标签或进入受控错误流。原始正文可能含凭据，不把所有失败消息无条件打印到公共日志。

## 2. Pipeline 与数据路径

```logstash
input {
  stdin { codec => json }
}
filter {
  mutate { add_field => { "learning_pipeline" => "parse-only" } }
}
output {
  stdout { codec => json_lines }
}
```

这是本地学习配置，只处理标准输入、输出到终端，不连接真实日志源或索引；本文没有启动它。输出会包含输入内容，因此只用合成数据。

静态配置检查的命令形态：

```bash
bin/logstash --path.settings ./learning-settings --config.test_and_exit -f ./learning.conf
```

它会加载配置和插件环境，可能产生本地日志，不是零副作用文本解析。教学成功信息为 `Configuration OK`；这不证明过滤表达式覆盖数据，也不验证到后端的交付。[命令选项](https://www.elastic.co/docs/reference/logstash/running-logstash-command-line)。

## 3. PQ 保护什么

```yaml
queue.type: persisted
queue.max_bytes: 1gb
dead_letter_queue.enable: true
dead_letter_queue.max_bytes: 256mb
```

这是 logstash.yml 片段。PQ 将在途事件保存在本地队列，恢复后可重投；它不是副本存储。检查点前异常、无上游确认的输入、磁盘永久损坏仍有不同风险。容量按 Pipeline 生效，不是所有 Pipeline 共享 1 GB。

不应把 PQ 配置为 NFS 共享队列；多个实例各有状态。[PQ 限制](https://www.elastic.co/docs/reference/logstash/persistent-queues)。

## 4. DLQ 不接住所有失败

DLQ 为支持的不可重试单条错误等情况保存事件，例如 Elasticsearch 输出的特定 400/404；它不是网络超时重试队列。整次 HTTP 请求失败可能继续重试，成功 Bulk 内部又可能存在失败条目。

DLQ 有大小/保留限制，读取是否自动清理取决于输入配置；“已读完”不保证已释放磁盘。修复 Mapping 后重新处理也必须考虑文档 ID 和重复效果。[DLQ 支持范围](https://www.elastic.co/docs/reference/logstash/dead-letter-queues)。

## 5. 并行化与幂等

Pipeline 并行处理和输出重试可能改变到达顺序。需要实体内顺序时，应定义分区键和版本比较；需要去重时，使用稳定事件 ID，不能用采集时间随机生成一个 ID 就宣称幂等。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：开启 PQ 和 DLQ 是否得到端到端 Exactly-once？**

答：没有，前者主要保护本地在途队列，后者处理部分错误；重投、源确认、文档 ID 和业务副作用仍要分别设计。

**问：配置检查成功为什么生产仍有解析错误？**

答：配置语法合法不代表输入满足假设，还需覆盖空值、类型变化、编码、超长和多行等数据契约。
