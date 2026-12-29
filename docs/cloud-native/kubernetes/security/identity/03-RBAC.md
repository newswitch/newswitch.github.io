---
title: "基于角色的访问控制（RBAC）"
sidebar_label: "03. 基于角色的访问控制（RBAC）"
sidebar_position: 3
description: "深入了解 Kubernetes RBAC（基于角色的访问控制）授权机制，包括 Role、ClusterRole、RoleBinding 和 ClusterRoleBinding 的概念与使用，以及默认角色、权限管理和最佳实践。"
tags: [Kubernetes, 身份认证, 学习路线]
---

# 基于角色的访问控制（RBAC）

> RBAC 是保障 Kubernetes 多租户安全和敏捷运维的基石，合理设计权限模型是构建可信云原生平台的关键一步。

基于角色的访问控制（Role-Based Access Control，简称 RBAC）是 Kubernetes 中的一种授权机制，使用 `rbac.authorization.k8s.io` API Group 实现授权决策。RBAC 允许管理员通过 Kubernetes API 动态配置访问策略，为集群安全提供细粒度的权限控制。

要启用 RBAC，需要在启动 API Server 时使用 `--authorization-mode=RBAC` 参数。

## 1. RBAC API 概述 {/* #rbac-api-概述 */}

RBAC API 定义了四种核心资源类型，它们可以像其他 Kubernetes 资源一样通过 `kubectl` 或 API 调用进行管理。

### 1.1 Role 与 ClusterRole {/* #role-与-clusterrole */}

**Role** 和 **ClusterRole** 用于定义权限集合。权限采用累加形式（不支持"拒绝"规则）。

#### 1.1.1 Role {/* #role */}

`Role` 对象定义了命名空间范围内的权限规则。以下示例展示了一个允许读取 `default` 命名空间中 Pod 的 Role：

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  namespace: default
  name: pod-reader
rules:
- apiGroups: [""] # 空字符串表示使用 core API group
  resources: ["pods"]
  verbs: ["get", "watch", "list"]
```

#### 1.1.2 ClusterRole {/* #clusterrole */}

`ClusterRole` 对象定义集群范围的权限，可以授予以下资源的访问权限：

- 集群范围资源（如 Node）
- 非资源端点（如 `/healthz`）
- 跨所有命名空间的资源（如查看所有命名空间的 Pod）

下面定义只读取 Pod 主资源的 ClusterRole。它与前面同名的 Role 是不同种类，最终权限范围由绑定决定：

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: pod-reader
rules:
- apiGroups: [""]
  resources: ["pods"]
  verbs: ["get", "watch", "list"]
```

### 1.2 RoleBinding 与 ClusterRoleBinding {/* #rolebinding-与-clusterrolebinding */}

**RoleBinding** 和 **ClusterRoleBinding** 用于将角色绑定到用户、用户组或服务账户。

#### 1.2.1 RoleBinding {/* #rolebinding */}

`RoleBinding` 在命名空间范围内授予权限。以下示例将 `pod-reader` 角色授予用户 `jane`：

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: read-pods
  namespace: default
subjects:
- kind: User
  name: jane
  apiGroup: rbac.authorization.k8s.io
roleRef:
  kind: Role
  name: pod-reader
  apiGroup: rbac.authorization.k8s.io
```

`RoleBinding` 也可以引用 `ClusterRole`，但权限仅限于 RoleBinding 所在的命名空间：

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: read-workloads
  namespace: development
subjects:
- kind: User
  name: dave
  apiGroup: rbac.authorization.k8s.io
roleRef:
  kind: ClusterRole
  name: pod-reader
  apiGroup: rbac.authorization.k8s.io
```

#### 1.2.2 ClusterRoleBinding {/* #clusterrolebinding */}

`ClusterRoleBinding` 在集群范围内授予权限。下例会让 `manager` 组读取所有命名空间的 Pod 主资源，不自动包含日志子资源。它与上一例是两种授权范围的对比，不需要叠加部署：

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: read-workloads-global
subjects:
- kind: Group
  name: manager
  apiGroup: rbac.authorization.k8s.io
roleRef:
  kind: ClusterRole
  name: pod-reader
  apiGroup: rbac.authorization.k8s.io
