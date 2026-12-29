---
title: "helm 命令详解：Chart、Release、升级、测试与回滚"
sidebar_label: "07. helm 命令详解：Chart、Release、升级、测试与回滚"
sidebar_position: 7
description: "掌握 Helm v4 命令模型、Chart 与 Release、Values 合并、模板验证、OCI Registry、升级回滚和生产安全边界。"
tags: [Kubernetes, Helm, Chart, Release, OCI, GitOps]
---

# helm 命令详解：Chart、Release、升级、测试与回滚

Helm 把一组模板、默认值、依赖和元数据打包为 Chart，再把一次安装实例记录为 Release。Helm v3/v4 都是客户端架构，通过 kubeconfig 访问 API Server；它不是持续对账控制器，命令结束后不会像 GitOps Controller 那样长期纠偏。

## 1. 版本、环境与目标 `[R]`

```bash
helm version
helm env
helm help
helm list -A
kubectl config current-context
```

Helm v4 已成为当前主版本，但很多生产平台仍使用 v3。插件、SDK、Values、命令参数和 Chart 行为要按实际版本验证。常用全局参数包括 `--kube-context`、`-n/--namespace`、`--kubeconfig`、`--repository-cache`、`--registry-config`、`--debug`、`--timeout` 和 `--qps/--burst-limit`。

## 2. 仓库、OCI 与 Chart 检查

```bash
helm repo add internal https://charts.example.com --force-update=false
helm repo update
helm search repo internal/inference --versions
helm show chart internal/inference --version 2.4.1
helm show values internal/inference --version 2.4.1
helm pull internal/inference --version 2.4.1 --verify

helm registry login registry.example.com
helm pull oci://registry.example.com/charts/inference --version 2.4.1
```

Repository Index 和 OCI Registry 是两种分发方式。生产锁定 Chart Version 与 Digest/Provenance，验证 TLS、签名和来源；不要使用无版本的漂移引用。Helm v4 的 Registry Login 要求与当前文档一致地使用 Registry Domain。

## 3. Values 优先级与渲染

```bash
helm show values ./chart > defaults.yaml
helm lint ./chart -f values-prod.yaml
helm template inference ./chart \
  -n ai-prod \
  -f values-common.yaml \
  -f values-prod.yaml \
  --set-string image.tag='2026.08.12' > rendered.yaml

kubectl apply --dry-run=server -f rendered.yaml
```

后出现的 Values 覆盖先出现的值。常见来源：Chart 默认 `values.yaml` → 多个 `-f/--values` → `--set`、`--set-string`、`--set-file`、`--set-json`。数组和类型转换容易出错；复杂配置放版本化 Values 文件，Secret 使用外部密钥流程，不放命令行历史。

`helm template` 只完成本地模板渲染，不能完全模拟 API 默认值、Admission、已有 Release 和 `lookup` 的在线行为。再用 Server Dry Run、Policy 和测试集群验证。

## 4. 安装与升级 `[W]`

下面是两种写操作示例，按需选用。使用 Helm 4 语法；旧脚本中的 `--atomic` 和 `--force` 不要机械复制。先用 `helm upgrade --help` 核实客户端能力。

```bash
helm install inference oci://registry.example.com/charts/inference \
  --version 2.4.1 -n ai-prod --create-namespace \
  -f values-prod.yaml --wait --timeout 10m

helm upgrade --install inference oci://registry.example.com/charts/inference \
  --version 2.4.1 -n ai-prod \
  -f values-prod.yaml --rollback-on-failure --timeout 10m
```

