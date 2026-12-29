---
title: "Namespace"
sidebar_label: "03. Namespace"
sidebar_position: 3
description: "详细介绍 Kubernetes 中 Namespace 的概念、使用场景和管理方法，包括如何创建和管理命名空间以实现资源隔离和环境划分。"
tags: [Kubernetes, 集群资源管理, 学习路线]
---

# Namespace

> Namespace 是 Kubernetes 实现资源隔离、环境划分和多租户管理的基础机制，合理设计有助于提升集群安全性与可维护性。

## 1. 什么是 Namespace {/* #什么是-namespace */}

Namespace（命名空间）是 Kubernetes 中的一个抽象概念，用于在同一个物理集群中创建多个虚拟的集群环境。它为资源对象提供作用域，使得不同 Namespace 中的资源可以使用相同的名称而不会冲突，实现逻辑分组和隔离。

```mermaid
flowchart TD
    A[物理集群] --> B1[Namespace: dev]
    A --> B2[Namespace: test]
    A --> B3[Namespace: prod]
    B1 --> C1[Pod/Service/Deployment...]
    B2 --> C2[Pod/Service/Deployment...]
    B3 --> C3[Pod/Service/Deployment...]
```

![Namespace 资源隔离与作用域](/images/k8s/cluster/namespace/fae0b147237ef7f231660d68ee11594a.svg)

## 2. 使用场景 {/* #使用场景 */}

Namespace 适用于以下典型场景：

- **环境隔离**：将开发、测试、预生产和生产环境部署在不同的 Namespace 中，互不影响。
- **团队隔离**：为不同团队或项目分配独立的 Namespace，便于权限和资源管理。
- **资源配额管理**：对不同 Namespace 设置资源使用限制，实现资源公平分配。
- **权限控制**：基于 Namespace 配合 RBAC 实现细粒度的访问控制和多租户安全。

## 3. 基本操作 {/* #基本操作 */}

### 3.1 查看 Namespace {/* #查看-namespace */}

使用如下命令查看集群中所有 Namespace：

```bash
kubectl get namespaces
# 或简写
kubectl get ns
```

### 3.2 创建 Namespace {/* #创建-namespace */}

可以通过命令或 YAML 文件创建新的 Namespace：

```bash
# 命令方式
kubectl create namespace <namespace-name>

# YAML 文件方式
kubectl apply -f namespace.yaml
```

### 3.3 指定 Namespace 操作 {/* #指定-namespace-操作 */}

在特定 Namespace 下操作资源，或设置默认 Namespace：

```bash
# 在指定 namespace 下查看 Pod
kubectl get pods -n <namespace-name>

# 设置当前上下文默认 namespace
kubectl config set-context --current --namespace=<namespace-name>
```

## 4. 默认 Namespace {/* #默认-namespace */}

Kubernetes 集群默认包含以下 Namespace：

| 名称              | 作用描述                                   |
|-------------------|--------------------------------------------|
| default           | 用户应用的默认部署位置                      |
| kube-system       | Kubernetes 系统组件的部署位置               |
| kube-public       | 所有用户都可访问的公共资源                  |
| kube-node-lease   | 节点心跳检测的租约对象（提升大规模集群性能） |

## 5. 资源作用域 {/* #资源作用域 */}

并非所有 Kubernetes 资源都属于 Namespace 作用域，需注意区分：

| 资源类型         | Namespace 作用域 | 集群作用域 |
|------------------|:---------------:|:----------:|
| Pod              |       ✔️        |            |
| Service          |       ✔️        |            |
| Deployment       |       ✔️        |            |
| ConfigMap        |       ✔️        |            |
| Secret           |       ✔️        |            |
| PersistentVolumeClaim |   ✔️        |            |
| Node             |                 |     ✔️     |
| PersistentVolume |                 |     ✔️     |
| StorageClass     |                 |     ✔️     |
| ClusterRole      |                 |     ✔️     |
| Namespace        |                 |     ✔️     |

## 6. Namespace 生命周期与资源隔离 {/* #namespace-生命周期与资源隔离 */}

下图展示了 Namespace 的创建、资源隔离与删除流程：

```mermaid
sequenceDiagram
    participant User
    participant APIServer
    participant Namespace
    participant Resource

    User->>APIServer: 创建 Namespace
    APIServer->>Namespace: 新建命名空间
    User->>APIServer: 在 Namespace 下创建资源
    APIServer->>Resource: 资源归属 Namespace
    User->>APIServer: 删除 Namespace
    APIServer->>Namespace: 级联删除所有资源
```

![Namespace 生命周期与资源隔离](/images/k8s/cluster/namespace/89f4d985760f72b525c4d332ef3aa29c.svg)

## 7. 资源配额与限制 {/* #资源配额与限制 */}

在多团队或多租户场景下，合理分配和限制每个 Namespace 的资源使用非常关键。Kubernetes 提供了 ResourceQuota 和 LimitRange 两种机制：

