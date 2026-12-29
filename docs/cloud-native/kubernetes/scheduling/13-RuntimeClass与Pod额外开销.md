---
title: "换成沙箱后为什么少放了一个副本：RuntimeClass 与 Pod Overhead"
sidebar_label: "13. RuntimeClass 与 Pod 额外开销"
sidebar_position: 13
description: "从准入合并约束、资源记账到 CRI handler，分辨调度容量不足与沙箱创建失败。"
tags: [Kubernetes, RuntimeClass, CRI, Pod Overhead]
---

# 换成沙箱后为什么少放了一个副本：RuntimeClass 与 Pod Overhead

把隔离实现从普通容器换成轻量虚拟机，业务程序只需要 512 MiB 内存，但承载它的沙箱也要消耗内存。只加总容器 requests，可能把同一台机器算得过满。Kubernetes 通过 RuntimeClass 同时描述运行时选择、部分调度条件和每个 Pod 的额外成本。

## 1. 从一个名字找到实际的运行环境

```yaml
apiVersion: node.k8s.io/v1
kind: RuntimeClass
metadata:
  name: isolated
handler: sandbox-demo
overhead:
  podFixed:
    cpu: 100m
    memory: 128Mi
scheduling:
  nodeSelector:
    infra.example.com/sandbox: "true"
```

以上仅为说明字段的虚构配置。Pod 写 `spec.runtimeClassName: isolated`。此名称指向集群级对象；`sandbox-demo` 是节点 CRI 运行时配置的处理器名，不是镜像地址。创建 RuntimeClass 并不会安装处理器。

1. 准入阶段查找类，将额外资源写入 Pod 的 `spec.overhead`。节点选择条件和 Pod 自身条件必须同时满足，同一键取值矛盾会导致准入失败。容忍项按并集合并，容忍不等于一定选中。
2. 调度器按有效请求加额外开销过滤节点。kubelet 创建 Pod 资源控制组、进行驱逐排序时也会考虑这部分开销。
3. 已绑定节点上的 kubelet 请求 CRI 创建沙箱。若标签过时、处理器缺失，仍会在节点报错。调度器不会通过标签自动安装运行时。

### 1.1 类名、处理器和节点标签，少一个会怎样

平台新建了一个名为 isolated 的类。业务只引用这个名字。可以把它理解为一份由平台维护的运行约定，但背后的节点必须真的能兑现这份约定。

| 对象 | 本例的值 | 改错后，最早在哪里能看到问题 |
| --- | --- | --- |
| Pod 的 `runtimeClassName` | isolated | 类不存在时，启用了 RuntimeClass 准入的集群在创建 Pod 时拒绝 |
| 类的 `handler` | sandbox-demo | 类存在但节点运行时不认识处理器，可能已经完成调度，到创建沙箱才失败 |
| 类的 `scheduling.nodeSelector` | sandbox 等于 true | 和 Pod 同键冲突会被准入拒绝；无冲突但没有节点同时具备所需标签时调度失败 |

