---
title: "Fluid 数据集编排：从预热完成到训练读到样本"
sidebar_label: "08. Fluid 数据集与缓存排障"
sidebar_position: 8
description: "沿源 PVC、Dataset、Runtime、DataLoad 与 FUSE 追踪一个训练分片，判断缓存亲和、缩容、回源和重挂载问题。"
tags: [Kubernetes, Fluid, 分布式缓存, 数据加载, AI训练]
---

# Fluid 数据集编排：从预热完成到训练读到样本

两台节点各跑 4 个训练进程。预热任务显示 `Complete`，第一轮训练也正常。换了一台节点后，同样的代码、同一份数据，为什么新节点上的进程总是最后到达同步点？

先拿一个样本做追踪。本文假设 `train` 命名空间下有一个源 PVC `corpus-origin`，其中 `/releases/v13` 已只读发布。训练需要读出 `train/part-003.tar`。下文的名称、容量和观测值是教学示例，配置以 ACK 的 JindoRuntime 为例；其他环境先核对实际安装的 [Fluid 资源定义](https://github.com/fluid-cloudnative/fluid/blob/master/docs/en/dev/api_doc.md)与引擎能力。

## 1. 三种 Worker 和两条路径

训练 Worker 是执行任务的进程或副本；PyTorch DataLoader Worker 负责读取、解析样本；缓存 Worker 保存并提供数据块。它们各有自己的并发度。训练用了 8 张卡，不代表要配 8 个缓存 Worker。

```mermaid
flowchart TD
  subgraph control["控制面：声明期望与协调资源"]
    D["Dataset：源与挂载点"] --> C["Fluid 控制器"]
    R["Runtime：引擎与容量"] --> C
    C --> V["应用 PVC 与挂载配置"]
    C --> W["缓存 Worker"]
    L["DataLoad：预热范围"] --> T["加载任务"]
    T -.-> W
  end
  subgraph read["数据面：训练进程读取一个分片"]
    P["训练容器内的读取进程"] --> F["节点文件客户端 FUSE"]
    F --> M["查询元数据与块位置"]
    F --> H["查找缓存块"]
    H -->|命中| W
    H -->|未命中且支持回源| S["源文件系统或对象存储"]
  end
  V -.-> F
```

实线表示本例的协调关系或读取依赖，不表示每个字节都经过控制器。节点插件负责把文件系统挂进 Pod；应用发出 `open/read` 后，文件客户端才处理路径查找和读取。页缓存可能让部分读取不必出节点。具体由谁回源、缓存是否跨节点共享，取决于引擎。这里的 DataLoad 是预热任务，不是 PyTorch 的 DataLoader。

## 2. 从应用文件名反查源数据

### 2.1 为什么会有两个 PVC

按 [ACK 复用源 PVC 的示例](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/accelerate-pv-storage-volume-data-access)，把一个目录映射为 Dataset 的根。这里只列出路径相关字段，并假设已配置同名的兼容 Runtime。

```yaml
apiVersion: data.fluid.io/v1alpha1
kind: Dataset
metadata:
  name: corpus-v13
  namespace: train
spec:
  mounts:
    - name: corpus
      mountPoint: pvc://corpus-origin/releases/v13
      path: /
  accessModes: [ReadOnlyMany]
```

| 从哪一侧观察 | 本例应看到什么 |
| --- | --- |
| 后端文件系统 | 源 PVC `corpus-origin` 的 `/releases/v13/train/part-003.tar` |
| Dataset 和预热任务 | 已从 v13 开始计算，目标为 `/train/part-003.tar` |
| 训练 Pod | 使用 Dataset 对应的 PVC `corpus-v13`，挂到 `/data`，不设 `subPath` |
| 训练进程 | 打开 `/data/train/part-003.tar` |

如果训练直接挂 `corpus-origin`，代码仍有可能读到正确数据，但绕开了这套缓存。如果预热写成 `/data/train`，却把容器内挂载前缀算进任务，就可能预热不存在或完全不同的目录。多个挂载点需要再核对每个挂载点的映射，不能沿用这个单根目录的拼法。

### 2.2 换主机后，同名目录为什么变空

[主机目录作为数据源](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/accelerated-host-directory-data-access)的示例使用 `local:///mnt/corpus` 这样的绝对路径。它描述的是节点看到的目录，不负责在节点间复制数据。A 节点这里挂着远端文件系统，B 节点这里只是同名空目录，路径字符串仍然相同。

对比需要访问源的各组件所在节点、挂载类型、源标识与同一份清单摘要。先确认节点确实已挂载，再判断缓存是否过期。限制相关组件只落在具备挂载的节点上可以防止读错，但同时缩小了可调度集合。如果源本来就在单机盘上，缓存副本不能替代它的备份。参见[本地卷与节点亲和](../ai-workloads/03-本地NVMe与Local-PV实践.md)。

## 3. 预热成功到底能证明什么

### 3.1 一次加载、定时同步与版本发布

[DataLoad 的一次与周期策略](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/update-dataset-data-periodically-by-using-dataload)解决“何时开始加载哪些数据”。例如在首轮只预热训练子目录：

```yaml
apiVersion: data.fluid.io/v1alpha1
kind: DataLoad
metadata:
  name: warm-v13
  namespace: train
spec:
  dataset:
    name: corpus-v13
    namespace: train
  policy: Once
  loadMetadata: true
  target:
    - path: /train
      replicas: 1
```

`loadMetadata` 在该示例中要求先同步元数据；`target` 限定读取范围，`replicas` 表达目标缓存副本数。定时更新可用 `policy: Cron` 配合 `schedule`。运行前以所装引擎与 CRD 为准。比如 `schedule: "0 * * * *"` 意味着按整点触发，10:01 发布的内容可能到 11:00 才开始同步，还要等任务执行。不要让一组同步训练进程分别在不同时间解析可变的 `latest`。

更可靠的发布顺序是：先写全 v14 分片，核对数量和摘要，再发布不可变清单；预热 v14 的目标子集；新作业显式引用 v14，旧作业继续使用 v13。回退时保留旧清单和真实对象。只读访问模式并不阻止另一个拥有后端写权限的发布者覆盖对象。

```bash
kubectl api-resources --api-group=data.fluid.io
kubectl explain dataload.spec --api-version=data.fluid.io/v1alpha1
kubectl -n train get datasets.data.fluid.io corpus-v13
kubectl -n train get dataloads.data.fluid.io warm-v13
kubectl -n train get jindoruntimes.data.fluid.io corpus-v13
kubectl -n train get pvc corpus-origin corpus-v13 -o wide
kubectl -n train get pods -o wide
```

如果 API 发现里没有相应类型，先核对集群上下文、安装的 CRD 与权限；没有某种 Runtime 不等于源数据消失。若任务完成，仍应核对本次执行时间、目标路径、读取版本以及当前缓存驻留量。运行结束后发生的逐出、节点替换都不会被过去的成功记录排除。

### 3.2 缓存扩缩容：两种副本数不能混算

[缓存介质与容量策略](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/best-practices-for-optimizing-fluid-data-caching-strategies)里 Runtime 的 `spec.replicas` 描述缓存 Worker 数，单个 Worker 的 `tieredstore.levels[].quota` 描述该层预算。它们和上面的预热副本数各自控制不同的东西。

假设 4 个 Worker，每个 200 GiB 同层配额，按 80% 使用水位规划。忽略元数据开销且分布均衡，可用预算约为 `4 × 200 × 0.8 = 640 GiB`。若引擎支持并实际保留两份完整副本，300 GiB 热集需要 600 GiB。缩到 3 个 Worker 后只剩 480 GiB 预算，缺 120 GiB。即便预热任务曾经完成，也不能期待持续双副本命中。

扩容先确认新 Worker 被调度、挂到了正确介质、实际有块流入，再检查热点和远端流量；新增空节点不等于已有块自动均衡。缩容则要事先算剩余容量与源端可承受的突发带宽，确认引擎支持的迁移或重载方式。若未命中持续抬升，先停止继续缩减并核对热点，不能靠无限并发预热追赶。

## 4. 换节点后，先比较缓存位置和实际流量

### 4.1 调度偏好能不能保证本地命中

[ACK 缓存亲和调度](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/data-cache-affinity-scheduling-optimization)通过准入 Webhook 向 Pod 注入亲和信息，可以表达同节点、同可用区、同地域的偏好。文档列出了适用的集群类型和与部分弹性调度策略的互斥条件。应用自身已有相关拓扑配置时，还要检查是否跳过了对应注入。自建集群有 Kubernetes 调度器，不代表也有这个 Webhook。

```bash
kubectl -n train get pod train-1 -o jsonpath='{.spec.nodeName}{"\n"}{.spec.nodeSelector}{"\n"}{.spec.affinity}{"\n"}'
kubectl get nodes -L topology.kubernetes.io/zone
kubectl -n train get pods -o wide
```

对比任务模板与**创建后的 Pod**。没有出现预期偏好，查准入与匹配条件；有偏好却落到远端，先看本地 GPU、资源请求、污点与组调度约束；落到缓存节点却仍回源，查这个 Worker 上是否有本轮恰好需要的块。把偏好改成硬约束，也可能使训练组长时间凑不齐。

### 4.2 一张 99% 的图能说明什么

先看[监控接入范围](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/enable-monitoring-for-the-fluid-components)。ACK 文档区分控制面和缓存系统监控，后者的大盘有引擎限制。控制器没有报错，不等于客户端读得快。没有采集到某个实例的序列也不等于该实例回源为零。

参考 [Fluid 监控大盘](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/fluid-dashboard-introduction)，取同一时间窗、同一数据集、同一层的读取量。假设每个请求要的字节都能按来源互斥分类，下面是便于计算的示例，并非产品原始指标：

| 节点 | 命中字节 | 未命中字节 | 命中占比 | 同期取数等待 P95 |
| --- | ---: | ---: | ---: | ---: |
| A | 99 GiB | 1 GiB | 99% | 6 ms |
| B | 1 GiB | 9 GiB | 10% | 115 ms |

全组按字节应算 `(99 + 1) / (100 + 10) ≈ 90.9%`，不能平均两个百分比。同步训练却可能几乎每步都等 B。B 读得少也可能是等待太久没能发出更多请求，不能简单归因于分配的样本少。若指标包含预读、重试或压缩前后的不同口径，物理回源字节不能代替逻辑未命中字节；缓存命中也要区分本机与跨机。

固定同一个分片、相同样本长度与变换，对比首次读取和重复读取。第二次回源下降且等待收敛，支持冷缓存解释；回源下降、等待不变，继续看 FUSE CPU、元数据延迟、解码与进程队列；两次都大量回源，回到路径、容量、逐出与实际块放置。最后按[同一步的进程时间线](../../ai-systems/training/distributed/06-训练数据从对象存储到加速器的完整路径.md)检验这种变化是否真的缩短训练时间。

## 5. 哪一层恢复，才可以继续运行

### 5.1 文件客户端重启后，旧进程还有错误

Pod 仍是 Running，日志却出现 `Transport endpoint is not connected`。对照出错节点、FUSE 守护进程重启时间和同节点其他消费者。若新 Pod 能读、旧进程读不了，重点检查旧挂载与已打开的句柄；若所有节点都在同一文件失败，先查源对象和权限。单条错误不足以证明数据损坏。

[ACK 的 FUSE 挂载点自愈](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/fluid-fuse-recovery-feature)依赖守护进程先恢复，并有检测与修复间隔。该文档要求只读数据集、不支持 `subPath`，且提示集群内存在可读写数据集时必须关闭该功能。不能将它当成所有 FUSE 挂载的默认保证。应用应对可重试的读取设置有界退避、重新打开文件并核对身份；超过预算要把失败报告给训练协调方，不能让一个进程静默跳过坏样本。

### 5.2 缓存目录还在，为什么仍然找不到块

以 [JindoRuntime 的 Master 元数据持久化](https://help.aliyun.com/zh/ack/cloud-native-ai-suite/user-guide/jindoruntime-configuration-master-component-state-persistent-storage)为例，Master 维护挂载点和缓存元信息，Worker 保存缓存内容。若只保存 Worker 目录，Master 重建后可能缺少索引。反之，Master 使用独立持久卷、元数据目录指向该卷，仍不能找回已从 Worker 丢失的块。元数据卷也可能有可用区约束。

| 丢失的状态 | 恢复时必须确认 |
| --- | --- |
| 缓存块 | 源版本仍在、可授权读取，且引擎允许回填，回源速率可承受 |
| 挂载与块元数据 | 引擎能恢复索引或按支持的方式重建，不能凭盘上残留文件猜测有效性 |
| 源分片 | 从版本化存储或备份恢复并验证摘要，不把命中少量样本当作全量恢复 |
| 训练进度 | 从[已提交的 Checkpoint](../../ai-systems/training/distributed/04-训练任务%20Checkpoint%20与断点恢复.md)找回模型、优化器和对应数据位置 |

**回到开头的问题：** 只知道换过节点还不能认定冷缓存。先证实新旧节点读取同一个版本，再量出新节点的块来源和等待时间。如果一份文件在旧节点命中、新节点首次回源且重复读取后追平，再结合调度结果解释原因；如果两边都在本地命中，就应转查[数据加载与 H2D](./03-PyTorch-DataLoader-多进程预取Pinned-Memory与H2D.md)。
