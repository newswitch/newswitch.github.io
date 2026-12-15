---
title: "Schema Registry 兼容策略、部署、安全、迁移、选型与故障 Runbook"
sidebar_label: "02. 兼容治理与故障 Runbook"
sidebar_position: 2
description: "掌握 Schema 兼容发布流程、Registry 高可用、安全、备份迁移与故障处理。"
tags: [Schema Registry, Compatibility, Deployment, Troubleshooting]
---

# Schema Registry 兼容策略、部署、安全、迁移、选型与故障 Runbook

## 1. 兼容模式

| 模式 | 保证 | 常见发布顺序 |
| --- | --- | --- |
| Backward | 新消费者能读旧消息 | 可先升级消费者 |
| Forward | 旧消费者能读新消息 | 可先升级生产者 |
| Full | 同时满足两者 | 长周期、多团队更稳妥 |
| Transitive | 与所有历史版本比较 | 防止只兼容上一版却破坏老数据 |

兼容检查是语法防线，不能验证字段单位、枚举业务意义和 PII 分类。Schema 仓库应同时保存字段说明、Owner、样例和生命周期。

## 2. 发布流程

在 Pull Request 中生成 Schema Diff；调用兼容 API；用历史消息做消费者测试；先发布能兼容双版本的一侧；注册新 Schema；灰度生产者；观察反序列化失败和 DLQ；最后清理旧字段。禁止临时改为 `NONE` 后忘记恢复。

### 2.1 用读写双方理解兼容，不背发布口号

以 Avro 为例，旧消息只有 `order_id`，新 Reader Schema 增加带默认值的 `currency`，新消费者可读取旧消息并补默认值，这是 Backward 检查关注的方向。若删掉新 Reader 仍必须依赖的字段且无法补值，就可能破坏读取。Protobuf、JSON Schema 的字段与兼容规则不同，不能把 Avro 的默认值规则直接套给所有格式。

非 Transitive 规则通常只与最近版本比较：V3 能读 V2 不保证能读 V1，而保留历史消息的 Topic 仍可能包含 V1。兼容通过还不能证明金额单位、时区和业务枚举语义没变，需历史消息回放和业务断言共同验证。

## 3. 部署与安全

Registry 多实例部署在负载均衡后，后端状态存储按产品架构做 HA。启用 TLS、认证、Subject 级授权和审计；生产/测试环境彻底隔离；客户端凭据进入 Secret Manager。监控请求率、P95、错误码、Schema 注册失败、缓存和后端状态。

## 4. 备份与迁移

备份必须保留 Subject、Version、Schema 内容、全局 ID、兼容配置和引用关系。以消息携带 Schema ID 的 Confluent Wire Format 为例，源 ID 17 在目标若对应了另一份 Schema，即使两边都“注册成功”，历史消息也不能据此正确解码。迁移可使用产品支持的保留 ID 导入/同步；不能保持 ID 时，则需设计明确的映射读取或重写消息方案，不能直接换 Registry 地址。[Confluent 迁移与 IMPORT 模式边界](https://docs.confluent.io/platform/current/schema-registry/installation/migrate.html)。

## 5. Runbook

- 409 不兼容：保留失败 Diff，设计兼容中间版本，不绕过策略；
- 404 Schema ID：查备份、集群地址、环境和迁移 ID 映射；
- Registry 延迟：查后端存储、认证、TLS、缓存与客户端重试；
- Registry 不可用：冻结新 Schema 发布，利用客户端缓存维持已知 ID，优先恢复状态服务；
- 错误 Schema 已发布：停止生产者，评估已写消息范围，发布兼容修复版本并修复数据。

## 6. 选型

Confluent Schema Registry 生态成熟；Apicurio、AWS Glue 等适合不同开源/云环境。比较格式支持、兼容规则、ID 语义、Kafka 集成、授权、灾备和迁移能力，不只比较 API 是否相似。

参考：[Schema Evolution and Compatibility](https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html)。
