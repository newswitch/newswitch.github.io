---
title: "Envoy xDS 版本确认、配置所有权与回退"
sidebar_label: "17. xDS 版本确认、配置所有权与回退"
sidebar_position: 17
description: "深入资源版本、nonce、ACK/NACK、依赖就绪与副本收敛，分析外部鉴权扩展的配置权威、观测、发布与兼容回退。"
tags: [Envoy, xDS, ACK, NACK, 配置发布]
---

# Envoy xDS 版本确认、配置所有权与回退

## 1. 一次发布有多个完成点

Git 合并、控制面保存、翻译完成、发送 xDS、Envoy 接受、资源激活、真实请求经过新链路，是不同事件。

新增一个授权 Filter 时，Route、Cluster、Endpoint、TLS Secret、扩展配置可能各有依赖。只看到“发布成功”按钮，无法判断目标副本是否已经按预期处理请求。

## 2. 版本与 nonce 分别是什么

SotW xDS 响应中的 `version_info` 由控制面定义，`nonce` 标识某次响应并用于关联后续确认。NACK 会带错误详情；Delta xDS 还有每资源版本和新增/删除语义，不能套用同一个全集版本比较法。

这些字符串不是可以跨资源类型、跨控制面自行比较大小的全局序号。`r10` 和 `r9` 的顺序必须由发布系统定义，不能靠字典序判断新旧。[Envoy 1.40.2 xDS 协议](https://www.envoyproxy.io/docs/envoy/v1.40.2/api-docs/xds_protocol)。

## 3. ACK 不等于业务正确

ACK 表示对应客户端对指定响应的协议确认，不证明授权策略正确、所有副本均已更新、所有依赖可用或端到端请求成功。

例如 Filter 配置合法，但授权 Cluster 没有健康 Endpoint；或者新插件已加载，却没有匹配生产 Route。此时配置层可能没有 NACK，业务仍然失败或完全绕过预期功能。

应分别保存：

| 层次 | 核对内容 |
| --- | --- |
| 发布意图 | Git/发布 ID、目标副本集合、配置和制品摘要 |
| 协议确认 | node ID、资源类型、版本、nonce、ACK/NACK 和错误 |
| 运行资源 | active/warming、依赖、Endpoint 与 Secret 状态 |
| 请求行为 | 实际 Route、插件版本、允许/拒绝/错误和延迟 |

## 4. 依赖与就绪

ADS 将资源类型放到受控流中，有助于协调分发，但不把多个数据面实例变成一个原子事务。不同资源激活规则、Warming 和连接时序仍要考虑。

发布授权扩展时，可先确认外部服务、Cluster/Endpoint/TLS 与容量，再让目标 Route 引用新策略；删除时反向考虑引用和活跃流。实际次序必须符合所用 xDS 资源及控制面的协议，不是所有资源都按同一个固定脚本处理。

“配置接受但依赖未就绪”和“配置被拒绝”需要不同排障入口，不能反复发送同一份坏配置来消除 NACK。

## 5. 一个对象只能有明确权威

GitOps Controller、控制台和人工 API 若同时修改同一 Route，可能互相覆盖。应明确每个对象或字段的写入者，其他入口提交到同一发布流程，而不是各自写最终配置。

教学发布记录可表达这种关系，它不是原生 DiscoveryResponse：

```json
{
  "release_id": "gateway-release-17",
  "owner": "gateway-config-controller",
  "target_node_ids": ["gateway-a", "gateway-b"],
  "route_semantics_version": "route-3",
  "policy_version": "policy-7",
  "expected_resource_types": ["RouteConfiguration", "Cluster"],
  "state": "awaiting-data-plane-verification"
}
```

确认集合应该与目标副本集合比较。目标有 10 个副本、9 个已确认，不能只统计“收到的 9 份都是成功”便显示 100% 收敛。

## 6. 回退不是只改一个版本号

回退要覆盖路由语义、Filter 链、策略、制品、依赖与缓存。旧版本是否能读新持久配置、是否仍保有旧制品，也要提前确认。

新的 xDS 发布可以重新提供已知良好资源；发布 ID 仍可递增，而业务内容回到旧摘要。不要为了回退而擅自减小某个无法比较的版本字符串，也不要清空全部资源让它“重新同步”。

已开始的流可能保留旧行为，新连接使用新资源，具体取决于资源和协议。SSE/长连接需要单独的切换与排空计划；配置回退不撤销已发送数据或已执行业务动作。

## 7. 只读证据入口

下面命令读取预先导出的教学现场文件，不访问生产 Admin 接口：

```bash
# [R] 只查看资源名及状态，不向 Envoy 写配置
jq '.configs[] | .["@type"]' config_dump.json
```

完整 `config_dump`、日志与证书相关信息属于受控运维资料，采集时限制权限和分发范围；不能为了定位授权问题把管理接口暴露给普通用户。

## 8. 自检与解答

**问：一个副本对新 Route ACK，能否证明整个网关集群已发布完成？**

答：不能。需要核对目标副本集合、相关资源、依赖与实际请求路径；单个 ACK 只证明特定客户端对对应响应的确认。

**问：回退时是否必须把 xDS 版本字符串改回原来的值？**

答：不必这样做。发布系统可以用新的发布代次重新下发已知良好的内容；版本字符串及 nonce 有各自协议用途，不应自行当作可倒退的全局数字。

## 9. 参考资料

- [Envoy 1.40.2 xDS 协议](https://www.envoyproxy.io/docs/envoy/v1.40.2/api-docs/xds_protocol)
- [Envoy Admin](https://www.envoyproxy.io/docs/envoy/v1.40.2/operations/admin)
