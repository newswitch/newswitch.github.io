---
title: "Redpanda Tiered Storage、恢复、升级、容量与排障"
sidebar_label: "04. Redpanda Tiered Storage、恢复、升级、容量与排障"
sidebar_position: 4
description: "区分远端日志与备份、分区恢复和跨集群保护，结合磁盘、复制、Lag 和客户端证据定位故障。"
tags: [Redpanda, Kafka, 消息系统]
---

# Redpanda Tiered Storage、恢复、升级、容量与排障

## 1. 远端存储不是天然备份

Tiered Storage 把相应日志段与元数据写到远端对象存储，改变本地保留与读取路径。它的恢复、删除传播、权限和许可范围必须按产品确认，不能把一个对象桶直接称为完整独立灾备。

集群元数据、Topic 配置、身份、密钥、Schema 与消费位置也可能参与恢复；不能只保留段文件。[Tiered Storage](https://docs.redpanda.com/streaming/current/manage/tiered-storage/)。

## 2. 恢复步骤

确认目标故障和可恢复范围、远端材料及版本，隔离旧写端和消费者，准备受支持新目标/恢复配置，恢复日志和相关元数据，再核对 Topic/Partition、顺序、关键事件、Group 与业务状态。

跨集群复制/链接、主题恢复与完整集群恢复有不同边界，不用同一条“恢复全部”概括。切换后旧写端和消费要防止双重处理。

## 3. 只读诊断

```bash
rpk cluster health
rpk topic list
rpk group list
```

这不是 Self-test，后者会产生负载或状态，不能混到只读采集。真实查看具体 Topic/Group 前限制范围与身份。[rpk](https://docs.redpanda.com/streaming/current/reference/rpk/)。

## 4. 常见瓶颈

| 症状 | 证据方向 |
| --- | --- |
| 写入慢 | 热分区、Leader、复制确认、磁盘与限流 |
| 消费慢 | Group 分配、处理、下游与重试 |
| 本地盘高水位 | 保留、远端上传进度、段回收与余量 |
| 冷读尾延迟 | 远端对象/网络、缓存和并发 |
| 节点恢复慢 | 待同步数据、目标资源与业务竞争 |

总 CPU、平均 Lag 和对象桶容量不能分别代替这些证据。

## 5. 升级与容量

固定正式升级路径和 rpk/集群兼容，核对授权、功能格式与不可逆变化。恢复和副本补齐需要临时网络/磁盘预算，不能长期把资源用到满，再指望故障时自动恢复。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：日志已上传对象存储，为什么仍不能承诺整个平台可恢复？**

答：还需元数据、配置、身份、密钥、消费与相应支持流程，远端段只是恢复材料之一。

**问：如何判断是平台积压还是业务处理慢？**

答：同时看分区输入/读取、消费者分配/处理、提交位置和下游耗时，不能只看一条 Lag。