```

## 2. 资源引用详解 {/* #资源引用详解 */}

RBAC 支持对子资源和资源实例的精细化权限控制，提升安全性和灵活性。

### 2.1 子资源访问 {/* #子资源访问 */}

RBAC 支持对子资源的权限控制。例如，访问 Pod 日志需要使用斜线分隔主资源和子资源：

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  namespace: default
  name: pod-and-pod-logs-reader
rules:
- apiGroups: [""]
  resources: ["pods", "pods/log"]
  verbs: ["get", "list"]
```

### 2.2 资源名称限制 {/* #资源名称限制 */}

通过 `resourceNames` 字段可以限制对特定资源实例的访问：

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  namespace: default
  name: configmap-updater
rules:
- apiGroups: [""]
  resources: ["configmaps"]
  resourceNames: ["my-configmap"]
  verbs: ["update", "get"]
```

`resourceNames` 不能限制顶层资源的 `create` 和 `deletecollection`。对 `list`、`watch` 可以限制名称，但请求必须附带匹配的 `metadata.name` 字段选择器，而且角色仍需包含对应动词。不能把顶层创建规则直接套在具名父对象的子资源上。

#### 2.2.1 能读取一个 ConfigMap，为什么控制器还是报权限不足

上面的角色只有 get、update。若没有其他授权，第一条可以成功，后两条因为缺少 list 仍会失败：

```bash
kubectl -n default get configmap my-configmap -o name
kubectl -n default get configmaps --field-selector=metadata.name=my-configmap -o name
kubectl -n default get configmaps -o name
```

若仅在这条带名称限制的规则中增加 list，第二条才可通过，第三条仍无权枚举全部对象。列表请求完成后再用 grep 筛选来不及，授权发生在返回数据之前。控制器的缓存通常先 List 再 Watch，要确认两种请求是否都能带同样的选择器。见[RBAC 对名称的约束](https://kubernetes.io/docs/reference/access-authn-authz/rbac/)。

### 2.3 权限规则示例 {/* #权限规则示例 */}

以下是一些常见的权限规则示例，便于理解不同场景下的授权配置。

**读取 Pod 权限：**

```yaml
rules:
- apiGroups: [""]
  resources: ["pods"]
  verbs: ["get", "list", "watch"]
```

**管理 Deployment 权限：**

```yaml
rules:
- apiGroups: ["apps"]
  resources: ["deployments"]
  verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
```

**访问非资源端点：**

```yaml
rules:
- nonResourceURLs: ["/healthz", "/healthz/*"]
  verbs: ["get", "post"]
```

## 3. 主体（Subject）类型 {/* #主体subject类型 */}

RBAC 支持三种主体类型，分别适用于不同的授权场景。

### 3.1 用户（User） {/* #用户user */}

以下是相关的代码示例：

```yaml
subjects:
- kind: User
  name: "alice@example.com"
  apiGroup: rbac.authorization.k8s.io
```

### 3.2 用户组（Group） {/* #用户组group */}

以下是相关的代码示例：

```yaml
subjects:
- kind: Group
  name: "frontend-admins"
  apiGroup: rbac.authorization.k8s.io
```

### 3.3 服务账户（ServiceAccount） {/* #服务账户serviceaccount */}

以下是相关的代码示例：

```yaml
subjects:
- kind: ServiceAccount
  name: default
  namespace: kube-system
