---
title: "Backstage Software Catalog 实体模型"
sidebar_label: "03. Software Catalog 实体模型"
sidebar_position: 3
description: "掌握 Entity Envelope、Kind、Metadata、Spec、Component、System、API、Resource、Group 和 User 关系。"
tags: [Backstage, Software Catalog, Entity, Component, System]
---

# Backstage Software Catalog 实体模型

## 1. Entity Envelope

实体通常包含 `apiVersion`、`kind`、`metadata` 和 `spec`。唯一引用由 Kind、Namespace 和 Name 组成；显示标题可以变化，稳定名称用于关系和自动化。

## 2. 常用 Kind

| Kind | 表达什么 | 示例 |
| --- | --- | --- |
| Component | 可部署/复用的软件单元 | API 服务、网站、模型服务 |
| System | 协同实现业务能力的一组组件 | 支付系统、推理平台 |
| Domain | 更高层业务域 | 电商、风控 |
| API | 提供或消费的接口 | OpenAPI、gRPC、事件 Schema |
| Resource | 软件依赖的基础资源 | 数据库、队列、Bucket |
| Group/User | 组织和人员 | 平台组、服务 Owner |
| Location | 实体来源 | Git 文件、URL |

不要为每个 Pod 或临时实例创建 Catalog Entity；目录表达可管理的软件与平台边界，不是实时资源清单。

## 3. Owner

Owner 应映射可维护的 Group，而不是长期绑定个人。Owner 负责元数据质量、运行和生命周期，但不必自动获得所有生产权限。组织目录与权限系统可以关联，语义仍需分离。

## 4. Relation

关系表达 `partOf`、`providesApi`、`consumesApi`、`dependsOn`、`ownedBy` 等。部分关系由 Spec 派生，避免手工维护正反两边造成冲突。

## 5. Annotation 与 Label

Label 用于分类和筛选；Annotation 保存插件集成引用，如源码、CI 或 Kubernetes 标识。Annotation 值属于外部输入，插件后端必须验证，不能让实体任意指定内网 URL 或高权限资源。

## 6. 生命周期

定义 `experimental`、`production`、`deprecated` 等组织标准，并建立进入、弃用和删除流程。目录不是只添加不清理；无 Owner、来源失效和长期未更新实体要告警。

## 7. 建模验收

从一个业务系统开始，画出 Domain → System → Component → API/Resource，并能从任一组件找到 Owner、源码、文档、运行环境和依赖。

## 8. 从一份实体定义到关系图

```yaml
apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: orders-api
  namespace: default
  description: Order query service
spec:
  type: service
  lifecycle: production
  owner: group:default/platform-team
  system: system:default/commerce
  dependsOn:
    - resource:default/orders-db
```

这是目录对象示例，Group、System和Resource还需由各自来源定义；它不会创建数据库或授予团队权限。完整引用`component:default/orders-api`标识目录对象，标题只是展示文本。Owner和依赖经处理形成关系，消费者据此查询，不需要人工再维护一份相反方向的关系列表。[实体格式](https://backstage.io/docs/features/software-catalog/descriptor-format/)。

重命名不是改标题：若实体引用变化，CI关联、文档位置、权限条件和其他实体的依赖都可能断开。应先列出引用者和迁移策略；若只是改善展示，优先调整展示字段而保留稳定身份。

## 9. 理解检查与答案

**问题：增加dependsOn会自动部署相应数据库吗？**

答案：不会，它描述目录关系；创建资源是独立的授权操作和执行流程。

**问题：Owner改变是否应自动赋予新团队生产管理员权限？**

答案：不应直接推出。目录所有权是治理关系，实际授权还需可信来源、权限策略和目标系统的检查。
