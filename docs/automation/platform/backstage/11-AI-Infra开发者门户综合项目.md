---
title: "Backstage AI Infra 开发者门户综合项目"
sidebar_label: "11. AI Infra 门户综合项目"
sidebar_position: 11
description: "构建面向模型服务的目录、自助模板、TechDocs、GPU 配额申请、CI、Harbor、Kubernetes 和 SLO 门户。"
tags: [Backstage, AI Infra, GPU, Developer Portal, Platform Engineering, 综合项目]
---

# Backstage AI Infra 开发者门户综合项目

## 1. 目标

开发者通过一个入口创建模型服务、找到 Owner 和文档、查看构建制品、GPU 环境、SLO 和 Runbook；高风险资源仍由受控 IaC/审批系统执行。

## 2. Catalog 模型

```text
Domain: AI Platform
→ System: Online Inference
→ Component: fraud-model-service
   ├── providesApi: fraud-inference-v1
   ├── dependsOn: model-registry / redis / gpu-pool
   └── ownedBy: risk-ml-team
```

组件 Annotation 关联源码、GitHub Actions/GitLab CI、Harbor Repository、Kubernetes Selector、Dashboard 和 TechDocs。

## 3. 自助模板

模板收集 Owner、模型框架、推理运行时、GPU 类型、资源级别和 SLO，生成：

- 代码与测试骨架；
- 固定 Digest 的容器构建流程；
- Kubernetes/Helm 与策略文件；
- Dashboard、告警和 Runbook；
- Catalog Entity 与 TechDocs；
- GPU 配额/IaC PR，而不是直接创建生产资源。

## 4. 权限

普通用户可浏览所属组件并创建开发模板；生产配额、外网入口和发布需 Environment/工单审批。Backstage 后端不保存云管理员密钥，通过 OIDC 调用受限工作流。

## 5. 组件页面

显示模型/镜像 Digest、最近 Pipeline、扫描签名、各环境 Deployment、GPU/延迟/吞吐 SLI、当前告警、依赖和 Runbook。数据异常显示来源错误与更新时间，不伪装为健康。

## 6. 故障演练

- Catalog Provider 中断，页面标记陈旧但线上服务不受影响；
- CI/Harbor API 429，插件限流并降级；
- 模板外部创建超时，使用幂等键查询而不重复资源；
- 无权团队尝试查看生产日志/运行模板，被后端拒绝；
- 门户不可用时，GitOps、监控和应急流程仍可独立运行。

## 7. 验收

交付实体模型、模板、插件、权限矩阵、SLO、容量报告、恢复演练和采用率看板。衡量从创建服务到首次合规部署时间、目录完整率和故障定位时间，而不是门户页面数量。

## 8. 一个组件同时关联多种版本

模型服务可有目录身份C、源码版本S、镜像DigestI、模型DigestM、配置版本K和部署环境E。页面应保留这些独立维度：同一镜像可以加载不同模型，同一组件可以在测试与生产运行不同配置。

```text
Entity C → 受控仓库/模型/环境映射
→ 构建证据(S,I) + 模型证据M + 部署事实(I,M,K,E)
→ 显示各来源和采样时间
→ 高风险变更转到受控工作流
```

门户负责帮助定位，不把临时页面聚合结果变成部署权威。用户申请GPU配额时，目录Owner、策略允许、审批通过与调度准入是不同条件；工作流重新验证目标身份和权限，不能只信任浏览器传来的Owner字符串。

## 9. 理解检查与答案

**问题：镜像Digest相同，能否断定两个模型服务行为相同？**

答案：不能，还需模型、配置、运行时、硬件和输入条件，页面应把这些身份分开关联。

**问题：门户展示可用GPU数，能否直接作为申请必成功的保证？**

答案：不能，数据有采样延迟，还需型号、形状、配额、拓扑和当前准入条件；最终由调度与执行系统决定。
