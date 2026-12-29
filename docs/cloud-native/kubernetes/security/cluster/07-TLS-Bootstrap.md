---
title: "TLS Bootstrap"
sidebar_label: "07. TLS Bootstrap"
sidebar_position: 7
description: "介绍如何为 Kubernetes kubelet 配置 TLS 客户端证书自动引导，包括 kube-apiserver、kube-controller-manager 和 kubelet 的详细配置步骤。"
tags: [Kubernetes, 安全, PartII, 学习路线]
---

# TLS Bootstrap

节点第一次加入集群时还没有节点证书。谁允许它申请第一张？拿到后，为什么不需要一直保留最初的令牌？

## 1. 概述 {/* #概述 */}

把引导过程拆成三次不同的判断：

1. **节点验证入口。** 先用可信渠道交付的 CA 信息确认 API Server 身份，不能只相信 DNS 解析出来的地址。
2. **入口识别申请者。** 临时凭据让 kubelet 以引导身份提交证书签名请求（CSR）。私钥留在节点上，CSR 携带公钥与申请的身份。
3. **集群授予长期身份。** 审批者判断能否申请，签发者按策略签名。kubelet 保存证书，之后使用 `system:node:节点名` 身份访问 API，并在到期前申请下一张。

典型反例：节点已经正常运行，最初的 Bootstrap Token 昨天过期。只要有效的客户端证书及续期链路仍在，不能据此认定节点今天的故障由令牌过期造成。

## 2. kube-apiserver 配置 {/* #kube-apiserver-配置 */}

在启用 TLS Bootstrap 前，需为 kube-apiserver 配置 Token 认证和客户端证书 CA。

### 2.1 Token 认证配置 {/* #token-认证配置 */}

