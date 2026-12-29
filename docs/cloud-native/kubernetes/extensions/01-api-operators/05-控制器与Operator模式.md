---
title: "控制器与 Operator 模式（Controller & Operator Pattern）"
sidebar_label: "05. 控制器与 Operator 模式（Controller & Operator Pattern）"
sidebar_position: 5
description: "控制器是 Kubernetes 自动化的核心。Operator 模式将领域知识封装为控制循环，使系统能够自动维护期望状态。本文深入讲解控制循环原理、设计模式及其在云原生和 AI 场景中的实践。"
tags: [Kubernetes, 扩展, PartII, 学习路线]
---

# 控制器与 Operator 模式（Controller & Operator Pattern）

用户把 `data/user-db` 从一个成员改成三个，API 立即返回成功。半分钟后第一个新成员才出现。这段时间内是谁在做事？如果程序中途重启，它怎样知道上次做到了哪一步？

## 1. 概述 {/* #概述 */}

[自定义资源定义](./04-CRD.md)把 `Database` 暴露成可读写的 API。控制器是另一个进程，它负责把期望变为现实。Operator 是把数据库主从关系、备份、故障接替等领域知识写进控制循环的一种方式。

## 2. 控制循环（Control Loop）机制 {/* #控制循环control-loop机制 */}

```mermaid
sequenceDiagram
    participant U as 调用方
    participant A as API Server
    participant C as 控制器
    participant D as 成员管理服务
    U->>A: 保存期望副本数 3
    A-->>U: 对象已保存
    C->>A: 列举对象并持续监听
    A-->>C: 观察到 user-db 期望为 3
    C->>D: 检查已有成员并申请缺少的成员
    D-->>C: 成员创建中
    C->>A: 更新 status，标记处理中
    C->>D: 下次调谐再查成员和健康
    D-->>C: 三个成员均已就绪
    C->>A: 更新 status，报告已就绪
```

图中让控制器在用户提交之后才启动，故意跳过“收到原始新增事件”这一步。它仍然应当能用当前状态恢复工作。若程序必须依次收到新增、扩容、成功三个事件才能工作，监听断开后就很难正确恢复。

## 3. Informer 与工作队列（Work Queue） {/* #informer-与工作队列work-queue */}

常见实现使用 [Informer](../development/05-client-go-informer源码分析.md) 维护本地对象视图，事件处理器把 `data/user-db` 这样的键放到工作队列。调谐函数取出键，再读当前对象。重连或重列举后可能重复处理，同一键的多次变化也可能合并。

### 3.1 为什么改了两次副本数，却只调谐了一次

假设前一个请求还在处理，副本数从 1 改成 3，接着又改成 2。等工作线程读到最新状态时，目标已经是 2。正常的调谐不需要为了“补做一次事件”先建到 3 再缩容。相反，如果外部系统已经接受创建第三个成员的请求，就要先识别进行中的操作，再按数据库允许的方式处理它。

缓存读与刚完成的写入也不保证同步。需要用子对象事件、显式延迟重查或外部通知再次触发调谐。只有父对象监听而外部创建没有回调时，无限等待下一次用户修改就会卡住。

## 4. Reconcile 函数核心逻辑 {/* #reconcile-函数核心逻辑 */}

设控制器管理一个外部数据库服务，提供按实例身份查询、按操作标识防重、读取成员健康的接口。下面是设计伪代码，不是可直接编译的 SDK 示例。

```text
reconcile(namespace, name):
  读取对象；确认 NotFound 则结束，其他读取错误按原因处理
  若有 deletionTimestamp：
    仅在持有自己的 finalizer 时执行第 5.1 节的清理分支
    返回
  若需要外部清理但尚无自己的 finalizer：
    先持久化 finalizer，失败则不创建外部资产；重新读取后再处理
  记录本轮读取到的 UID、generation 和期望值
  按 UID 查询实际成员和进行中的操作；查询失败不能当成成员数为零
  若没有冲突操作，且存在可安全执行的差异：
    选择一个步骤，按稳定的操作标识提交；结果未知则先查原操作
  根据已确认的观察结果计算 status；有变化才尝试写入
  写入冲突时重新读取并计算；未完成则安排事件或定时重查
```

### 4.1 创建超时，应该再建一个吗

假设外部服务已创建第二个成员，但响应丢失，控制器重启后连 `status` 都没来得及写。若直接以“没有成功记录”为理由重发创建，可能多出一份资产。

本例用 `CR UID + 成员编号 + 操作轮次` 标记一次创建意图。轮次需能持久恢复，同一次重试不能重新生成随机值；同名 CR 删除后重建，UID 又必须不同。先查原操作和现存成员，再决定是否用原标识重试。若下游没有防重能力、状态还不可见，就要保留“不确定”的结果，限速复查或人工确认。队列去重无法保证外部系统只执行一次。

### 4.2 期望为三个，为什么界面还显示 Ready

```bash
kubectl -n data get databases.example.com user-db -o json |
  jq '{generation:.metadata.generation,want:.spec.replicas,status}'
```

```text
时刻    generation   want   observedGeneration   replicas   readyReplicas   phase
10:01   8            3      7                    1          1               Ready
10:02   8            3      8                    2          1               Progressing
10:05   8            3      8                    3          3               Ready
```