根据 [RuntimeClass API](https://kubernetes.io/docs/reference/kubernetes-api/node/runtime-class-v1/)，handler 不可原地修改。要把业务迁移到另一种处理器，建立新的类、准备对应节点，再让新建 Pod 引用新类。注意还有一种更隐蔽的变化：类和 handler 字符串都没有变，两个节点池里同名 handler 背后的运行时版本、配置文件或虚拟机镜像却不同。比较时需要把节点基线也记下来。

### 1.2 专用节点怎样做到两个方向的约束

假设有一个只给隔离任务使用的节点池。它面临两个不相同的问题：

- **普通任务别进来**：池上设置专用的 NoSchedule 污点。没有匹配容忍的普通任务会在常规调度中过滤掉这些节点。设置容忍只是解除这项排斥，不会把任务吸引过来。
- **隔离任务别出去**：对隔离任务要求可信节点标签，例如让类带硬性的 nodeSelector。不能只设 preferred 亲和性，否则没有优选节点时仍可能落到普通池。

下面是独立的类定义示例。标签由受控的节点验收流程维护，值为 true 表示该池已具备指定处理器。这里的处理器名和开销仍为示意，不是厂商安装参数。

```yaml
apiVersion: node.k8s.io/v1
kind: RuntimeClass
metadata:
  name: isolated-pool
handler: sandbox-demo
scheduling:
  nodeSelector:
    infra.example.com.node-restriction.kubernetes.io/sandbox: "true"
  tolerations:
    - key: dedicated
      operator: Equal
      value: sandbox
      effect: NoSchedule
overhead:
  podFixed:
    cpu: 100m
    memory: 128Mi
```

[受保护节点标签](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/)的前提是使用 Node 授权机制并启用 NodeRestriction 准入插件。示例中的标签键与开头的教学键不同，换用此类时需要节点真的带有新键。保护的目的是防止 kubelet 自行声明受信标签，不等于阻止其他有权修改节点的主体。

仅有调度约束也不构成租户授权：如果任意发布者都能显式容忍污点、选择专用类或直接指定节点，就不能据此承诺独占。需要同时约束可用类、容忍、直接指定节点和绑定权限，核对系统 DaemonSet 与其他调度器的行为。NoSchedule 不会主动驱逐已经运行的 Pod。

### 1.3 三台节点都有空闲 CPU，为什么一个也选不中

假设任务使用 isolated-pool，另有一条要求 zone-a 的硬性节点亲和性，容忍上面的专用污点，单份请求加开销共 600m、768 MiB。为便于推演，忽略其他过滤条件，内存都够用。

| 节点 | 沙箱标签 | 可用区 | 剩余可分配 CPU | 第一个不满足的条件 |
| --- | --- | --- | ---: | --- |
| a1 | 无 | zone-a | 3000m | 不属于已验收的沙箱池 |
| a2 | true | zone-a | 550m | 只够业务进程，不够额外预算 |
| b1 | true | zone-b | 2000m | 不满足可用区要求 |

候选节点取交集，不把三台机器的余量相加。若 zone-a 只是为了靠近数据源，可以评估改用[优选亲和性](https://kubernetes.io/docs/tasks/configure-pod-container/assign-pods-nodes-using-node-affinity/)，这时 b1 才有机会入选。如果卷只能在 zone-a 挂载，降低业务亲和性要求也救不了这次调度。合适的调整是补足 a2 所在池的容量，而不是把隔离标签改成软偏好。

## 2. 按 Pod 收一次，不按容器收两次

每份 Pod 有主容器 `400m / 512Mi` 和常驻助手 `100m / 128Mi`，无 Init 峰值和 Pod 级请求。候选节点扣除已有请求后剩 `2000m / 2560Mi`。

| 记账方式 | 单份 CPU | 单份内存 | CPU 能放 | 内存能放 | 共同上限 |
|---|---:|---:|---:|---:|---:|
| 只算容器 | 500m | 640 MiB | 4 | 4 | 4 |
| 加沙箱 | 600m | 768 MiB | 3 | 3 | 3 |

这 128 MiB 是配置的预算，并非实时测量。沙箱实际峰值高于预算时仍可能引发节点压力；估计过高则浪费可调度容量。主机共享的运行时守护进程和每个 Pod 独立创建的沙箱也不能重复记账。

## 3. 看到 Pending 后检查什么

```bash
kubectl get runtimeclass isolated -o yaml
kubectl -n demo get pod worker-a -o json |
  jq '.spec | {runtimeClassName, overhead, nodeSelector, nodeName}'
kubectl -n demo describe pod worker-a
```

- 找不到 Pod：先看上层 ReplicaSet 的 FailedCreate、类名和准入错误。
- 还没有节点：核对合并后的标签、污点和有效请求，不能只看源模板。
- 已有节点且 FailedCreatePodSandBox：读完整事件。处理器未配置与 CNI 配网失败可能共享同一个外层事件名。

### 3.1 节点说支持，到底是哪种支持

```bash
kubectl get runtimeclass isolated-pool -o json |
  jq '{handler, scheduling, overhead}'
kubectl get node "$NODE" -o json |
  jq '{name:.metadata.name, runtime:.status.nodeInfo.containerRuntimeVersion,
       handlers:.status.runtimeHandlers, declared:.status.declaredFeatures,
       taints:.spec.taints}'
```

- 标签和污点描述调度安排，标签可能滞后于节点变更。
- `runtimeHandlers` 由节点上报，结合具体 handler 查看。例如 `features.userNamespaces` 描述该处理器的[用户命名空间能力](../security/cluster/17-用户命名空间与容器身份映射.md)。空名称指默认处理器，字段缺失需查版本和实际运行时。
- [节点声明特性](https://kubernetes.io/docs/concepts/scheduling-eviction/node-declared-features/)中的 `declaredFeatures` 是另一种机制。在支持并启用相关调度能力的集群中，调度器能从 Pod 规约推导部分受管理特性的要求，再过滤候选节点。特性完成演进后可能不再列出。它不是任意设备或运行时插件目录，不能拿来替代 handler 检查。

例如 a2 扩容后被选中，标签正确，却只报告默认处理器。即使节点 Ready，也要比对该节点生效的 CRI 配置和[实际创建沙箱的结果](../../containers/interfaces/02-容器运行时接口-CRI.md)。没有目标处理器与处理器已启动但 CNI 失败，应交给不同层处理。

**问题：** 改了 RuntimeClass 后能否假设现有 Pod 已换到新运行时？

**答案：** 不能。核对创建时落到 Pod 上的字段和现有 sandbox 身份。已有进程不会因为集群里多出一个类就被迁移到另一个隔离环境。

[RuntimeClass](https://kubernetes.io/docs/concepts/containers/runtime-class/) · [Pod Overhead](https://kubernetes.io/docs/concepts/scheduling-eviction/pod-overhead/) · [容器运行时接口](../../containers/interfaces/02-容器运行时接口-CRI.md)
