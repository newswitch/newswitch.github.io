---
title: "Volcano：Kubernetes 上的批处理和高性能计算调度器"
sidebar_label: "10. Volcano：Kubernetes 上的批处理和高性能计算调度器"
sidebar_position: 10
description: "Volcano 是一个专为高性能计算（HPC）和大规模批处理任务设计的 Kubernetes 调度器扩展，提供先进的调度策略和资源管理功能。"
tags: [Kubernetes, 部署应用, PartII, 学习路线]
---

# Volcano：Kubernetes 上的批处理和高性能计算调度器

八个 worker 各申请一张 GPU，必须等八个进程会合后才能训练。现在只有七张空卡。如果先让七个 Pod 占着设备，第八个可能一直等不到。另一个任务也只拿到部分资源时，两边都没有产出。

## 1. 项目背景与设计目标 {/* #项目背景与设计目标 */}

普通单 Pod 调度解决“这份 Pod 放哪”，成组调度还要回答“给这组成员分配资源，是否足够让业务开始”。Volcano 把作业、分组、队列和调度插件结合起来：可以使未达到门槛的组先等待，也可以给具有弹性的应用只设最低可用规模。门槛过高会浪费碎片资源；门槛过低可能启动一批只能等待同伴的进程。

## 2. 架构总览 {/* #架构总览 */}

```mermaid
flowchart TD
  A["Volcano Job：任务角色与副本数"] --> B["作业控制器：维护本次作业"]
  B --> C["PodGroup：成组约束"]
  B --> D["Pods：资源请求与调度器名称"]
  C --> E["Volcano Scheduler"]
  D --> E
  Q["Queue：资源份额与队列状态"] --> E
  E --> F["过滤与打分，判断整组能否放置"]
  F --> G["提交绑定，节点分别启动容器"]
  G --> H["应用会合、交换数据、写检查点"]
```

图表示对象依赖，控制器和调度器通过 Kubernetes API 观察、更新对象。准入 Webhook 可在写入时校验或补默认值；收到创建成功的回执，只证明对象已被接受。调度器负责选节点，设备交付、镜像和启动由节点侧继续处理。任何一层失败，都可能让训练没有进度。

## 3. 自定义资源（CRD）模型 {/* #自定义资源crd模型 */}

| 在哪里看 | 读什么 | 不能据此推出什么 |
|---|---|---|
| `jobs.batch.volcano.sh` | `tasks` 的角色与副本、`minAvailable`、`queue`、`schedulerName` | Job 已创建不等于所有 Pod 都能运行 |
| `podgroups.scheduling.volcano.sh` | `minMember`、`minResources`、组状态与条件 | 最低成员数不保证应用一定包含必需角色 |
| `queues.scheduling.volcano.sh` | 队列状态、资源限制、权重及分配情况 | 权重不是一组固定机器 |
| 核心 API 的 Pod | `schedulerName`、节点、事件与容器状态 | 绑定不等于进程成功会合 |

下面是一份固定四成员的声明，用短时占位进程展示资源形状。假定有 `demo` 命名空间、`default` 队列和整卡资源；它不包含训练框架、会合服务和通信测试。

```yaml
apiVersion: batch.volcano.sh/v1alpha1
kind: Job
metadata:
  name: four-workers
  namespace: demo
spec:
  schedulerName: volcano
  queue: default
  minAvailable: 4
  tasks:
    - name: worker
      replicas: 4
      template:
        spec:
          restartPolicy: Never
          containers:
            - name: worker
              image: busybox:1.37
              command: ["sleep", "60"]
              resources:
                limits:
                  nvidia.com/gpu: 1
```

同名的 `kind: Job` 有两套 API，`kubectl get jobs.batch` 查不到这份对象。核对 Job 的最低可用数和实际生成的 PodGroup 约束；不要将两个对象的字段名互换。若另有一个协调者和四个 worker，要判断角色是否必需，不能只把总数写成 4。

## 4. 调度流程与执行机制 {/* #调度流程与执行机制 */}

### 4.1 四张空卡能不能启动四个成员

A 节点剩 3 张可分配卡，B 节点剩 1 张。假设队列可用份额为 4，其他约束满足，成组策略生效。

| 工作负载 | 可行性 |
|---|---|
| 四个单卡 Pod | A 放三个、B 放一个，可满足四成员门槛 |
| 两个双卡 Pod | A 放一个、B 放不下，两个成员的门槛无法满足 |
| 四个单卡 Pod，但必须各占一台机器 | 强制反亲和要求四台节点，只有两台 |
| 四个单卡 Pod，但 B 缺少必需的节点标签 | 仅剩 A 可用，最多三个成员 |

算完再与状态比对：

```bash
kubectl get jobs.batch.volcano.sh four-workers -n demo -o yaml
kubectl get queues.scheduling.volcano.sh default -o yaml
kubectl get podgroups.scheduling.volcano.sh -n demo \
  -o custom-columns='NAME:.metadata.name,QUEUE:.spec.queue,MIN:.spec.minMember,PHASE:.status.phase'
kubectl get pods -n demo -o wide
kubectl get events -n demo --sort-by=.metadata.creationTimestamp
```

