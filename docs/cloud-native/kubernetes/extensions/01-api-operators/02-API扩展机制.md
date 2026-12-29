---
title: "Kubernetes API 扩展机制（API Extension）"
sidebar_label: "02. Kubernetes API 扩展机制（API Extension）"
sidebar_position: 2
description: "Kubernetes 提供了 API 聚合层（APIService）和自定义资源定义（CRD）两种扩展机制，用于添加新的资源类型或集成外部 API 服务，是整个生态系统可扩展性的基础。"
tags: [Kubernetes, 扩展, PartII, 学习路线]
---

# Kubernetes API 扩展机制（API Extension）

同样用 `kubectl get` 查询，为什么停掉一个程序后，数据库申请仍能读，资源指标却可能直接查不到？关键在于谁负责响应这个请求。

## 1. 概述 {/* #概述 */}

Kubernetes 的一切皆资源（Everything is a Resource）。无论是 Pod、Service、Deployment，还是 Node、Namespace，它们都通过统一的 API 接口暴露出来。

更重要的是，Kubernetes 的 API 本身也是**可扩展的**。这意味着你可以定义新的资源类型、添加新的 API 路径，甚至将外部服务“接入”到 Kubernetes 的 API Server 体系中。

这种可扩展的 API 架构，使 Kubernetes 从一开始就被设计为一个**可编程的控制平面（Programmable Control Plane）**。

## 2. API 扩展的两种方式 {/* #api-扩展的两种方式 */}

Kubernetes 支持两种扩展 API 的方式，适用于不同的业务场景和复杂度需求。

| 扩展方式 | 简介 | 适用场景 | 复杂度 |
|-----------|------|-----------|-----------|
| **API Aggregation Layer（APIService）** | 聚合外部 API Server | 独立系统服务、metrics-server |  高 |
| **CustomResourceDefinition（CRD）** | 定义自定义资源类型 | 绝大多数场景、Operator 模式 |  低 |

两者都属于 *API 扩展机制*（API Extension Mechanism），区别在于前者是“外部聚合”，后者是“内部扩展”。

## 3. API 聚合层（APIService） {/* #api-聚合层apiservice */}

### 3.1 工作原理 {/* #工作原理 */}

[APIService](./03-APIService.md) 可以为一个组和版本登记远端服务。APIService 是路由登记对象，真正生成响应的是扩展 API Server。

```mermaid
flowchart LR
    Client[kubectl / API Client]
      --> APIServer[kube-apiserver]
    APIServer -->|Proxy Request| APIService[External API Server]
    APIService --> Data[Custom Resource Backend]
```

当用户访问 `/apis/metrics.k8s.io/v1beta1` 时，主 API Server 会将请求**代理转发**给 `metrics-server` 服务。

### 3.2 优势与局限 {/* #优势与局限 */}

下表总结了 APIService 的主要优缺点：

| 优点                     | 缺点           |
| ---------------------- | ------------ |
| 独立生命周期与权限              | 部署复杂，需要证书和代理 |
| 可聚合外部系统 API            | 额外网络跳转和后端可用性依赖  |
| 支持完全自定义的 API Server 实现 | 开发门槛高、维护成本大  |

### 3.3 示例：Metrics Server {/* #示例metrics-server */}

`metrics-server` 是最典型的 APIService 实现：

```bash
kubectl get apiservice | grep metrics
```

```text
v1beta1.metrics.k8s.io   kube-system/metrics-server   True   1m
```

它通过注册 `APIService` 对象，将外部采集的资源指标（CPU/内存）聚合到 Kubernetes API 中，供 `kubectl top` 等命令调用。

## 4. 自定义资源定义（CRD） {/* #自定义资源定义crd */}

### 4.1 工作原理 {/* #工作原理-1 */}

若平台希望保存一条数据库申请，交给另一个进程处理，可以注册 [Database CRD](./04-CRD.md)。假定示例定义已安装，先查发现信息和实际结构：

```bash
kubectl api-resources --api-group=example.com
kubectl explain databases.spec --api-version=example.com/v1
```

前者回答是否有这个资源、如何称呼它，后者说明字段。两者都不证明有进程负责创建数据库。

### 4.2 CRD 的优势 {/* #crd-的优势 */}

- 无需独立 API Server
- 自动支持 RBAC、OpenAPI、kubectl
- 与 Controller / Operator 配合自然
- 被 Kubernetes 社区广泛采用

