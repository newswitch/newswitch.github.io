---
title: "Kubernetes Dashboard 存量维护与访问安全"
sidebar_label: "10. Kubernetes Dashboard 存量维护与访问安全"
sidebar_position: 10
description: "说明 Kubernetes Dashboard 归档后的维护边界、历史组件架构、短期 ServiceAccount Token、最小 RBAC、访问排障与受维护 Web UI 的迁移条件。"
tags: [Kubernetes, Dashboard, RBAC, ServiceAccount, 访问安全]
---

# Kubernetes Dashboard 存量维护与访问安全

Kubernetes Dashboard 曾是常见的集群 Web UI，但项目现已归档、不再维护。本文用于理解和维护存量部署，不作为新建集群的默认安装教程。资料核验于 2026-12-03，项目 README 指向受维护的 Headlamp 等替代入口。[Dashboard 项目状态](https://github.com/kubernetes-retired/dashboard)。

Web UI 只是 Kubernetes API 的一个客户端。换一套界面不会替代身份认证、RBAC、网络隔离或审计，也不会自动迁移旧系统的用户与权限。

## 1. 项目状态与版本边界

| 对象 | 应如何理解 |
| --- | --- |
| 旧 Dashboard 安装包 | 用于识别存量实现，归档版本不等于仍有安全维护 |
| 历史 7.x Chart 架构 | 包含 Web、API、Auth、Metrics Scraper 与 Kong，具体以所装 Chart 为准 |
| 更早的单体 Manifest | 不与后来的多组件 Chart 混用，更不能用 Alpha 清单代表当前方案 |
| 新建 Web UI | 核对受维护项目的正式版本、支持矩阵和认证方式，另选部署路径 |

因此，不再通过未锁版本的 Helm 安装命令或 `v3.0.0-alpha0` 清单搭建新环境，也不承诺“升级到最后一个 Dashboard 版本”就能继续获得安全修复。

## 2. 读懂存量请求路径

以下是历史多组件架构的职责示意，不代表所有旧版本内部实现都相同：

```mermaid
flowchart TD
    B["浏览器：携带登录身份"] --> P["受控入口：本地转发或可信代理"]
    P --> K["Kong：历史 Chart 的入口路由"]
    K --> W["Web：页面"]
    K --> A["API / Auth：处理请求与凭据"]
    A --> S["kube-apiserver：认证、RBAC、准入"]
    M["Metrics Scraper"] --> R["Metrics API"]
    R --> S
```

页面加载成功只说明静态资源与部分路由可达；列不出 Pod 可能是权限不足，不一定是网络异常。CPU/内存图表失败也可能只影响 Metrics API，不能据此断定整个集群不可用。

## 3. 先盘点再改变部署

在有读取权限的管理端检查：

```bash
helm list -n kubernetes-dashboard
kubectl -n kubernetes-dashboard get deploy,pod,svc,ingress -o wide
kubectl -n kubernetes-dashboard get serviceaccount
kubectl get rolebinding,clusterrolebinding -A
```

记录 Chart 版本、各镜像 Tag/Digest、入口 Service、证书、认证方式及谁拥有部署。命名空间和 Release 名称可能不是示例值，应先确认实际对象。

不要在旧 Release 旁边直接安装另一套同名资源；也不要先删除命名空间再研究迁移。保存 Helm Values 时检查其中是否含令牌、密码或其他秘密，不能把完整导出公开。

## 4. 访问令牌与权限是两件事

ServiceAccount 是身份，Token 证明该身份，Role/ClusterRole 规定允许哪些操作，Binding 把身份与角色关联起来。签发 Token 不会自动赋予权限；反过来，有 RBAC 绑定也不能让过期 Token 恢复有效。

现代 Kubernetes 不再为每个新建 ServiceAccount 自动创建长期 Token Secret。因此通过 `.secrets[0].name` 再读取 Secret 的旧教程可能得到空值。临时访问使用 TokenRequest，例如 `kubectl create token`；长期人员访问优先评估受控身份系统。[ServiceAccount 配置](https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/)。

### 4.1 一个命名空间只读示例

假设应用命名空间 `demo` 已存在，下面示例仅允许查看该命名空间中的 Pod 和日志，不允许读 Secret、创建资源或执行容器命令。配置由有授权的管理员应用：

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: dashboard-reader
  namespace: demo
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: dashboard-pod-reader
  namespace: demo
rules:
  - apiGroups: [""]
    resources: ["pods"]
    verbs: ["get", "list", "watch"]
  - apiGroups: [""]
    resources: ["pods/log"]
    verbs: ["get"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: dashboard-pod-reader
  namespace: demo
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: dashboard-pod-reader
subjects:
  - kind: ServiceAccount
    name: dashboard-reader
    namespace: demo
```

即使 UI 在 `kubernetes-dashboard` 命名空间运行，登录身份也可以来自 `demo`；权限由登录身份及其绑定决定，不由界面所在的命名空间自动扩大。该示例不提供完整 UI 的所有资源视图，访问节点列表或其他资源时出现 Forbidden 是预期限制。

### 4.2 申请短期 Token

应用上述配置后，由有权限为该 ServiceAccount 签发 Token 的管理员运行：

```bash
kubectl -n demo create token dashboard-reader --duration=30m
```

期限是请求值，实际有效期由 API Server 决定；Token 的 audience 也必须满足目标 API 的要求。不要把输出放入博客、URL、截图或普通日志，不创建长期 Secret 来绕过过期问题。临时任务结束后收回不再需要的 RBAC 绑定；共享的人员令牌也不利于个人审计。

### 4.3 验证允许与拒绝

具有 impersonate 权限的管理员可用下面命令检查 RBAC：

```bash
kubectl auth can-i list pods -n demo \
  --as=system:serviceaccount:demo:dashboard-reader
kubectl auth can-i get secrets -n demo \
  --as=system:serviceaccount:demo:dashboard-reader
kubectl auth can-i create pods --subresource=exec -n demo \
  --as=system:serviceaccount:demo:dashboard-reader
```

本例期望依次为 `yes`、`no`、`no`。这些是权限检查，不验证一个具体 Token 是否有效，也不应为了让普通用户执行检查而随意授予 impersonate 权限。[RBAC 模型](https://kubernetes.io/docs/reference/access-authn-authz/rbac/)。

## 5. 受控访问与排障

存量 Chart 若确实有 `kubernetes-dashboard-kong-proxy` Service，可临时在管理端执行：

```bash
kubectl -n kubernetes-dashboard port-forward \
  --address=127.0.0.1 \
  service/kubernetes-dashboard-kong-proxy 8443:443
```

浏览器访问 `https://localhost:8443`。命令占用前台，结束后转发关闭；如果 Service 名称或端口不同，应按盘点结果修改。不要为方便而监听 `0.0.0.0`，也不要默认将归档的管理 UI 暴露到公网。远程管理机可用受控 SSH 隧道转发本地端口。

| 现象 | 优先检查 |
| --- | --- |
| 本地端口无法连接 | port-forward 是否运行、kubeconfig 是否可用、Service 是否有就绪 Endpoint |
| 页面可开但接口 502/503 | Kong 路由、后端 Service、EndpointSlice 与组件日志 |
| 401 / Unauthorized | Token 过期、签发集群、audience、代理是否正确传递凭据 |
| 403 / Forbidden | 实际身份、目标命名空间、资源与子资源、RBAC Binding |
| 资源正常但无指标 | Metrics Server、Metrics API、对应访问权限；不靠增大 UI 权限掩盖故障 |
| TLS 校验失败 | 证书链、SAN、时间与访问域名；不永久关闭校验 |

旧版本支持的登录方式需按实际版本确认，不能把别的 Web UI 的 kubeconfig 登录能力直接套用。

## 6. 替换界面的技术边界

新建入口可从 [Headlamp 安装文档](https://headlamp.dev/docs/latest/installation/)选择正式版本，并先确认集群内、桌面端等运行模式的访问路径。本文不预设某个 Chart 默认值等同于旧 Dashboard。

迁移时分别检查身份提供方、Token/OIDC、RBAC、TLS、代理、NetworkPolicy、审计与插件权限。先验证真实用户可看哪些命名空间、能否执行写操作、退出或过期是否生效，再停用旧入口与不再需要的高权限绑定。

不要把替换 Web UI 当作权限迁移已经完成，也不要用共享 `cluster-admin` 令牌解决所有 Forbidden。旧系统不再维护时，限制暴露范围只是降低风险，不会恢复其安全维护能力。

## 7. 练习与答案

**问题：UI 的 Pod 位于命名空间 A，是否就能查看命名空间 B 的数据库 Secret？**

答案：不能由部署位置推断。应检查请求使用的身份是否有 B 中 `secrets/get` 的权限。上述 `demo` 只读角色没有这项权限。

**问题：新建 ServiceAccount 后 `.secrets` 为空，是否说明账号创建失败？**

答案：不是。现代集群不自动为每个 ServiceAccount 生成长期 Token Secret；检查对象本身与 RBAC，临时访问通过 TokenRequest 签发短期令牌。

**问题：换成 Headlamp 后旧 Token 是否一定可继续使用？**

答案：不一定。需核对新入口的认证模式、目标集群、audience、有效期和权限；界面更换不是凭据兼容保证。

## 8. 参考资料

- [Dashboard 归档仓库](https://github.com/kubernetes-retired/dashboard)
- [Kubernetes ServiceAccount](https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/)
- [Kubernetes RBAC](https://kubernetes.io/docs/reference/access-authn-authz/rbac/)
- [Headlamp 安装文档](https://headlamp.dev/docs/latest/installation/)