```text
NAME           QUEUE     MIN   PHASE
four-workers   default   4     Pending
```

示意名称以实际发现的对象为准。先核对组的属主、队列是否开放和资源门槛，再读成员调度事件。若四个 Pod 都已绑定，三个 Running、一个卡在挂载，这并不推翻成组决策。成组保护的是调度阶段的资源分配，不能让四台节点上的容器原子启动，更不能自动恢复训练状态。

## 5. 插件体系（Plugin System） {/* #插件体系plugin-system */}

读取实际调度器配置时区分两部分：`actions` 是一次调度会话打算做的动作，`tiers` 中的插件为排序、过滤、打分、抢占与成组判断等提供规则。不能把某一份示例配置中的动作顺序当成所有集群的固定流程。

| 问题 | 相关机制 | 取舍 |
|---|---|---|
| 候选节点是否可用 | predicates、gang | 单个 Pod 有位置，整组未必可行 |
| 谁先获得资源 | proportion、DRF 等公平策略 | 队列份额与多资源主导份额是不同的比较尺度 |
| 可行节点中选哪台 | nodeorder、binpack | 集中放置可留出整机，也可能放大同机资源争用 |
| 是否腾出已有资源 | preempt、reclaim 等动作及其策略 | 等待旧 Pod 退出有成本，回收设备不会自动保存模型 |

比如 CPU 池 100 核、GPU 池 8 张。任务甲占 10 核和 4 张卡，主导份额为 50%；乙占 30 核和 1 张卡，主导份额为 30%。在简化的等权 DRF 比较中，乙的主导份额更低。若下一份任务需要两卡同机却没有位置，排序再靠前也无法分配。

## 6. 安装与使用 {/* #安装与使用 */}

### 6.1 通过 Helm 安装 {/* #通过-helm-安装 */}

先确认集群没有同名调度器或厂商已托管的组件。以下只展示如何选择并审阅清单，先将 `CHART_VERSION` 设为核对过兼容性的 Chart 版本：

```bash
helm repo add volcano-sh https://volcano-sh.github.io/helm-charts
helm search repo volcano-sh/volcano --versions
helm show chart volcano-sh/volcano --version "$CHART_VERSION"
helm template volcano volcano-sh/volcano --version "$CHART_VERSION" \
  --namespace volcano-system --include-crds
```

比对 Chart 与应用版本、调度器配置、镜像来源、Webhook 证书和集群级权限。预览不会安装组件。实际采用 Helm 时，在核对 CRD 升级说明后使用同版本和审核过的 values 安装，验证以下对象。

### 6.2 使用原生 YAML 安装 {/* #使用原生-yaml-安装 */}

也可以选择对应发布标签下的安装清单。检查它是否面向开发环境，避免直接跟随开发分支或让两套安装方式同时管理一组资源。安装后的验证顺序：

```bash
kubectl api-resources --api-group=batch.volcano.sh
kubectl api-resources --api-group=scheduling.volcano.sh
kubectl get deploy,pods -n volcano-system
kubectl explain jobs.batch.volcano.sh.spec.minAvailable
kubectl get queues.scheduling.volcano.sh
```

API 存在但没有生成组，查控制器与事件；组已生成但成员长期未绑定，核对 Pod 上调度器的名称与运行中的调度器配置；API 请求在准入时就报 Webhook 不可用，先查其服务和证书。

## 7. 典型使用场景 {/* #典型使用场景 */}

固定规模 MPI 作业通常要让所有必需成员有位置；弹性训练还要把门槛与训练框架支持的最小规模对齐。互不依赖的 100 个报表分片常常应该有多少空位就跑多少，强制一次凑齐 100 个会增加尾延迟。

## 8. 与原生 Kubernetes 的区别 {/* #与原生-kubernetes-的区别 */}

普通 [batch/v1 Job](../../controllers/06-Job.md) 管理完成次数和重试；[原生调度组](../../scheduling/14-从Workload到组合PodGroup.md) 另受版本和特性开关约束。Volcano 自有的 Job、PodGroup、Queue 则由扩展组件解释。在普通 Pod 上设置 `spec.schedulerName: volcano` 只是选择调度器，不能据此认定已经创建了正确的组或接入了指定的队列。

## 9. 总结 {/* #总结 */}

**问题：** 为了赶进度，把四个 worker 的最低数改为三，能快多少？

**答案：** 如果训练程序固定等待四个 rank，前三个进程只会更早开始等待。先决定应用允许的规模，再算节点可行性，最后验证第一步迭代是否完成。对照[队列准入](../../extensions/03-scheduling/15-ElasticQuota与Koordinator和ACK任务队列.md)与[批任务执行时间线](../../controllers/12-批任务从触发到结果提交.md)。

## 10. 参考资料 {/* #参考文献 */}

[Volcano Job](https://volcano.sh/docs/concepts/volcanojob/) · [PodGroup](https://volcano.sh/docs/concepts/podgroup/) · [Queue](https://volcano.sh/docs/concepts/queue/) · [发布与安装清单](https://github.com/volcano-sh/volcano/releases)