本例约定 `observedGeneration` 表示这份结果对应的期望代次。第一行的 Ready 属于旧目标；第二行说明新目标已被观察，不代表完成；第三行才满足本例的就绪条件。不同 CR 的状态字段由作者设计，API Server 不会替任意控制器自动填充。即使第三行成立，仍需按使用场景验证数据库连接和读写。

如果一直停在第一行，查负责该范围的控制器、队列、权限与状态写入冲突。若第二行持续不变，查正在执行的成员操作、复制进度和健康检查。状态值没有变化却反复更新 `lastCheckedAt` 之类的时间戳，还可能让控制器不断响应自己的写入。

## 5. Operator 模式 {/* #operator-模式 */}

[Operator](https://kubernetes.io/docs/concepts/extend-kubernetes/operator/)需要理解领域约束。比如目标从三个成员降到两个，普通计数器只能给出“少一个”；数据库 Operator 还要确认哪个成员承担写入、复制是否追平、当前拓扑能否安全缩容。不满足条件时，正确的动作可能是暂停并报告原因。

### 5.1 卸载了控制器，为什么实例还在删除中

[Finalizer](https://kubernetes.io/docs/concepts/overview/working-with-objects/finalizers/) 是对象上的清理约定，不是实际执行清理的程序。带有终结器的对象收到删除请求后，API 记录删除时间。负责的控制器观察到删除意图，按约定处理外部资产，确认完成后只移除自己的键。

```bash
kubectl -n data get databases.example.com user-db -o json |
  jq '{uid:.metadata.uid,deleting:.metadata.deletionTimestamp,finalizers:.metadata.finalizers}'
```

假设看到删除时间和 `database.example.com/release-members`。先定位负责这个键的控制器，核对其监听范围、更新权限、外部资源归属、保留策略和最后一条失败记录。若先卸掉了唯一的执行者，可能需要先恢复兼容的控制器。删除开始后不能再随意补加新的终结器，这就是外部资源创建前要先保存清理约定的原因。

`ownerReferences` 主要表达 Kubernetes 对象间的归属，不负责替你调用外部数据库 API。清空所有 finalizer 也不会证明外部数据已经保留或清理，反而可能丢失追踪资产的最后线索。

## 6. Operator 与传统控制器的区别 {/* #operator-与传统控制器的区别 */}

两者都可以使用相同的队列和控制循环。Operator 强调封装特定应用的运行知识，不靠语言、是否安装某个 SDK 或是否有一份 CRD 来划分。内置控制器同样可能十分复杂。原生 StatefulSet 能维护有序身份与副本，数据库选主、成员回收和备份一致性仍需应用或专门控制器负责。

## 7. 工具链：Kubebuilder 与 Operator SDK {/* #工具链kubebuilder-与-operator-sdk */}

开发 Operator 时最常用的两种框架如下表所示。

| 工具               | 特点                         | 适用场景               |
| ---------------- | -------------------------- | ------------------ |
| Kubebuilder       | 官方维护、轻量级、Go 原生             | 快速构建单体 Operator    |
| Operator SDK      | Red Hat 维护，支持 Helm/Ansible | 企业级 Operator 管理与发布 |

它们都提供以下功能：

- 自动生成 CRD
- 管理控制循环逻辑
- 代码模板与测试框架
- 集成 controller-runtime

## 8. AI 与 Operator 模式的结合 {/* #ai-与-operator-模式的结合 */}

在 AI Native 场景中，Operator 模式正在被广泛采用，用于：

- 管理训练任务（TrainingJob Operator）
- 调度推理服务（InferenceJob Operator）
- 管理模型与数据生命周期
- 自动扩缩 GPU 资源

例如，`KubeRay` 项目使用 CRD 与 Operator 管理分布式 AI 任务，实现了与 Kubernetes 生态无缝集成的“AI 原生调度与控制”。

## 9. 最佳实践 {/* #最佳实践 */}

- 控制循环要具备幂等性，避免重复创建资源。
- 使用 Finalizer 实现自定义清理逻辑。
- 谨慎更新 Status，防止高频写入 etcd。
- 遵循 Kubernetes API 设计规范（字段命名、状态区分）。
- 明确错误重试策略，使用 `ctrl.Result{RequeueAfter: duration}` 控制重试间隔。
- 监控 Reconcile 性能指标，可通过 `controller-runtime/metrics` 导出。

## 10. 总结 {/* #总结 */}

读一份控制器代码，先找四处：什么变化会入队、如何读取实况、超时怎样防止重复操作、哪条证据允许报告完成。再检查删除期间控制器是否仍能运行。

## 11. 参考资料 {/* #参考文献 */}

1. [Kubernetes Controller Concepts - kubernetes.io](https://kubernetes.io/docs/concepts/architecture/controller/)
2. [Kubebuilder Book - book.kubebuilder.io](https://book.kubebuilder.io/)
3. [Operator SDK Documentation - sdk.operatorframework.io](https://sdk.operatorframework.io/)
4. [KubeRay Operator - ray.io](https://docs.ray.io/en/latest/cluster/kubernetes/index.html)
5. [Crossplane: Infrastructure as CRDs - crossplane.io](https://crossplane.io/)
