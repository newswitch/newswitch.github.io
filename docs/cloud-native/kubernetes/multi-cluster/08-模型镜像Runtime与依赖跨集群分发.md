---
title: "模型、镜像、Runtime 与依赖跨集群分发"
sidebar_label: "08. 模型与 Runtime 分发"
sidebar_position: 8
description: "以不可变发布清单将模型、镜像、Tokenizer、Runtime 和兼容矩阵一致地分发到多个集群。"
tags: [模型分发, OCI, Runtime, 多集群, 供应链]
---

# 模型、镜像、Runtime 与依赖跨集群分发

## 1. 发布单元

```yaml
release:
  modelRevision: "immutable-revision"
  modelManifestDigest: "sha256:..."
  imageDigest: "sha256:..."
  tokenizerDigest: "sha256:..."
  runtimeConfigRevision: "git-sha"
  hardwareProfiles: ["gpu-profile-a", "npu-profile-b"]
```

这是概念示例。真正 Schema 应版本化，并记录框架、量化、并行和 Driver/Runtime 兼容范围。

## 2. Pull 与 Replication

- 各集群按需 Pull：简单但冷启动依赖跨区域网络；
- Registry/Object Store 主动复制：启动快但占用存储且有复制延迟；
- 节点预热：最快但需要缓存容量和调度协同；
- P2P/分层分发：降低中心出口但增加一致性和安全复杂度。

## 3. 一致性

全局声明发布某版本，不代表所有集群已经具备。每个成员报告：Manifest 已验证、镜像已拉取、模型对象完整、Runtime 已安装、硬件基线兼容。只有 Ready Cluster 才接收流量或训练任务。

## 4. 带宽与并发

大模型跨区域复制需要计算：对象总量、压缩/量化、链路可用带宽、复制窗口、并发和出口费用。使用 Chunk/Multipart、断点续传、Checksum 和限速。失败只重传缺失 Chunk。

## 5. Runtime 演进

KServe ServingRuntime、Kubeflow TrainingRuntime、Slurm 容器基线等都可能演进。按版本创建新 Runtime，先在目标硬件 Canary 验证；不要原地修改导致不同集群同名 Runtime 语义不一致。

## 6. 回滚

回滚需要保留旧镜像、模型和配置，并确保旧版本仍兼容当前 Driver/固件。回滚的是完整发布单元，不是只切换模型路径。

### 6.1 镜像字段改了，为什么两个集群拿到的不是同一版

假设东区和西区都维护 infer 这个 Deployment。东区仓库的 v7 还指向索引 I，西区同步时只保留了 amd64 子清单 A。两个仓库的标签文字一样，但部署引用的根不同；即使当前都运行 A，西区也失去了直接扩到 arm64 的能力。还要检查西区能否发现并验证指向 A 的证据。

查看东区和西区各自的 Deployment 模板及修订记录。下面的命令只读；显式写出上下文可减少把两个集群混在一起的风险。

```bash
for cluster in east west; do
  echo "$cluster"
  kubectl --context "$cluster" -n demo get deploy infer \
    -o jsonpath='{range .spec.template.spec.containers[*]}{.name}{" "}{.image}{"\n"}{end}'
  kubectl --context "$cluster" -n demo rollout history deployment/infer
done
```

例如两地输出都是 `infer registry.example.com/ai/infer:v7`，只能证明模板文字相同。还要分别检查两地实际访问的仓库端点、内容摘要和运行记录。若使用不同仓库域名，即使摘要相同，也要重新验证目标路径是否匹配当地策略。

以 [kubectl set image](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_set/kubectl_set_image/) 为例，可以在本地预览给定容器更新后的模板。下面不会改集群；假设输入是单个 Deployment，且目标容器名确实是 infer。

```bash
kubectl set image -f deployment.yaml \
  "infer=${IMAGE_BY_DIGEST:?provide a verified image reference}" \
  --local -o yaml
```

检查输出中实际变化的字段。主容器更新并不自动改变负责下载模型的 init 容器。若仍把 v7 写回原来就使用 v7 的同一字段，模板没有变化，单纯改仓库里的标签不会触发一次新发布。

### 6.2 副本已经滚动，为什么还有一部分在跑旧版

对于未暂停、使用 RollingUpdate 的 Deployment，[滚动更新](https://kubernetes.io/docs/tasks/run-application/update-deployment-rolling/)允许新旧副本短时共存。设期望 3 个副本、`maxSurge: 1`、`maxUnavailable: 0`，原 3 个都可用。控制器尝试增加 1 个新副本，若新 Pod 因目标站点无法核验证明而被拒绝，旧的 3 个仍能响应流量，但新版本一个都没有上线。若 Pod 已创建却一直不 Ready，也可能看到 3 个旧副本继续服务。

区分两种情况，先看新 ReplicaSet 的创建事件，再看新 Pod 是否出现，最后分开比较更新副本数与可用副本数。即使更新副本数达到 3，也不能只凭它断言新模型可以服务。还要对照第 9 节的实际加载版本。

### 6.3 回到修订 6，能回到当时的字节吗

[kubectl rollout undo](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_rollout/kubectl_rollout_undo/) 可以选择历史修订。先确认保留了那次记录，并查看目标模板；以下只查询历史，不发起回滚。

```bash
kubectl --context east -n demo rollout history deployment/infer --revision=6
```

若修订 6 保存的是 v7，昨天该标签指 I、今天指 J，恢复旧模板仍可能拉到 J。若保存的是 I，今天的验证器也可能因为证明缺失、报告过期或签发身份变更而拒绝。若当时的配置文件和模型路径可被原地改写，恢复镜像 I 仍然不够。

因此回滚前按集群核对：修订可查 → 根及子清单可读取 → [当前准入规则可通过](../security/cluster/16-镜像签名验证与供应链准入.md) → 模型与配置仍可恢复 → 目标硬件能加载并通过推理校验。修订号只在所属工作负载内有意义，不能把东区的 6 当成西区的 6。

## 7. 安全

每个集群独立验证签名、Provenance 和 Hash；复制服务使用最小权限，只能从批准源读取并向指定前缀写入。Cache 不能因分发方便而变成跨租户可读 HostPath。

## 8. 指标

Distribution Lag、Bytes、Cache Hit、Checksum Failure、目标集群 Ready 比例、首次加载时间和回源错误。将这些指标与扩容/切流决策关联。

## 9. 用同一发布单元判断 Ready

设发布 R 同时绑定镜像 I2、模型 M2、Tokenizer T2 和运行配置 C2。A 已有 I2/M2，但缓存仍是 T1；即使模型进程能够启动，也不能把它计为 R 的可用副本。需要在临时目录下载和校验整组对象，确认完整后再发布可见的完成标志，不能让消费者读到半更新目录。

这也是为何缓存键不能只使用模型名字：同名路径可被覆盖，旧文件存在不等于版本命中。原子切换通常局限于单个存储命名空间，不会替所有集群建立分布式事务；每个成员都要独立报告本地验证结果。

**问题：所有集群的 Tag 都叫 `production`，能证明字节相同吗？**

答案：不能，可变 Tag 只是名字。要核对不可变摘要和完整发布清单，以及成员实际加载版本。

**问题：模型 M2 加载失败，只把模型路径改回 M1 就一定能回滚吗？**

答案：不一定。镜像、Tokenizer、模板、量化、Runtime 和驱动兼容性也可能变化，必须回退到验证过的完整组合。

参考：[OCI Distribution Specification](https://github.com/opencontainers/distribution-spec)、[ORAS Documentation](https://oras.land/docs/)、[Sigstore](https://docs.sigstore.dev/)。
