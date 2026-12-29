---
title: "Kubernetes 集群安全性配置最佳实践"
sidebar_label: "12. Kubernetes 集群安全性配置最佳实践"
sidebar_position: 12
description: "全面介绍 Kubernetes 集群安全配置的最佳实践，包括端口管理、API 安全设置、RBAC 配置以及安全扫描工具的使用指南。"
tags: [Kubernetes, 安全, PartII, 学习路线]
---

# Kubernetes 集群安全性配置最佳实践

> Kubernetes 集群安全配置是保障云原生基础设施稳定运行的基石，涵盖端口、API、节点、网络、监控等多维度防护，需系统性落地最佳实践。

## 1. 网络端口安全管理 {/* #网络端口安全管理 */}

在 Kubernetes 集群中，合理管理和控制关键端口的访问权限是防止外部攻击和内部越权的第一道防线。

| 端口      | 服务组件       | 用途描述                                           | 安全建议   |
| --------- | -------------- | -------------------------------------------------- | ---------- |
| 6443/TCP  | kube-apiserver | Kubernetes API 服务端口                            | 限制访问源 |
| 10250/TCP | kubelet        | Kubelet API 端口，提供节点管理功能                 | 启用认证   |
| 10255/TCP | kubelet        | 只读端口，允许访问节点状态（已废弃）               | 建议禁用   |
| 10256/TCP | kube-proxy     | kube-proxy 健康检查端口                            | 内网访问   |
| 4194/TCP  | kubelet        | cAdvisor 容器监控指标端口                          | 限制访问   |
| 9099/TCP  | calico-felix   | Calico 网络插件健康检查端口                        | 内网访问   |

**端口安全建议：**

- 使用防火墙规则限制不必要的端口访问
- 禁用已废弃的 10255 只读端口
- 为敏感端口配置 TLS 加密传输

## 2. API 服务器安全配置 {/* #api-服务器安全配置 */}

API 服务器（kube-apiserver）是集群的核心控制面，安全配置至关重要。

### 2.1 身份认证与授权 {/* #身份认证与授权 */}

为防止未授权访问，需合理配置认证与授权机制。

- **启用 RBAC 授权模式**
  避免使用不安全的 `AlwaysAllow` 授权模式，推荐配置：

  ```text
  --authorization-mode=Node,RBAC
  ```

- **禁用匿名访问**
  通过以下参数禁用匿名身份验证：

  ```text
  --anonymous-auth=false
  ```

- **配置准入控制器**
  建议启用以下准入控制器：

  ```text
  --enable-admission-plugins=NodeRestriction,ResourceQuota,LimitRanger
  ```

### 2.2 TLS 和证书管理 {/* #tls-和证书管理 */}

- 为所有 API 通信启用 TLS 加密
- 定期轮换 API 服务器证书
- 使用强加密算法和足够长度的密钥

## 3. 节点安全配置 {/* #节点安全配置 */}

节点安全是集群整体安全的重要一环，需从 kubelet 配置和容器运行时两方面入手。

### 3.1 Kubelet 安全设置 {/* #kubelet-安全设置 */}

以下为 kubelet 推荐安全配置示例：

```yaml
authentication:
    anonymous:
        enabled: false
    webhook:
        enabled: true
authorization:
    mode: Webhook
```

### 3.2 容器运行时安全 {/* #容器运行时安全 */}