```

### 3.4 特殊组 {/* #特殊组 */}

Kubernetes 定义了一些特殊的系统组，便于批量授权和系统管理。

| 组名 | 说明 |
|------|------|
| system:serviceaccounts:qa | qa 命名空间中的所有服务账户 |
| system:serviceaccounts | 集群中的所有服务账户 |
| system:authenticated | 所有已认证用户 |
| system:unauthenticated | 所有未认证用户 |

## 4. 默认角色和角色绑定 {/* #默认角色和角色绑定 */}

Kubernetes 预定义了一系列默认角色，这些角色名称以 `system:` 前缀标识系统组件所有。

### 4.1 用户角色 {/* #用户角色 */}

| 角色 | 绑定 | 描述 |
|------|------|------|
| cluster-admin | system:masters 组 | 超级用户权限，可完全控制集群 |
| admin | 无 | 命名空间管理员权限，可创建角色和角色绑定 |
| edit | 无 | 允许读写大多数资源，但不能查看或修改角色 |
| view | 无 | 只读权限，不能查看角色或 Secret |

### 4.2 系统组件角色 {/* #系统组件角色 */}

| 角色 | 用途 |
|------|------|
| system:kube-scheduler | 调度器组件权限 |
| system:kube-controller-manager | 控制器管理器权限 |
| system:node | kubelet 组件权限 |
| system:kube-proxy | kube-proxy 组件权限 |

### 4.3 自动更新机制 {/* #自动更新机制 */}

API Server 在启动时会自动更新默认角色的权限和绑定关系。要禁用自动更新，可将角色的 `rbac.authorization.kubernetes.io/autoupdate` 注解设置为 `false`。

## 5. 权限升级防护 {/* #权限升级防护 */}

能够编辑角色对象与能够授出其中的权限是两件事。默认情况下，写入角色的主体还需在对应范围持有规则所包含的权限，写入绑定的主体也要有权授予被引用角色的权限。授权系统对委托管理另有 `escalate` 与 `bind` 检查。此类权限应单独审查，不作为普通工作负载的运行条件。

例如应用仅需列出 shop 中的 Pod，却在启动时尝试写 RoleBinding。先区分安装阶段的权限配置与运行时读请求，考虑由平台预置绑定，让应用只保留读取所需的动词。

## 6. 命令行操作 {/* #命令行操作 */}

### 6.1 创建 RoleBinding {/* #创建-rolebinding */}

例子：`ops` 中的 `collector` 需要读取 `shop` 的 Pod。先用客户端预演检查对象，不写入授权。假设平台已有只含必要读取动词的 ClusterRole `pod-reader`。

```bash
kubectl create rolebinding collector-read --clusterrole=pod-reader \
  --serviceaccount=ops:collector -n shop --dry-run=client -o yaml
```

绑定放在资源所在的 `shop`，主体中的 `ops` 指明账号的归属。RoleBinding 可引用本命名空间的 Role 或集群级 ClusterRole，不能引用另一个命名空间的 Role。`roleRef` 不可原地改成另一个角色，迁移时应先盘点新旧绑定可能叠加的权限。参见[RoleBinding API](https://kubernetes.io/docs/reference/kubernetes-api/authorization-resources/role-binding-v1/)。

### 6.2 创建 ClusterRoleBinding {/* #创建-clusterrolebinding */}

```bash
kubectl create clusterrolebinding collector-read --clusterrole=pod-reader \
  --serviceaccount=ops:collector --dry-run=client -o yaml
