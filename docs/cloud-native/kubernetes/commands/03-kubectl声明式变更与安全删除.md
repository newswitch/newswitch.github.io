---
title: "kubectl diff、apply、patch、edit 与 delete：声明式变更和安全删除"
sidebar_label: "03. kubectl diff、apply、patch、edit 与 delete：声明式变更和安全删除"
sidebar_position: 3
description: "理解客户端与服务端 Apply、Field Manager、Dry Run、Patch 类型、并发冲突、Finalizer 和删除传播策略。"
tags: [Kubernetes, kubectl, apply, patch, delete, Server-Side Apply]
---

# kubectl diff、apply、patch、edit 与 delete：声明式变更和安全删除

Kubernetes 变更不是“把 YAML 覆盖上去”。API Server 会完成认证、授权、默认值、准入、字段验证、并发控制和持久化；控制器再异步收敛。安全操作必须区分提交成功与业务生效。

## 1. 三种预演

```bash
kubectl create -f app.yaml --dry-run=client -o yaml
kubectl apply -f app.yaml --dry-run=server -o yaml
kubectl diff -f app.yaml
```

客户端 Dry Run 主要验证本地解析/生成；服务端 Dry Run 会经过 API Server、OpenAPI 与支持 Dry Run 的 Admission；`diff` 比较存量对象与拟提交结果。三者都不会证明新 Pod 能调度、镜像能拉取、探针能通过。

### 1.1 预演通过，为什么发布工具仍然报冲突

假设 GitOps 用服务端应用（SSA）管理 demo 命名空间的 Deployment。有人在本地跑了默认的 `kubectl apply --dry-run=server`，结果正常。但这只指定了**在哪里预演**，没有指定**用哪种更新方法**。要复核发布工具的请求，需要对齐集群、实际身份、渲染后的输入、应用模式和字段管理者。

```bash
# 假定 app.yaml 只含 demo 中的 web，不含 Secret；名称以实际交付工具为准
kubectl -n demo apply --server-side --field-manager=release-controller \
  --validate=strict --dry-run=server -f app.yaml -o yaml
kubectl -n demo diff --server-side --field-manager=release-controller -f app.yaml
```

`--server-side` 选 SSA，`--dry-run=server` 让服务端处理而不持久化本次目标对象，`--validate=strict` 请求严格校验未知或重复字段，能力仍取决于服务器与 Schema。字段管理者是所有权记录的名称，**不是登录身份**。预演同样需要对应权限，成功不锁定对象，也不会真的创建副本。

在流水线中区分 [diff 的退出码](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_diff/)：0 无差异，1 有差异待评审，大于 1 为命令或比较过程失败。既不要把 1 一律当成故障，也不要用 `|| true` 吞掉权限或连接错误。差异输出仍可能带敏感内容。

## 2. Apply 与字段所有权 `[W]`

```bash
kubectl apply -f app.yaml
kubectl apply -k overlays/prod
kubectl apply --server-side --field-manager=platform-gitops -f app.yaml
kubectl get deploy inference -o yaml --show-managed-fields
```

Client-Side Apply 传统上依赖 last-applied annotation；Server-Side Apply（SSA）由 API Server 在 `managedFields` 记录 Field Manager。发生冲突说明另一 Manager 拥有该字段，应协调所有权；`--force-conflicts` 会夺取字段，不是常规消除报错手段。

常用参数：`-f/--filename`、`-k/--kustomize`、`-R/--recursive`、`--prune`、`--selector`、`--server-side`、`--field-manager`、`--force-conflicts`、`--validate`、`--dry-run`。`--prune` 可删除未出现在输入集合中的对象，必须设置严格作用域并在测试环境演练。

### 2.1 只想发镜像，为什么碰到了副本数

模板把 `spec.replicas: 3` 固定在文件中，HPA 已把线上目标改为 8。先看是哪个字段冲突，再看谁应当长期管理它。

```bash
kubectl -n demo get deploy web -o json --show-managed-fields |
  jq '.metadata.managedFields[] | select(.fieldsV1."f:spec"."f:replicas" != null) |
      {manager,operation,subresource,time}'
kubectl -n demo get hpa
```

