---
title: "AWS CloudWatch、CloudTrail、配额、成本与故障"
sidebar_label: "02. AWS CloudWatch、CloudTrail、配额、成本与故障"
sidebar_position: 2
description: "将业务 SLO、指标、审计、配额和账单关联，解释突发性能、弹性资源和多 AZ 成本的取证方法。"
tags: [AWS, 公有云, 平台工程]
---

# AWS CloudWatch、CloudTrail、配额、成本与故障

## 1. 指标与审计分开

CloudWatch 处理相应指标、日志与告警，CloudTrail 记录受支持范围内的 API 活动。审计不是完整业务 Trace，默认启用范围、管理/数据事件、保留与费用也需要按设置核对。

业务失败先记录时间、账号/Region、资源 ID、请求 ID、发布和错误阶段，再用平台指标与审计关联。没有审计事件不自动证明没有操作，可能是事件类型或采集范围不覆盖。[CloudTrail](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-user-guide.html)。

## 2. 只读观察仍有采样口径

CPU、流量与存储指标的周期、统计函数和维度必须明确。平均值不能代替 P99，集群均值可能掩盖热点。日志进入平台有延迟，采集缺失不能补成零。

```bash
aws service-quotas list-services --region ap-southeast-1 --profile learning-readonly
```

此形态用于了解服务配额目录，不提升配额；具体限制还可能按账号、Region、资源类型和产品内部参数区分。[Service Quotas](https://docs.aws.amazon.com/servicequotas/latest/userguide/intro.html)。

## 3. 弹性不是无限资源

扩容需要节点、地址、配额、镜像拉取、模型加载和就绪时间。假设峰值 1200 请求/秒，每副本在目标 P99 下安全承载 200，请求层至少需要 6 个有效副本；还需考虑故障后剩余容量、启动时间和共享依赖，不用理论最大吞吐代替安全容量。

Spot/中断型容量需要容错、Checkpoint 和回收预案，不能把价格低理解为稳定等价替代。

## 4. 账单分摊与成本优化

按账号、环境、Owner、服务和成本标签归因，分开闲置、过配、访问放大与数据流量。预留/节省计划改变折扣承诺，不修复空跑资源；多 AZ 和跨区域传输也可能是可靠性设计的必要成本。

预算告警不是统一的硬停止阀，账单统计存在延迟。优化前后同时比较 SLO、错误率和恢复能力，不能只报告账单下降。[AWS 成本管理](https://docs.aws.amazon.com/cost-management/latest/userguide/what-is-costmanagement.html)。

## 5. 多 AZ 故障不是简单重建

先定义受影响依赖和一致性，再核对剩余区域容量、数据库写入角色、入口和流式会话；恢复后还要防双写与重复执行。平台声明某服务多 AZ，不代表应用所有身份、DNS、网关和数据库都处于独立故障域。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：API 审计里出现一个扩容操作，能否直接证明它导致 P99 上升？**

答：只能证明时间上的关联，还需核对变更作用范围、容量、请求分布和可验证机制。

**问：预算设为 1000 元，是否能保证绝不超支？**

答：不能这样承诺。预算是监测/通知及可配置动作体系，统计和动作存在范围与延迟，需另行设计权限和资源限制。