```

这一份预演没有 `-n shop`。若实际创建，读取将覆盖所有命名空间；ClusterRole 中若还包含集群级资源，也要一并评估。只需要读两个命名空间时可以分别创建 RoleBinding，不必扩大到全集群。

## 7. 服务账户权限管理 {/* #服务账户权限管理 */}

ServiceAccount 的有效权限取决于用户身份、组成员及所有匹配的绑定。默认的发现权限也可能来自已认证用户组，不能断言默认账号什么都不能做。

### 7.1 特定应用授权（推荐） {/* #特定应用授权推荐 */}

按工作负载设置独立 `serviceAccountName`。若只读单个配置对象，先从资源、子资源、动词和名称推导最小规则。无需通过 API 访问集群的程序可评估关闭令牌自动挂载。

### 7.2 默认服务账户授权 {/* #默认服务账户授权 */}

未声明账号的 Pod 通常使用所在空间的 `default`。给它加权限会同时影响共享这个身份的应用，不能用 Pod 的标签区分权限。

### 7.3 命名空间级别授权 {/* #命名空间级别授权 */}

`system:serviceaccounts:ops` 表示来自 ops 的全部服务账号，并非“只允许操作 ops”。如果在 shop 授予该组权限，未来新增的 ops 服务账号也可能获得这份访问能力。

### 7.4 集群级别授权（不推荐） {/* #集群级别授权不推荐 */}

`system:serviceaccounts` 覆盖所有命名空间中的服务账号。将它与 ClusterRoleBinding 组合会同时扩大主体范围和资源范围。删除一条绑定后，RBAC 的其他授权仍可能提供同一权限，没有通过另一条 RBAC 规则显式拒绝来抵消的机制。

## 8. 最佳实践 {/* #最佳实践 */}

在实际生产环境中，建议遵循以下最佳实践以提升权限管理的安全性和可维护性。

- **最小权限原则**：只授予完成任务所需的最小权限
- **定期审核**：定期检查和清理不必要的权限绑定
- **使用命名空间**：合理使用命名空间进行权限隔离
- **避免通配符**：尽量避免使用 `*` 通配符授权
- **监控权限使用**：启用审计日志监控权限使用情况

## 9. 故障排除 {/* #故障排除 */}

RBAC 配置错误或权限不足时，可通过以下方法排查和定位问题。

### 9.1 查看权限 {/* #查看权限 */}

```bash
kubectl auth whoami
kubectl auth can-i list pods -n shop
kubectl auth can-i get pods --subresource=log -n shop
kubectl auth can-i list pods -n ops
```

在实际调用者的上下文核对。单项查询通过 [SelfSubjectAccessReview](https://kubernetes.io/docs/reference/kubernetes-api/authorization-resources/self-subject-access-review-v1/)询问授权层，不能证明未来凭据仍有效、对象一定存在或准入一定通过。

### 9.2 调试授权问题 {/* #调试授权问题 */}

假设 `collector` 在 shop 可以列出 Pod、不能读日志，却在 ops 也能列出 Pod。先核对实际身份是否为 `system:serviceaccount:ops:collector`。随后分别检查 shop 与 ops 的 RoleBinding、ClusterRoleBinding 和被引用规则。第一处差异可能是 `pods/log` 没授权；第二处可能来自另一个组绑定。查看绑定本身也需要权限。

若查的是昨天的拒绝而当前结果为 yes，对照[API 审计事件](../cluster/14-API审计与请求追溯.md)中的主体、动词、资源、命名空间、子资源与时间。今天的权限不能反推出昨天的绑定。参见[请求授权属性](https://kubernetes.io/docs/reference/access-authn-authz/authorization/)。

### 9.3 删了个人绑定，为什么还读得到一个对象

同一时刻，假设 `devuser` 通过个人绑定在 shop 有 list 权限，另通过 `shop-readers` 组仅能 get 名为 `atlas-chat` 的 Deployment。没有其他相关授权。撤掉个人绑定后预期 list 变为 no，而具名 get 仍为 yes。若只用后一条检查，会误判撤权没有生效。

把每条允许结果拆回“具体主体或组 → 哪个命名空间的绑定或集群绑定 → 实际角色 → 对应规则”。RoleBinding 即使引用 ClusterRole，也只在其命名空间授予适用权限；检查是否还有 ClusterRoleBinding 覆盖更广范围。最后按真实身份分别复测原授权、仍需保留的授权和本来不应有的授权。

如果组来自旧令牌或证书，要另查[组声明的更新时机](../cluster/11-用户与身份认证.md)。如果结果为 yes 但读取失败，核对调用方是否实际访问了另一个子资源。

## 10. 版本升级注意事项 {/* #版本升级注意事项 */}

升级前后分别对照应用实际请求的 API 组、资源与子资源。不要直接依赖对默认 `system:` 角色的手工修改来维持授权；默认角色和绑定可能被自动协调。检查扩展 API 是否额外聚合到了现有角色，再复测允许与不允许的两类动作。

## 11. 总结 {/* #总结 */}

RBAC 是 Kubernetes 集群安全的核心机制，支持细粒度的权限控制和灵活的授权策略。通过合理设计 Role、ClusterRole、RoleBinding 和 ClusterRoleBinding，结合最小权限原则和定期审计，可有效防止权限滥用和越权操作。建议在生产环境中优先启用 RBAC，并持续优化权限模型，保障多租户和敏捷运维的安全需求。

## 12. 参考资料 {/* #参考文献 */}

- [Using RBAC Authorization - kubernetes.io](https://kubernetes.io/docs/reference/access-authn-authz/rbac/)
- [Kubernetes API Reference - kubernetes.io](https://kubernetes.io/docs/reference/kubernetes-api/authorization-resources/)