以下按 kubeadm 常见的 [Bootstrap Token](https://kubernetes.io/docs/reference/access-authn-authz/bootstrap-tokens/) 机制理解。静态 CSV 文件配 `--token-auth-file` 是另一种认证器，不具有相同的过期和清理机制。

#### 2.1.1 生成 Bootstrap Token {/* #生成-bootstrap-token */}

`kubeadm token generate` 只在本地生成符合格式的值；`kubeadm token create` 才向集群注册令牌。两者都会输出敏感材料。需要了解参数时先看 `kubeadm token create --help`，不要把实际输出放入日志、聊天记录或文章。

#### 2.1.2 Token 文件格式 {/* #token-文件格式 */}

节点引导配置中的令牌由 6 位 ID、一个点和 16 位秘密值组成，字符为小写字母和数字。服务端在 `kube-system` 中查找名为 `bootstrap-token-<id>`、类型为 `bootstrap.kubernetes.io/token` 的 Secret。ID 是索引，不是凭据本身。

#### 2.1.3 启用 Token 认证 {/* #启用-token-认证 */}

API Server 开启 `--enable-bootstrap-token-auth=true` 后，还要检查 Secret 是否允许认证、是否过期。认证成功的身份形如 `system:bootstrap:abcdef`，属于 `system:bootstrappers` 及配置的额外组。请求返回 401 时先确认凭据；若已识别为该用户却被拒绝创建 CSR，优先核对授权。

### 2.2 客户端证书 CA 配置 {/* #客户端证书-ca-配置 */}

配置客户端证书认证，指定 CA 证书文件：

```bash
--client-ca-file=/var/lib/kubernetes/ca.pem
```

## 3. kube-controller-manager 配置 {/* #kube-controller-manager-配置 */}

kube-controller-manager 负责证书签发和 CSR 审批，需正确配置 CA 证书及相关控制器。

### 3.1 证书签名配置 {/* #证书签名配置 */}

Controller Manager 负责证书的签发，需要配置 CA 证书和私钥：

```bash
--cluster-signing-cert-file="/etc/kubernetes/pki/ca.crt"
--cluster-signing-key-file="/etc/kubernetes/pki/ca.key"
```

### 3.2 CSR 审批控制器 {/* #csr-审批控制器 */}

内置审批控制器识别符合条件的 kubelet 客户端请求，再通过授权检查区分首次申请（`nodeclient`）和节点为自身续期（`selfnodeclient`）。审批器不持有签发私钥也能做决定；签发器仍需独立验证请求格式、用途并具备签名能力。

#### 3.2.1 启用服务端证书轮转 {/* #启用服务端证书轮转 */}

kubelet 开启 `serverTLSBootstrap` 后会请求 `kubernetes.io/kubelet-serving` 证书。默认审批器**不会因为请求来自节点就自动批准**。人工或专门的审批控制器必须独立核对节点身份、登记的主机名与 IP、用途等，防止一个节点申请另一个节点的地址。仅增加一个名叫 `selfnodeserver` 的 RBAC 规则不会实现这个验证器。

### 3.3 RBAC 权限配置 {/* #rbac-权限配置 */}

#### 3.3.1 创建 ClusterRole {/* #创建-clusterrole */}

常见安装已有默认角色。先检查对象，避免重复创建或放大权限：

```bash
kubectl get clusterrole system:node-bootstrapper -o yaml
kubectl get clusterrole system:certificates.k8s.io:certificatesigningrequests:nodeclient -o yaml
kubectl get clusterrole system:certificates.k8s.io:certificatesigningrequests:selfnodeclient -o yaml
```

第一类用于引导身份请求、读取 CSR；后两类供审批控制器检查首签和续签资格。能提交申请、符合自动审批条件、可以直接批准他人申请是三种不同权限。

#### 3.3.2 创建 ClusterRoleBinding {/* #创建-clusterrolebinding */}

核对绑定的主体与角色：首签限定受信的引导子组，续签则核对节点组与自身身份的匹配。不要让所有已认证用户都具备引导资格。

```bash
kubectl get clusterrolebinding -o custom-columns='BINDING:.metadata.name,ROLE:.roleRef.name,SUBJECTS:.subjects[*].name'
```

若能看到首张 CSR 但始终 Pending，说明至少那次创建通过了认证和创建授权。继续对照实际请求中的组、签发者、审批器日志；重新生成 Token 不能补出缺少的角色绑定。

## 4. kubelet 配置 {/* #kubelet-配置 */}

kubelet 作为节点代理，需要正确配置 bootstrap kubeconfig 及相关启动参数。

### 4.1 创建 Bootstrap Kubeconfig {/* #创建-bootstrap-kubeconfig */}

由受信的节点安装流程把 API 地址、可信 CA 和限时凭据写入受保护的引导文件。正式 kubeconfig 与引导文件分开，前者指向节点自身证书和私钥。不要把已入群节点的私钥复制到新机器，也不要把令牌作为明文命令行参数留在进程列表里。

### 4.2 kubelet 启动参数 {/* #kubelet-启动参数 */}

在服务单元和启动日志中确认 `--bootstrap-kubeconfig`、`--kubeconfig`、`--cert-dir`、`--config` 的实际路径。前两项指向身份文件，最后一项指向运行参数。下面是 [KubeletConfiguration](https://kubernetes.io/docs/reference/config-api/kubelet-config.v1beta1/) 片段，假定已经有服务端证书审批方案：

```yaml
apiVersion: kubelet.config.k8s.io/v1beta1
kind: KubeletConfiguration
rotateCertificates: true
serverTLSBootstrap: true
```

| 连接 | 谁出示这里讨论的证书 | 开关和观察点 |
|---|---|---|
| kubelet → API Server | kubelet 作为客户端，更新 Node 和 Lease | `rotateCertificates`，客户端 CSR 与本地轮换文件 |
| API Server → kubelet | kubelet 作为 HTTPS 服务端，为日志等请求提供端点 | `serverTLSBootstrap`，服务端 CSR、CA 和实际访问地址的 SAN |

### 4.3 证书轮转功能 {/* #证书轮转功能 */}

[客户端轮换](https://kubernetes.io/docs/tasks/tls/certificate-rotation/)通常在证书有效期还剩 30% 到 10% 之间发起，按实际签发的时长计算。若证书有效期为 100 天，约在使用第 70 至 90 天间开始申请，而不是固定在到期前一天。短有效期能缩短凭据暴露窗口，也会缩短排查签发链故障的时间。

```bash
sudo journalctl -u kubelet --since '-30 min' --no-pager
sudo readlink -f /var/lib/kubelet/pki/kubelet-client-current.pem
sudo openssl x509 -in /var/lib/kubelet/pki/kubelet-client-current.pem \
  -noout -subject -issuer -serial -dates
```

路径按 kubeadm 常见布局举例。先核实 kubelet 正式配置实际引用的是轮换文件还是旧的内嵌证书。即使新文件已经生成，也不能从软链接单独断定当前连接使用了它。

## 5. 手动管理 CSR {/* #手动管理-csr */}

### 5.1 查看证书请求 {/* #查看证书请求 */}

```bash
kubectl get csr -o custom-columns='NAME:.metadata.name,USER:.spec.username,SIGNER:.spec.signerName,STATE:.status.conditions[*].type'
kubectl get lease -n kube-node-lease worker-a -o jsonpath='{.spec.renewTime}{"\n"}'
```

例如 Lease 持续刷新，但 `kubectl logs` 明确报节点 IP 不在证书 SAN 中。前者是节点主动向外写，后者需要控制面回连。在启用后端证书校验的环境里，核对 API Server 访问的是哪个 Node 地址、该端口实际提供的证书及其信任链。若返回的是 403，应转查请求者读取 `pods/log` 的权限和[节点端认证授权](https://kubernetes.io/docs/reference/access-authn-authz/kubelet-authn-authz/)，不能把每个错误都归到续期。

### 5.2 手动审批证书 {/* #手动审批证书 */}

按[管理集群中的 TLS](./05-管理集群中的TLS.md)解码请求。若登记地址只有 `192.0.2.11`，申请却额外包含 `192.0.2.12`，先核对地址变更记录和可信资产源。仅凭 CSR 自报的节点名、处于 Pending 的时长或申请人的组名都不应批准。

## 6. 最佳实践 {/* #最佳实践 */}

在生产环境中，建议遵循以下最佳实践以提升安全性和可维护性：

| 类别         | 建议与说明                                         | 具体举例或工具         |
|--------------|----------------------------------------------------|-----------------------|
| 安全性       | 定期轮转 bootstrap token，不同环境使用不同 token    | —                     |
| 监控         | 监控 CSR 请求和证书过期情况                        | Prometheus、Alertmanager |
| 自动化       | 使用自动审批控制器，减少手动操作                    | 内置 csrapproving 控制器 |
| 备份 | 在独立受控环境保护签发密钥，验证恢复授权 | etcd 快照不等于控制面 PKI 文件备份 |
| 权限控制     | 严格控制能审批 CSR 的用户和服务账号权限             | RBAC                  |

## 7. 总结 {/* #总结 */}

通过正确配置 TLS Bootstrap，可以大大简化 Kubernetes 集群中 kubelet 证书的管理工作，提高集群的安全性和可维护性。自动化证书签发与轮转机制，配合合理的权限与监控策略，是保障大规模集群安全运行的关键。

## 8. 参考资料 {/* #参考文献 */}

- [TLS Bootstrapping for Kubelet](https://kubernetes.io/docs/reference/access-authn-authz/kubelet-tls-bootstrapping/)
- [Certificates API - kubernetes.io](https://kubernetes.io/docs/reference/access-authn-authz/certificate-signing-requests/)
- [Kubernetes RBAC - kubernetes.io](https://kubernetes.io/docs/reference/access-authn-authz/rbac/)
