---
title: "kubeadm 命令详解：初始化、加入、升级、证书与重置"
sidebar_label: "09. kubeadm 命令详解：初始化、加入、升级、证书与重置"
sidebar_position: 9
description: "掌握 kubeadm init/join/upgrade/token/cert/config/reset 的阶段、配置 API、HA 控制面和生产变更安全边界。"
tags: [Kubernetes, kubeadm, 集群部署, 升级, 证书]
---

# kubeadm 命令详解：初始化、加入、升级、证书与重置

`kubeadm` 引导符合社区最佳实践的 Kubernetes 控制面和节点，但不负责云资源、CNI、CSI、Ingress、监控、操作系统加固和长期集群生命周期。它按 Phase 写静态 Pod Manifest、证书、kubeconfig 与 kubelet 配置。

## 1. 版本与配置优先

```bash
kubeadm version -o short
kubelet --version
kubectl version --client
kubeadm config print init-defaults
kubeadm config validate --config kubeadm.yaml
```

生产优先版本化的 kubeadm Config API 文件，不把几十个 Flag 散落在脚本。配置 API Version 随 Kubernetes 演进，升级前迁移并验证。kubeadm/kubelet/kubectl 与控制面的 Version Skew 必须遵守官方策略。

## 2. init 与 Phase `[W]`

```bash
sudo kubeadm init --config kubeadm.yaml --dry-run
sudo kubeadm init --config kubeadm.yaml --upload-certs

sudo kubeadm init phase --help
sudo kubeadm init phase preflight --config kubeadm.yaml
```

`init` 典型阶段：Preflight → 生成 CA/证书与 kubeconfig → 写 kubelet 配置 → 生成控制面/etcd Static Pod → 等待控制面 → 上传配置 → RBAC/Bootstrap Token → Addon。Phase 可用于理解和受控恢复，不应无条件重复执行。

关键设计项：Control Plane Endpoint、Pod/Service CIDR、CRI Socket、证书 SAN、外部/堆叠 etcd、API Extra Args、Image Repository。`--ignore-preflight-errors=all` 会掩盖真正不兼容，不是安装捷径。

## 3. Token、证书密钥与 join

```bash
kubeadm token list
kubeadm token create --ttl 30m --print-join-command
openssl x509 -pubkey -in /etc/kubernetes/pki/ca.crt \
  | openssl rsa -pubin -outform der 2>/dev/null \
  | openssl dgst -sha256 -hex

sudo kubeadm join --config join-worker.yaml --dry-run
sudo kubeadm join --config join-worker.yaml
```

控制面 Join 还需 `controlPlane` 配置与受时限保护的 Certificate Key。Bootstrap Token 和 Certificate Key 都是敏感凭证，使用最短 TTL、受控分发、完成后撤销；不要把完整 Join Command 放进博客、工单或 Shell 历史。

## 4. 升级流程 `[W]`

第一个控制面节点：

```bash
sudo kubeadm upgrade plan
sudo kubeadm upgrade apply v1.36.x
```

其他控制面/工作节点：

```bash
sudo kubeadm upgrade node
```

标准顺序是：读 Release Notes/Deprecated API → etcd 快照和恢复演练 → 验证版本偏差/插件兼容 → 逐节点 Cordon/Drain → 升级 kubeadm → `upgrade plan/apply` 或 `upgrade node` → 升级 kubelet/kubectl → Restart kubelet → 验收 → Uncordon。不可跨越不支持的 Minor Version。

## 5. 证书与配置

```bash
sudo kubeadm certs check-expiration
sudo kubeadm certs renew --help
sudo kubeadm kubeconfig user --help
sudo kubeadm config images list --config kubeadm.yaml
sudo kubeadm config images pull --config kubeadm.yaml
```

证书续期后，相关控制面组件必须重新加载新证书。不要默认 `renew all` 就完成；确认外部 CA、Kubeconfig Embedded Cert、Static Pod 重启和每个 Endpoint 的证书序列号/有效期。

`check-expiration` 的关键列为证书对象、到期时间、剩余有效期、CA 与是否外部管理，示意如下，日期并非本集群实测：