按 [Helm 4 升级参数](https://helm.sh/docs/helm/helm_upgrade/) 逐项看：

- `--wait` 单独使用时选择 watcher 等待策略，省略时通常只等钩子；配合 `--wait-for-jobs` 可等待普通 Job。这里的等待范围不是全部应用状态。
- `--rollback-on-failure` 在升级失败时尝试退回之前成功的发布，默认启用 watcher 等待。首次安装没有历史成功版本可恢复。`--cleanup-on-fail` 针对本次升级中新建的资源，两者不是同一操作。
- `--reuse-values` 可能带回废弃参数；`--reset-values` 从 Chart 默认值重新合并。`--force-conflicts` 涉及服务端应用的字段冲突，`--force-replace` 采取替换更新，风险不同，不用它们掩盖管理权冲突。

等待成功不等于业务 SLO 正常。CRD 的升级/删除、Hook、不可变字段和数据库迁移必须单独设计。

## 5. Release 证据、测试与回滚

```bash
helm list -n ai-prod
helm status inference -n ai-prod
helm history inference -n ai-prod
helm get values inference -n ai-prod --all
helm get manifest inference -n ai-prod
helm get hooks inference -n ai-prod
```

[Helm 4 列表](https://helm.sh/docs/helm/helm_list/)默认包含各状态，注意命名空间和分页。读取 Values、Manifest、Hook 可能暴露敏感配置，仅在授权环境使用，分享时要脱敏。

接下来是两种独立写操作，测试可能创建工作负载；回退前须确认历史修订号和数据兼容性：

```bash
helm test inference -n ai-prod --logs --timeout 10m
```

```bash
helm rollback inference 11 -n ai-prod --wait --timeout 10m
```

`helm get` 读取已记录 Release，适合和新渲染结果对比。回滚恢复历史 Manifest/Values，但不自动回滚外部数据库、PVC 数据、CRD Schema 和已删除镜像。

## 6. 卸载与保留 `[D]`

```bash
helm uninstall inference -n ai-prod --dry-run
```

下面才是会删除资源的命令。`--keep-history` 保留的是发布记录，不是运行中的实例。

```bash
helm uninstall inference -n ai-prod --wait --timeout 10m --keep-history
```

卸载删除 Release 管理的对象，但受 Hook、Keep Policy、Finalizer 与外部资源影响。PVC/CRD/云资源是否删除取决于模板和控制器，必须先审阅渲染清单与所有权。

## 7. Chart 开发

```bash
helm create inference
helm dependency update ./inference
helm dependency build ./inference
helm package ./inference --sign --key '<key-name>' --keyring '<keyring-file>'
helm verify inference-2.4.1.tgz
helm push inference-2.4.1.tgz oci://registry.example.com/charts
```

`dependency update` 根据约束解析并更新 Lock，`dependency build` 按 Lock 重建依赖。CI 中提交 Lock、固定依赖、扫描模板与镜像、验证签名，避免每次构建解析出不同版本。

## 8. 常见失败

| 现象 | 排查 |
|---|---|
| another operation in progress | 查看 Release History/Secret，确认上一次操作是否真的结束，不直接删状态 |
| upgrade timeout | Pod/Job/Hook/Event、探针、调度、PVC 和 Admission |
| 模板成功但安装失败 | Server Schema、准入策略、权限、CRD 是否先存在 |
| 回滚失败 | 不可变字段、Hook、外部迁移、历史 Chart/镜像不可用 |
| Values 未生效 | 合并优先级、类型、数组覆盖、模板是否实际引用 |
| CRD 没升级 | Helm 对 `crds/` 生命周期有特殊处理，按 Chart 文档独立管理迁移 |

### 8.1 升级控制器后，新字段为什么仍被拒绝

例如安装一个带自定义资源的存储插件。Chart 有三组独立状态：Release 保存的模板和参数、API Server 已登记的 CRD、控制器与 Webhook 正在运行的版本。先在有权限的环境核对：

```bash
helm history storage-driver -n storage-system
helm show crds ./storage-driver
kubectl get crd datasets.example.org -o jsonpath='{.spec.versions[*].name}{" / "}{.status.storedVersions}{"\n"}'
kubectl get deploy -n storage-system -o wide
```

以上名称是示例。`helm show crds` 读取本地包，不是查询在线 CRD。按 [Helm 的 CRD 管理规则](https://helm.sh/docs/chart_best_practices/custom_resource_definitions/)，放在 `crds/` 中的定义有特殊安装顺序，已存在的定义不会因普通升级而自动更新。还要检查是否由独立 Chart 或外部流程接管；不能把这个规则套到所有模板化安装方式上。

若发布记录为 deployed，新控制器也已就绪，先比较在线 schema 是否接受该字段、目标版本是否 served、转换服务是否可达，再核对控制器是否真的处理该字段。反向回滚 Deployment 也不会自动把已经写入的新格式对象转换回旧格式。涉及存储版本变更时，先验证旧控制器能读写、转换服务可用并有可恢复备份，不能靠删除 CRD 解决版本冲突。

### 8.2 历史修订能找到，为什么不能直接回滚

假设修订 11 的程序只认识 v1，修订 12 开始使用 v2。按下列次序对照，前两条读取发布历史，第三条读取集群实际注册状态：

```bash
helm history db-controller -n db-system
helm get manifest db-controller -n db-system --revision 11
kubectl get crd databases.example.com -o json |
  jq '{versions:[.spec.versions[]|{name,served,storage}],recorded:.status.storedVersions}'
```

历史清单能帮助定位当时的工作负载和镜像，但不能据此推断程序支持的 API，更不能推断 CRD 的历史副本已随之备份。若 `v1.served=false`，旧程序可能连资源都列不出。若仍提供 v1，也要验证新字段经旧客户端回写后能保留。尤其要检查转换服务是否与控制器在同一部署，避免把唯一能读历史对象的程序同时换掉。

参见[版本往返与存储迁移](../architecture/08-CRD版本转换与存储迁移.md)、[Helm 回退命令](https://helm.sh/docs/helm/helm_rollback/)及[卸载边界](https://helm.sh/docs/helm/helm_uninstall/)。

## 9. 掌握标准

能区分 Chart、Release、Revision；能证明最终 Values 与渲染 Manifest；能设计原子升级以外的业务回滚；能处理 Hook/CRD/PVC 边界；能把 Release 证据与 Kubernetes 对象状态关联。

## 10. 官方参考 {/* #官方参考 */}

- [Helm Commands](https://helm.sh/docs/helm/)
- [Helm Chart Template Guide](https://helm.sh/docs/chart_template_guide/)
- [Helm v4 Overview](https://docs.helm.sh/docs/overview/)