### 4.3 CRD 的进阶功能 {/* #crd-的进阶功能 */}

- **版本管理（Versioning）**：可定义多个版本（`v1alpha1`, `v1beta1`, `v1`）
- **Conversion Webhook**：实现多版本转换
- **Validation Schema**：通过 OpenAPI 校验字段合法性
- **Subresources**：支持 `/status`、`/scale` 等子资源路径

## 5. APIService 与 CRD 的关系 {/* #apiservice-与-crd-的关系 */}

判断依据是请求由谁提供服务，而不是业务控制器是否单独部署。两种方案都可以有独立进程，性能取决于存储、请求量和实现，不能仅凭扩展类型排序。

| 问题 | 聚合 API 后端 | CRD |
|---|---|---|
| 谁响应资源请求 | 主 API Server 按 APIService 注册信息转给扩展 API Server | 由 Kubernetes 的自定义资源处理逻辑提供 |
| 数据从哪里来 | 后端可以即时计算、读外部系统或使用独立存储 | 自定义对象使用集群 API 存储，业务副作用由控制器完成 |
| 实现进程停了会怎样 | 后端不通时，这组 API 可能直接不可用 | 控制器停了仍可能成功保存对象；若依赖不可用的转换或准入 Webhook，读取或写入也可能失败 |

## 6. 选择建议 {/* #选择建议 */}

### 6.1 一个平台中的三个不同需求

| 需求 | 选择 | 代价 |
|---|---|---|
| 保存一份申请，失败后继续重试 | CRD 和[控制器](./05-控制器与Operator模式.md) | 要设计字段演进、状态与清理约定 |
| 在 Kubernetes API 下按需查询外部最新容量 | 聚合 API，扩展服务负责生成回答 | 外部系统的慢查询可能影响这个请求 |
| 长期保存每秒采集的原始指标 | 独立时序存储；需要时再提供聚合查询接口 | 要维护另一套数据、权限与保留策略 |

同一个项目可以同时使用三种方案。只有界面上需要展示，不代表所有数据都要存进集群 API。

## 7. 自定义对象已创建，为什么什么都没发生 {/* #kubernetes-api-的未来趋势 */}

假设前面的 Database 对象用于申请一套数据库。提交成功只能证明请求通过当时的身份校验、准入与持久化，不能证明数据库已创建。按下面的顺序检查，名称为示例：

```bash
kubectl get crd databases.example.com
kubectl get databases.example.com user-db -n data -o json |
  jq '{uid:.metadata.uid,generation:.metadata.generation,status:.status}'
kubectl get deploy -n operators database-controller
kubectl get apiservice v1beta1.metrics.k8s.io
```

| 观察 | 需要验证的执行者 |
|---|---|
| 找不到资源类型 | CRD 的 Established、served 版本或 APIService 的分组注册；另排除客户端发现缓存 |
| 创建时返回 Webhook 超时 | 请求匹配了哪个准入规则，后端 Service、就绪端点和失败策略是什么 |
| Database 存在，但没有数据库实例 | [自定义控制器](https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/custom-resources/)是否监听该命名空间，能否创建子资源并更新状态；对照定义检查实际状态字段 |
| 子 Pod 已创建却挂不上卷 | 对象层的协调已经推进，沿 PVC、CSI 驱动注册和节点事件排查 |
| 只有资源指标查询失败 | 单独看 metrics APIService 的可用条件和后端，不要重装 Database CRD |

**问题：** 装上 CRD 并让校验 Webhook 返回允许，能否替代 Operator？

**答案：** 不能。Webhook 参与某次请求，Operator 负责持续比较期望状态和外部实际状态。即使第一次创建成功，重启、漂移修复、备份和删除清理也各自需要执行者。

## 8. 总结 {/* #总结 */}

先区分 API 发现、对象读写和业务执行。若仅旧版本读写异常，再检查[多版本转换与存储](../../architecture/08-CRD版本转换与存储迁移.md)。

## 9. 参考资料 {/* #参考文献 */}

- [自定义资源与 API 选型](https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/custom-resources/)
- [API 聚合层](https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/apiserver-aggregation/)
- [CRD API 字段定义](https://kubernetes.io/docs/reference/kubernetes-api/apiextensions/custom-resource-definition-v1/)
