---
title: "GitLab CI Environment、Review App、审批与发布"
sidebar_label: "06. Environment、审批与发布"
sidebar_position: 6
description: "管理环境记录、Review App、手工门禁、保护环境、Resource Group、渐进式发布和停止动作。"
tags: [GitLab CI, Environment, Review App, Deployment, Approval]
---

# GitLab CI Environment、Review App、审批与发布

## 1. Environment

Environment 记录部署目标和历史，不自动提供隔离。测试、预生产和生产仍需独立账号、Namespace、凭据和权限。

## 2. Review App

按合并请求创建临时环境，名称和域名使用安全 Slug。设置最长生命周期、配额、自动停止和孤儿清理；外部 PR 不得到生产网络。

## 3. 手工 Job

人工点击不是完整审批。需要显示版本、Digest、目标、差异、风险和回退，并限制谁能执行保护环境部署。

## 4. Resource Group

同一Resource Group内发布互斥；互斥本身不保证版本新鲜度，还需配置顺序并由目标系统校验期望版本，防止旧Pipeline晚到覆盖新版本。

## 5. 渐进式

```text
测试
→ 金丝雀
→ SLO 观察
→ 小批次
→ 全量
```

每阶段有停止条件和自动/人工晋级规则。部署成功后执行业务验收。

## 6. Stop

Review App Stop Job 必须幂等，资源不存在视为完成；生产环境 Stop/Destroy 采用独立高风险审批和数据保护。

## 7. 串行不等于按正确版本发布

设Pipeline P1先开始构建旧提交，P2后开始却更早测试完成。P2部署后，P1才拿到发布锁：如果只做互斥，旧版本仍可能覆盖新版本。Resource Group限制同时执行者，防旧发布检查还要比较目标环境的期望版本、当前版本与候选版本，拒绝过期操作。

```yaml
deploy_production:
  stage: deploy
  resource_group: production
  when: manual
  allow_failure: false
  environment:
    name: production
  script:
    - ./ci/deploy-reviewed-digest.sh
```

脚本必须核对已验证Digest和目标状态，并处理结果未知。示例还要求预先定义deploy阶段、受保护环境和执行身份；YAML中的`when: manual`本身不是完整授权。Resource Group的排序模式与自动取消规则也应单独配置。[Resource Group机制](https://docs.gitlab.com/ci/resource_groups/)、[环境与部署](https://docs.gitlab.com/ci/environments/)。

发布状态至少分开“请求已受理”“目标开始切换”“业务验证完成”。Job超时只说明调用端没有及时获得结果，可能是部署失败，也可能是已成功但回执丢失；下一次执行先查询，再决定继续或回退。这样才能解释为什么自动重跑整个部署有时会造成二次变更。

## 8. 理解检查与答案

**问题：两个Job用了同一个Resource Group，是否不可能旧版本晚到？**

答案：仍可能。互斥只约束并发，版本顺序和新鲜度需要相应排序与目标端校验，不能只靠先创建的流水线身份。

**问题：Review App与生产环境只用不同name，是否已经隔离？**

答案：没有。名称是记录维度，实际隔离来自身份、命名空间、网络、数据和资源权限。
