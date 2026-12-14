---
title: "Open-Falcon 存量架构学习路线"
sidebar_label: "00. Open-Falcon 存量架构学习路线"
sidebar_position: 0
description: "学习已归档监控项目的组件、指标语义与存量迁移，不将历史安装方式推荐为新建默认。"
tags: ["Open-Falcon", "监控", "存量维护"]
---

# Open-Falcon 存量架构学习路线

截至 2026-12-10，open-falcon/falcon-plus 官方仓库显示已于 2025-11-24 归档为只读；README 对重度 Kubernetes/微服务场景建议转向 Nightingale。它仍值得用于理解存量主机监控，但不应包装成持续维护的新建默认方案。[官方仓库](https://github.com/open-falcon/falcon-plus)、[README](https://github.com/open-falcon/falcon-plus/blob/master/README.md)。

## 1. 阅读顺序

1. [组件与指标路径](./01-Agent-Transfer-Judge-Graph与指标路径.md)。
2. [存量维护和迁移](./02-存量安全备份指标映射与迁移边界.md)。

Prometheus、VictoriaMetrics、Zabbix 是不同系统，应按场景选择，不把全部安装一遍当作入门必修。

## 2. 学习目标

识别采集、路由、规则判断、时序存储和通知之间的区别；理解旧指标的 Counter/Gauge、采样 Step、标签与归档；维护存量时，先确定实际 Fork、提交、补丁和外部依赖，不假设上游历史发行包仍适配当前平台。

本文不提供从不明镜像一键部署的命令，也不声称所有 Fork 停止维护。若组织已有维护分支，应单独核实其修复记录和兼容性。

参考：[官方发行记录](https://github.com/open-falcon/falcon-plus/releases)。

### 2.1 思考与答案 {/* #思考与答案 */}

**问：官方归档是否表示现存系统立即不能运行？**

答：不是，已有系统可能继续工作，但上游维护、安全修复和平台兼容风险需要重新评估。

**问：是否应为了掌握监控先部署全部旧新系统？**

答：不需要，先掌握指标语义和数据路径，再根据实际环境学习所用产品。