```text
CERTIFICATE   EXPIRES                  RESIDUAL TIME  CERTIFICATE AUTHORITY  EXTERNALLY MANAGED
apiserver     Dec 15, 2027 00:00 UTC    364d           ca                     no
```

多控制面要逐节点核对，LB 后一次成功连接只能证明命中的那个后端。外部管理证书不应默认由 kubeadm 自动续期；磁盘证书更新也不证明进程已经加载它。验收需比较各实际 Endpoint 呈现的证书与磁盘记录。

### 5.1 为什么续期成功后，仍有一部分请求报过期

假设两台控制面共用 `api.example.com`，四层负载均衡透传 TLS。先在各控制面读本机证书，再从有权连接的机器直连各个后端，仍按客户端使用的域名验证。以下为 Bash 示例，替换示例地址、名称和可信 CA 路径：

```bash
sudo openssl x509 -in /etc/kubernetes/pki/apiserver.crt \
  -noout -serial -dates -ext subjectAltName

set -o pipefail
openssl s_client -connect 192.0.2.11:6443 -servername api.example.com \
  -CAfile /etc/kubernetes/pki/ca.crt -verify_hostname api.example.com \
  -verify_return_error </dev/null |
  openssl x509 -noout -serial -dates -ext subjectAltName
```

第二条管道可能因验证失败而没有可解码的证书，保留第一段的错误信息。`-servername` 送出 SNI，`-verify_hostname` 才验证名称。若入口本身终止 TLS，入口证书与后端证书本来就可能不同。

| 同一后端的证据 | 判断 |
|---|---|
| A 磁盘和握手都返回新序列号；B 磁盘仍是旧号 | A 的续期不代表 B 完成，按节点查管理权限和续期记录 |
| B 磁盘是新号，握手仍是旧号 | 查证书挂载路径、进程是否重载、实际连到哪个监听器 |
| 两台均未过期，但新 VIP 域名校验失败 | 检查 SAN。按原证书属性续期不会自动补上新地址 |

`check-expiration` 不覆盖常规自动轮换的 kubelet 客户端证书。外部 CA 需走外部签发流程；本地管理的多控制面按节点安排重载，先验证一台的就绪与服务，再推进下一台。静态 Pod 的配置由本机 kubelet 管理，删除 API 中的镜像 Pod 不是可靠的重载方式。详见[kubeadm 证书管理](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-certs/)和[节点证书引导](../security/cluster/07-TLS-Bootstrap.md)。

## 6. reset `[D]`

```bash
sudo kubeadm reset --dry-run
sudo kubeadm reset --cri-socket unix:///run/containerd/containerd.sock
```

Reset 尽力回滚本机 kubeadm 管理状态，但不会自动清理所有 CNI 配置、iptables/nftables/IPVS、用户 kubeconfig、外部 etcd 数据和持久卷。它可能让节点永久离开集群；先确认主机身份、控制面/etcd Quorum、数据备份和重建路径。

## 7. 常见失败

| 阶段 | 排查 |
|---|---|
| Preflight | Swap、端口、内核模块/sysctl、CRI、Hostname/DNS、残留文件 |
| 控制面超时 | `crictl ps/logs`、kubelet journal、Static Pod Manifest、证书 SAN |
| Join Discovery 失败 | Token TTL、CA Hash、Endpoint/DNS/防火墙/时间 |
| CNI 未就绪 | kubeadm 不安装网络插件，检查 Pod CIDR 与 CNI 配置 |
| Upgrade Plan 阻止 | Version Skew、配置迁移、集群健康、Addon/CRI 兼容 |
| 续证后仍过期 | 组件未重载、外部 LB 后端、读取了另一 kubeconfig |

## 8. 掌握标准

能解释 init 的每个 Phase；能设计短期、安全的 Join；能执行逐 Minor、逐节点升级；能证明 etcd 可恢复和控制面保持 Quorum；能明确 reset 不清理什么。

## 9. 官方参考 {/* #官方参考 */}

- [kubeadm Reference](https://kubernetes.io/docs/reference/setup-tools/kubeadm/)
- [Creating a Cluster with kubeadm](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/create-cluster-kubeadm/)
- [Upgrading kubeadm Clusters](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-upgrade/)
- [Version Skew Policy](https://kubernetes.io/releases/version-skew-policy/)
