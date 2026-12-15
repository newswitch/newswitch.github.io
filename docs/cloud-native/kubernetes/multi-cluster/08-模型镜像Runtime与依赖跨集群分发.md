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