- [Pod 安全标准](https://kubernetes.io/docs/concepts/security/pod-security-standards/)定义限制，PSA 在请求路径中实施。历史 PSP 已在 v1.25 移除；[旧策略的默认值与自定义限制](https://kubernetes.io/docs/tasks/configure-pod-container/migrate-from-psp/)不能仅靠贴命名空间标签恢复。
- 用[安全上下文](./15-安全上下文与容器进程权限.md)落实进程身份、能力与文件系统边界。普通业务、需要访问宿主的节点代理、平台控制器应分别核对，而不是共享一份特权模板。
- 按[安全检查清单](https://kubernetes.io/docs/concepts/security/security-checklist/)分开验证镜像来源、部署权限和运行时约束。镜像可信不代表可以读取宿主目录，准入合规也不证明镜像已经过签名验证。

## 4. 安全扫描与审计工具 {/* #安全扫描与审计工具 */}

为及时发现安全隐患，建议定期使用自动化工具进行安全扫描和合规性检查。

### 4.1 kube-bench 集群安全评估 {/* #kube-bench-集群安全评估 */}

[kube-bench](https://github.com/aquasecurity/kube-bench) 是基于 CIS Kubernetes Benchmark 的安全扫描工具，可自动检测集群配置风险。

基线检查任务本身可能需要访问节点配置，不能直接套用远端主分支的可变清单。先核对固定版本、目标基线、镜像来源、节点范围、宿主挂载和输出脱敏；托管控制面不可见的项目应注明无法观测，不把它们算作通过。

**主要功能：**

- 检查主节点配置安全性
- 验证工作节点合规性
- 评估控制平面组件配置
- 提供详细的修复建议

### 4.2 其他推荐安全工具 {/* #其他推荐安全工具 */}

- **Falco**：运行时安全监控
- **OPA Gatekeeper**：策略即代码管理
- **Trivy**：容器镜像漏洞扫描

## 5. 网络安全策略 {/* #网络安全策略 */}

网络安全是 Kubernetes 集群防护体系的重要组成部分，需结合网络策略和服务网格实现多层防护。

### 5.1 Network Policy 配置 {/* #network-policy-配置 */}

通过配置 NetworkPolicy，可实现细粒度的流量控制。以下为拒绝所有入站流量的示例：

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
    name: deny-all-ingress
spec:
    podSelector: {}
    policyTypes:
    - Ingress
```

### 5.2 服务网格安全 {/* #服务网格安全 */}

采用 Istio、Linkerd 等服务网格方案，可进一步提升集群安全性：

- 自动 mTLS 加密
- 细粒度访问控制
- 流量监控和审计

## 6. 监控与日志安全 {/* #监控与日志安全 */}

完善的监控与日志体系有助于及时发现安全事件并追溯问题根因。

### 6.1 审计日志配置 {/* #审计日志配置 */}

启用 Kubernetes 审计功能，记录关键操作：

```text
--audit-log-path=/var/log/audit.log
--audit-policy-file=/etc/kubernetes/policies/audit-policy.yaml
```

### 6.2 安全事件监控 {/* #安全事件监控 */}

建立安全事件响应机制，提升安全运营能力：

- 配置异常行为告警
- 建立事件响应流程
- 定期进行安全演练

### 6.3 两个团队都能创建 Pod，彼此就隔离了吗

假设 blue 和 green 都有名为 worker 的 ServiceAccount。向 API Server 发请求时，它们的用户名分别带有自己的命名空间；两个容器里却都可能执行着 UID 0 的进程。这是两套不同的身份系统。

| 想限制的行为 | 实际做判断的位置 | 容易漏掉的反例 |
|---|---|---|
| 读取对方的 Secret | API Server 授权，核查 RoleBinding 和 ClusterRoleBinding | 不能直接 get Secret 的人，若能创建任意 Pod，仍可能通过挂载读取同一命名空间的 Secret |
| 访问对方的服务 | 支持 NetworkPolicy 的网络实现，分别检查出口和入口 | 命名空间不同不会自动断网；默认拒绝出口后还要考虑 DNS |
| 以高权限方式运行 | 准入时限制特权、宿主目录和命名空间，运行时再落实隔离 | 非 root 的进程也可能持有敏感的服务账号令牌 |
| 挤占资源或读到旧数据 | 配额、调度策略、存储后端的身份与回收策略 | CPU 配额不能隔离共享磁盘的 IOPS，也不负责清理留存卷 |

Linux Pod 可通过 `spec.hostUsers: false` 选择独立的[用户命名空间](https://kubernetes.io/docs/concepts/workloads/pods/user-namespaces/)。例如容器内 UID 0 映射到节点上的非特权 UID，`runAsUser` 仍按容器内的编号理解。内核、CRI 运行时和所用文件系统要支持相应的 ID 映射挂载；不能同时请求 hostPID、hostIPC 或 hostNetwork。它没有为每个租户提供独立内核，也不改变 Kubernetes RBAC。参见[同一份卷，两组不同的用户映射](./17-用户命名空间与容器身份映射.md)。[多租户方案](https://kubernetes.io/docs/concepts/security/multi-tenancy/)要从信任边界反推是否需要隔离节点、沙箱或独立集群。

### 6.4 一条 403，先分清授权和准入

```bash
kubectl auth can-i create pods -n blue
kubectl get namespace blue --show-labels
kubectl get events -n blue --field-selector involvedObject.kind=ReplicaSet
```

第一行检查当前调用身份，不能代替控制器的身份。若提交 Deployment 成功但一直没有 Pod，先找 ReplicaSet 的 FailedCreate，再由有权限的人按时间、资源和请求身份查[审计事件](https://kubernetes.io/docs/tasks/debug/debug-cluster/audit/)。以下是示意片段，不是完整事件：

```json
{"auditID":"req-17","stage":"ResponseComplete","verb":"create","user":{"username":"system:serviceaccount:blue:worker"},"objectRef":{"resource":"pods","namespace":"blue"},"responseStatus":{"code":403},"annotations":{"authorization.k8s.io/decision":"allow"}}
```

这里授权器已经允许请求。接下来对照响应消息、命名空间安全标签和[准入策略](13-Pod安全准入与CEL校验.md)，查是否有策略拒绝；仅凭 403 不能锁定某个 Webhook。按 auditID 串起同一次请求的不同阶段，控制器另发的请求则用时间和对象关系关联。Metadata 级别不记录请求或响应正文；排障时避免为了看一次拒绝而对所有 Secret 开启正文记录。

## 7. 总结 {/* #总结 */}

Kubernetes 集群安全需覆盖端口、API、节点、网络、监控等多个层面。通过合理配置认证授权、强化节点与容器安全、落地网络策略、引入自动化安全工具和完善日志监控体系，可大幅提升集群整体安全性。建议结合实际业务场景，持续优化安全防护措施，构建可信赖的云原生基础设施。

## 8. 参考资料 {/* #参考文献 */}

- [CIS Kubernetes Benchmark - cisecurity.org](https://www.cisecurity.org/benchmark/kubernetes)
- [Kubernetes Security Best Practices - kubernetes.io](https://kubernetes.io/docs/concepts/security/)
- [NIST Container Security Guide - csrc.nist.gov](https://csrc.nist.gov/publications/detail/sp/800-190/final)
- [Kubernetes 官方安全文档 - kubernetes.io](https://kubernetes.io/docs/concepts/security/)
- [OWASP Kubernetes Security Cheat Sheet - cheatsheetseries.owasp.org](https://cheatsheetseries.owasp.org/cheatsheets/Kubernetes_Security_Cheat_Sheet.html)