- **ResourceQuota**：限制 Namespace 内所有资源对象的总量（如 Pod 数量、CPU/内存总量、PVC 数量等）。
- **LimitRange**：可给容器补默认请求和上限，也可按类型约束单个容器、整个 Pod 或 PVC。

```mermaid
flowchart TD
    A[Namespace] --> B[ResourceQuota]
    A --> C[LimitRange]
    B --> D[总资源上限]
    C --> E[单 Pod/容器资源限制]
```

![Namespace 资源配额与限制](/images/k8s/cluster/namespace/384e5f0d14f55991f335ec894416057e.svg)

### 7.1 ResourceQuota 示例 {/* #resourcequota-示例 */}

```yaml
apiVersion: v1
kind: ResourceQuota
metadata:
  name: compute-resources
  namespace: dev
spec:
  hard:
    pods: "20"
    requests.cpu: "10"
    requests.memory: 40Gi
    limits.cpu: "20"
    limits.memory: 80Gi
```

应用后，可通过如下命令查看配额使用情况：

```bash
kubectl -n dev describe resourcequota compute-resources
```

### 7.2 LimitRange 示例 {/* #limitrange-示例 */}

```yaml
apiVersion: v1
kind: LimitRange
metadata:
  name: mem-limit-range
  namespace: dev
spec:
  limits:
  - default:
      memory: 2Gi
      cpu: 1
    defaultRequest:
      memory: 512Mi
      cpu: 0.2
    type: Container
```

新创建的 Pod 如果有两个普通容器，都没有填写 CPU、内存，则每个容器都会得到上面的默认值。单份 Pod 请求 400m 和 1 GiB，限制合计 2 CPU、4 GiB。假设 dev 中没有其他占用，最多能同时创建几份？

| 配额项目 | 计算 | 上限 |
| --- | --- | ---: |
| pods | 每份占一个 | 20 |
| requests.cpu | 10 ÷ 0.4 | 25 |
| requests.memory | 40 ÷ 1 | 40 |
| limits.cpu | 20 ÷ 2 | 10 |
| limits.memory | 80 ÷ 4 | 20 |

**答案是 10 份。** 第 11 份先受 CPU limits 总额约束。这里比较的是准入后的规格，并不要求此时真实用满 20 核。

### 7.3 配置与管理建议 {/* #配置与管理建议 */}

- 策略对象叫 `LimitRange`，对应的[准入插件](https://kubernetes.io/docs/reference/access-authn-authz/admission-controllers/)叫 `LimitRanger`；配额插件叫 `ResourceQuota`。上游默认启用这两个插件，不要把对象名直接抄到启用参数中。
- 先核对目标命名空间的策略，再查看已创建 Pod 的资源字段。后来增加默认值，不会直接重写存量 Pod。见[从默认值推导配额拒绝](./10-LimitRange默认值与ResourceQuota准入.md)。
- 配额是上限，不是物理隔离。能否运行还要看[单节点剩余可调度容量](./15-从节点预留到Pod可调度容量.md)。

## 8. 最佳实践 {/* #最佳实践 */}

- **命名规范**：采用 `项目-环境` 格式（如 `shop-prod`、`shop-dev`），便于识别和管理。
- **资源配额**：为每个 Namespace 配置合理的 ResourceQuota 和 LimitRange，防止资源争抢。
- **网络策略**：根据安全需求配置 NetworkPolicy，限制 Namespace 间的网络访问。
- **标签管理**：为 Namespace 添加标签，便于自动化管理和资源筛选。
- **权限控制**：结合 RBAC，实现基于 Namespace 的最小权限访问控制。
- **定期清理**：定期检查并清理不再使用的 Namespace，保持集群整洁。

## 9. 总结 {/* #总结 */}

Namespace 是 Kubernetes 实现多租户、资源隔离和环境划分的核心机制。通过合理设计和管理 Namespace，可提升集群的安全性、可维护性和资源利用率。结合资源配额、网络策略和 RBAC，可实现企业级的多团队协作与治理。

## 10. 参考资料 {/* #参考文献 */}

1. [Namespaces - kubernetes.io](https://kubernetes.io/zh-cn/docs/concepts/overview/working-with-objects/namespaces/)
2. [Resource Quotas - kubernetes.io](https://kubernetes.io/zh-cn/docs/concepts/policy/resource-quotas/)
3. [Network Policies - kubernetes.io](https://kubernetes.io/zh-cn/docs/concepts/services-networking/network-policies/)
4. [限制范围 - kubernetes.io](https://kubernetes.io/zh-cn/docs/concepts/policy/limit-range/)
5. [为命名空间配置默认的内存请求与限额 - kubernetes.io](https://kubernetes.io/zh-cn/docs/tasks/administer-cluster/manage-resources/memory-default-namespace/)
6. [在命名空间中配置默认的 CPU 请求与限额 - kubernetes.io](https://kubernetes.io/zh-cn/docs/tasks/administer-cluster/manage-resources/cpu-default-namespace/)