若当前值归另一管理者，SSA 试图改成不同值就可能发生字段冲突；另一种情况是普通更新成功后，HPA 下一轮又把值改回。两者分别要查 API 返回的冲突路径和实际控制循环。若副本数归 HPA，先安排所有权交接并核对最小容量，避免唯一管理者直接删字段导致值被重置为默认数。只凭 manager 名称也不能认定是哪位用户提交，身份应看审计记录。参见 [SSA 字段管理](https://kubernetes.io/docs/reference/using-api/server-side-apply/)。

## 3. Patch 类型

```bash
kubectl patch deployment inference -n ai-prod \
  --type=merge -p '{"spec":{"replicas":4}}'

kubectl patch deployment inference -n ai-prod \
  --type=json -p='[{"op":"replace","path":"/spec/replicas","value":4}]'
```

`strategic` 使用内置类型的 Patch 策略，通常不支持 CRD；`merge` 遵循 JSON Merge Patch，数组通常整体替换；`json` 使用 JSON Patch 操作序列。修改复杂列表前先查看 Patch 语义和服务端 Dry Run。

### 3.1 更新一个容器，为什么另一个消失了

已有容器 `web:v1` 与 `proxy:v3`，清单只提供 web 的新镜像。三种补丁在 Deployment 上有不同结果：

| 补丁方式 | 容器列表的解释 | 风险 |
|---|---|---|
| strategic | 内置 containers 列表按 name 合并 | 不能假设所有列表都有这个合并键 |
| merge | 传入的数组替换整个旧数组 | proxy 会被移出模板，web 未写出的探针等也可能丢失 |
| json | 精确操作指定路径 | 下标 0 不一定是 web；先断言名字 |

```bash
kubectl -n demo patch deploy web --type=json --dry-run=server \
  -p='[{"op":"test","path":"/spec/template/spec/containers/0/name","value":"web"},
       {"op":"replace","path":"/spec/template/spec/containers/0/image","value":"registry.example/web:v2"}]' \
  -o jsonpath='{range .spec.template.spec.containers[*]}{.name}{" "}{.image}{"\n"}{end}'
```

**问题：** 预演中 test 通过，正式提交可以省略 test 吗？

**答案：** 不能。两次请求之间列表可能改变，应在同一次实际补丁里保留前置断言。若还要求不能覆盖别人发布的新镜像，要同时断言旧镜像或对象版本。对照[官方补丁任务](https://kubernetes.io/docs/tasks/manage-kubernetes-objects/update-api-object-kubectl-patch/)。

## 4. edit、replace 与并发

```bash
KUBE_EDITOR=vim kubectl edit deployment inference -n ai-prod
kubectl replace -f object-with-current-resourceVersion.yaml
```

`edit` 适合紧急、可审计的小变更，但容易绕过 GitOps；保存时 ResourceVersion 保护并发。`replace` 提交完整对象，遗漏字段可能被删除。生产配置应尽快回写声明式源，否则控制器/GitOps 会把现场修改覆盖。

## 5. 删除语义 `[D]`

```bash
kubectl delete -f app.yaml --dry-run=server
kubectl delete pod inference-abc -n ai-prod --wait=true --timeout=2m
kubectl delete deployment inference -n ai-prod --cascade=foreground
```

重要参数：`--grace-period`、`--wait`、`--timeout`、`--cascade=background|foreground|orphan`、`--ignore-not-found`、`--force`。删除先设置 `deletionTimestamp`，Finalizer 完成清理后对象才消失。强制删除只从 API 视角移除对象，节点上的进程可能仍运行，会造成重复实例或数据损坏。

## 6. 变更验收

```bash
kubectl rollout status deployment/inference -n ai-prod --timeout=5m
kubectl get deployment,rs,pod -n ai-prod -l app=inference
kubectl events -n ai-prod --for deployment/inference
```

同时验证业务 SLI、错误率、延迟、资源和依赖，而不是只看 Available Replica。保存变更前后 Generation、ObservedGeneration、Revision、镜像 Digest 和时间。

## 7. 常见失败

| 现象 | 处理 |
|---|---|
| Conflict | 读取最新对象，确认 Field Manager/ResourceVersion，重新合并意图 |
| Admission Denied | 按 Webhook/Policy 原因修 Manifest，不要直接绕过策略 |
| apply 成功但不收敛 | 查 Controller Condition、Pod/Event、配额和依赖 |
| 删除卡住 | 查看 Finalizer、Owner、控制器和外部资源；确认语义后再处理 |
| GitOps 反复改回 | 修改 Git 源并由同一 Field Manager 交付 |
| `--force` 后出现重复 Pod | 旧节点进程未停止；隔离节点并从 CRI/进程层确认 |

## 8. 掌握标准

能解释 Client Dry Run、Server Dry Run、Diff 的区别；能选择 SSA 和 Patch 类型；能处理字段所有权冲突；能描述 Graceful Deletion、Finalizer、Propagation；所有变更都有预演、回滚和业务验收。

## 9. 官方参考 {/* #官方参考 */}

- [Server-Side Apply](https://kubernetes.io/docs/reference/using-api/server-side-apply/)
- [kubectl apply](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_apply/)
- [kubectl patch](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_patch/)
- [kubectl delete](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_delete/)
