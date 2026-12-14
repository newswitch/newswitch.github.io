---
title: "Azure Monitor、日志、审计、配额与成本"
sidebar_label: "02. Azure Monitor、日志、审计、配额与成本"
sidebar_position: 2
description: "区分指标、Log Analytics、Activity Log 和业务追踪，关联 Azure 配额、标签、费用与可靠性。"
tags: [Azure, 公有云, 平台工程]
---

# Azure Monitor、日志、审计、配额与成本

## 1. 观察哪个平面

Azure Monitor 指标/日志、Log Analytics、Activity Log 和应用追踪有不同数据来源。Activity Log 不是每次 SQL 查询或 Blob 读取的完整记录；资源诊断日志是否启用、保留与导出要分别确认。[Azure Monitor](https://learn.microsoft.com/en-us/azure/azure-monitor/overview)。

先固定 Tenant/Subscription、Resource ID、时间、Region 和请求 ID，避免用错订阅下的同名资源做对比。

## 2. 指标要有统计口径

平均 CPU 不代表峰值或单线程饱和，日志未到不代表错误率为零；固定采样周期、聚合、标签和数据新鲜度。采集容器、数据库和云入口时保留服务与实例坐标，不能只保留一条总曲线。

日志查询与保留也有费用，先限时间和资源范围，不用无界全量扫描替代证据设计。

## 3. 配额和容量

配额可能按订阅、Region、机型族及服务划分；提高配额不保证实时物理容量。弹性伸缩还要等待节点启动、镜像/模型加载和应用就绪，不能用“云端可扩容”承诺瞬间无限吞吐。

假设目标安全吞吐每副本 100 请求/秒，峰值 500，需要至少 5 个有效副本；若要承受失去一个区域/可用区的容量，还应按故障后剩余部署重新计算，而不是简单加 1。

## 4. 成本与预算

Resource Group、Tag、Subscription 和 Cost Management 帮助分摊费用，但标签不自动覆盖所有共享成本。计算、盘、快照、日志、网络和托管服务分别计量；Savings Plan/Reservation 是价格承诺，不是闲置资源清理。

预算告警具有范围与延迟，不是所有资源在阈值处自动关闭的硬预算。任何自动关停还需考虑数据保留与业务影响。[成本预算](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/tutorial-acm-create-budgets)。

## 5. 可靠性不被成本指标替代

降低副本、日志保留或备份频率可能降低费用，也可能破坏 SLO/RPO；优化应在同一业务与恢复目标下比较。多 Region 还涉及一致性、切换和回切，不能仅按平台可用性百分比推导业务连续性。[Well-Architected](https://learn.microsoft.com/en-us/azure/well-architected/)。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Activity Log 没有事件，能否证明数据库没被读取？**

答：不能，它不是完整的数据访问日志；需核对具体服务的审计与数据平面采集范围。

**问：增加订阅配额后，扩容一定成功吗？**

答：不一定，区域物理容量、网络地址、依赖与配置仍可能限制，需要检查实际创建错误。
