---
title: "DRA 集群安装与设备分配实践（v1.34+）"
sidebar_label: "02. DRA 集群安装与设备分配实践（v1.34+）"
sidebar_position: 2
description: "以 Kubernetes 1.37 的 v1 API 说明驱动前提、完整 Claim/Template/Pod 引用、分层排查与回收，避免过时 API 和浮动镜像。"
tags: [Kubernetes, DRA, ResourceClaim, CDI, GPU]
date: 2026-07-22 19:45:00
categories: 云原生
---

# DRA 集群安装与设备分配实践（v1.34+）

本文用 Kubernetes `1.37` 的 `resource.k8s.io/v1` 说明配置关系，核验于 2026-12-03。标题保留历史范围；不能据此把当前 YAML 和全部功能照搬到 1.34。先读[核心对象](./01-Kubernetes%20DRA%20概念与核心%20API（v1.35+）.md)，厂商驱动部署另见[NVIDIA DRA Driver](./03-NVIDIA-DRA驱动GPU分配与ComputeDomain.md)。

下面命令是学习与验证步骤，不是只装完 Kubernetes 就能直接使用 GPU 的通用脚本。先选一套正式驱动、镜像、设备和 CDI 运行时组合，再替换示例值。

## 1. API、驱动与库存是三个前提

```bash
kubectl version
kubectl api-resources --api-group=resource.k8s.io
kubectl get deviceclasses
kubectl get resourceslices -o yaml
```

| 结果 | 含义 |
| --- | --- |
| API 类型不存在 | 检查服务器版本、API Discovery、访问权限及集群发行版，而非立刻改控制面参数 |
| 有类型，没有 Class | 核心 API 存在，但类别入口尚未配置 |
| 有 Class，没有 Slice | 尚无匹配库存，查 DRA 驱动发现/发布与节点状态 |
| 库存齐全但不分配 | 查 CEL、容量、约束、可达节点与已有分配 |

1.37 的核心 DRA 已锁定，不需要恢复早期文档中一组旧 Beta API 或通过关闭主开关来排障。子功能是否启用应按目标版本逐个核对，不盲目重启 apiserver。

驱动需要发布真实库存，并在节点完成 Prepare/Unprepare。CDI 兼容运行时必须能读取正确设备规范。安装 NVIDIA 内核驱动、Device Plugin 或 GPU Operator，不分别等同于已经安装了目标 DRA 路径。

## 2. 创建类别

假设真实驱动的名称为 `driver.example.com`，管理员创建以下 DeviceClass。该域名仅为占位，实际要与 Slice 的 `spec.driver` 一致：

```yaml
apiVersion: resource.k8s.io/v1
kind: DeviceClass
metadata:
  name: example-accelerator
spec:
  selectors:
    - cel:
        expression: 'device.driver == "driver.example.com"'
```

不要让用户随意改类别去选平台未授权的设备；类别、厂商配置和 Slice 写权限都属于设备安全边界。

## 3. 每个 Pod 生成独立 Claim

先保存为 `claim-template.yaml`：

```yaml
apiVersion: resource.k8s.io/v1
kind: ResourceClaimTemplate
metadata:
  name: accelerator-one
  namespace: default
spec:
  spec:
    devices:
      requests:
        - name: accelerator
          exactly:
            deviceClassName: example-accelerator
            allocationMode: ExactCount
            count: 1
```

再保存 `dra-pod.yaml`。`registry.example.com/accelerator-check:REPLACE_WITH_PINNED_TAG` 必须替换为与设备和运行时兼容的受控镜像，镜像中要有 `/bin/sh`；这只验证交付，不执行设备计算：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: dra-demo
  namespace: default
spec:
  restartPolicy: Never
  resourceClaims:
    - name: accelerator
      resourceClaimTemplateName: accelerator-one
  containers:
    - name: app
      image: registry.example.com/accelerator-check:REPLACE_WITH_PINNED_TAG
      command: ["/bin/sh", "-c", "sleep 600"]
      resources:
        claims:
          - name: accelerator
```

模板名用于 `resourceClaimTemplateName`；容器的 `claims[].name` 匹配 Pod 内的别名，不是直接写模板或生成后的对象名。请求内容位于 `spec.spec.devices.requests[].exactly`，漏掉 `devices` 或沿用旧字段位置会失败。

```bash
kubectl apply --dry-run=server -f claim-template.yaml
kubectl apply --dry-run=server -f dra-pod.yaml
kubectl apply -f claim-template.yaml
kubectl apply -f dra-pod.yaml
kubectl get resourceclaims -n default -o yaml
kubectl describe pod dra-demo -n default
```

服务端 dry-run 检查 Schema 和准入，不证明设备足够、镜像可拉取或 Prepare 成功。Pod Pending 时，模板生成 Claim 尚未分配可能是调度阶段的正常状态，要结合 Events 看原因。[官方分配任务](https://kubernetes.io/docs/tasks/configure-pod-container/assign-resources/allocate-devices-dra/)。

## 4. 手工 Claim 与共享

若希望多个消费者复用同一分配，可手工创建：

```yaml
apiVersion: resource.k8s.io/v1
kind: ResourceClaim
metadata:
  name: accelerator-shared
  namespace: default
spec:
  devices:
    requests:
      - name: accelerator
        exactly:
          deviceClassName: example-accelerator
          allocationMode: ExactCount
          count: 1
```

Pod 改为引用 `resourceClaimName: accelerator-shared`，不要同时填 Template 字段。Pod 与 Claim 在同命名空间，容器仍通过 Pod 的别名引用。共享本机设备时，多个 Pod 还要落在能够访问该分配的节点；共享同一个 Claim 不会把设备复制到其他节点。

这不是每租户独立配额；后者需要独立 Claim、可消费容量与支持它的驱动。不要把模板生成并由另一个 Pod 持有生命周期的 Claim 随意当作长期共享对象。

## 5. 按阶段定位故障

| 阶段 | 证据 | 常见问题 |
| --- | --- | --- |
| 提交 | API 返回、准入结果、最终 Pod | 旧字段被拒绝，Webhook 不认识新 Claim 字段，修改未按预期发生 |
| 发现 | Slice 的 driver、pool、节点、代次和设备属性 | 版本错配、RBAC、驱动未发现设备 |
| 分配 | Claim `status.allocation`、Pod Events | CEL 不匹配、库存被占、拓扑和数量无法同时满足 |
| 准备 | kubelet/DRA 节点插件日志 | Prepare 失败、驱动客户端或 CDI 文件问题 |
| 启动 | 运行时日志、容器挂载和设备枚举 | CDI 未启用、权限、镜像/驱动不兼容 |
| 计算 | 最小算子、通信和模型日志 | 管理命令成功但执行失败、Rank 缺失、容量不足 |

先看最终对象而非只看提交前 YAML；启用请求转换 Webhook 时尤其如此。不要手工编辑 Claim 的分配结果来“修好”调度，也不要因为节点 gRPC 探针成功就宣布设备和模型健康。

### 5.1 从容器别名追到实际设备

沿用第 3 节普通独立 Pod 的模板。打开一个名为 `accelerator-one` 的模板，只能知道准备申请什么。要查这次分到了什么，需要做两次关联：容器引用 → Pod 内的请求来源 → 当前 Claim 的分配结果。

```bash
ns=default
pod=dra-demo
kubectl -n "$ns" get pod "$pod" -o json | jq '{
  uid:.metadata.uid, node:.spec.nodeName,
  consumers:[.spec.containers[] | {name,claims:.resources.claims}],
  sources:.spec.resourceClaims,
  generated:.status.resourceClaimStatuses,
  extended:.status.extendedResourceClaimStatus
}'
```

下面是同一个示意快照的摘录，UID 已缩写。模板创建的 Claim 名不可由模板名推算。

```text
Pod UID       pod-71
app           resources.claims[0].name = accelerator
Pod spec      accelerator -> resourceClaimTemplateName: accelerator-one
Pod status    accelerator -> resourceClaimName: dra-demo-accelerator-k9p4x
nodeName      gpu-a
```

如果是手工 Claim，从 Pod 的 `spec.resourceClaims[].resourceClaimName` 直接取真实名称，不必等待模板状态。若是 DRA 承接扩展资源，在支持的版本中另查 `status.extendedResourceClaimStatus.resourceClaimName` 和 `requestMappings`，把各容器的扩展资源对应到自动生成的 Claim。不要用“没有生成模板状态”排除所有 DRA 路径。

```bash
claim=dra-demo-accelerator-k9p4x
kubectl -n "$ns" get resourceclaim "$claim" -o json | jq '{
  uid:.metadata.uid, owner:.metadata.ownerReferences,
  consumers:.status.reservedFor,
  result:.status.allocation.devices.results,
  nodes:.status.allocation.nodeSelector,
  driverStatus:.status.devices
}'
```

```text
reservedFor: name=dra-demo uid=pod-71
result: request=accelerator driver=driver.example.com pool=gpu-a device=gpu-3
driverStatus: null
```

`reservedFor` 表示允许使用该分配的消费者，不是进程清单。比对 UID 可以排除同名 Pod 重建。`driver + pool + device` 才能定位这里的设备，`gpu-3` 不是容器里的 `cuda:3`。驱动没有上报 `status.devices` 时，不能推断设备坏了或健康。字段见 [Pod 状态](https://kubernetes.io/docs/reference/kubernetes-api/workload-resources/pod-v1/)和 [ResourceClaim](https://kubernetes.io/docs/reference/kubernetes-api/resource/resource-claim-v1/)。

### 5.2 已选到设备，为何还没启动

接上面的 `gpu-a / gpu-3`。命名空间、Pod 与 Claim 名沿用上节。

```bash
kubectl -n "$ns" describe pod "$pod"
kubectl -n "$ns" describe resourceclaim "$claim"
kubectl get resourceslices -o json |
  jq '.items[] | select(.spec.driver=="driver.example.com" and .spec.pool.name=="gpu-a")
      | {slice:.metadata.name,pool:.spec.pool,devices:[.spec.devices[]?.name]}'
```

| 最后一个吻合的结果 | 先查哪里 | 原因 |
| --- | --- | --- |
| 模板存在，普通 Pod 未生成 Claim | Pod 事件、引用名、命名空间、控制器 | 请求还没准备好，不能认定是卡少 |
| Claim 存在，没有分配结果 | 调度事件、类别、池的代次、容量与可达节点 | 有库存不等于有合适且空闲的设备 |
| 已分配但 Pod 未绑定 | 预留者、节点限制、驱动绑定条件及其他调度约束 | 可能还在等待绑定前条件满足 |
| 已绑定，节点日志明确显示 Prepare 失败 | kubelet 与节点驱动、Claim UID、设备名 | 节点准备并未完成 |
| 准备完成，创建容器时报 CDI 设备无法解析 | 返回的限定设备名、节点运行时与 CDI 规范 | 返回标识和成功应用规范分属两层 |
| 已启动，应用不计算 | 可见设备、驱动库与实际算子日志 | 睡眠容器成功不能验收模型 |

有权限的节点采集器还可通过 PodResources 的 `DynamicResource` 数据把容器名与 Claim、设备关联起来。和进程采样对齐时间，不能把 `reservedFor` 或 `status.devices` 当成进程正在计算的证明。参见 [DRA 可观测性](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/dra-observability/)、[分配时序](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/how-dra-works/)与[容器内检查](../troubleshooting/04-Pod%20分配%20GPU%20后看不到%20GPU.md)。

## 6. 回收与恢复边界

测试结束先删除消费者：

```bash
kubectl delete pod dra-demo -n default --wait=true
kubectl get resourceclaims -n default -o yaml
```

观察节点 Unprepare 与 Claim 回收，再按实际名称清理不用的手工 Claim、模板和类别。删除模板不等于同步终止已有设备使用者；节点失联时也不能把控制面对象消失当作设备已空闲。

生产迁移前确认同一物理库存的唯一分配所有者。不要同节点叠加独立 Device Plugin、HAMi 与 DRA 驱动，让三套账本各自发布整张卡。

## 7. 练习与答案

**问题：有 DeviceClass，没有 ResourceSlice，能否靠多写几次 Claim 解决？**

答案：不能。应修复库存发现和发布，再检查类别是否能匹配。

**问题：Pod 的别名为 accelerator，模板名为 accelerator-one，容器该写哪个？**

答案：容器写 `accelerator`，由 Pod 把别名连接到模板。它们不是相同命名层次。

**问题：一个节点上的整卡 Claim 可否让另一节点的 Pod 直接使用？**

答案：不能据此推导。设备分配的可达节点必须满足；远程 GPU 是另外的数据路径与运行时实现。

## 8. 参考资料

- [分配设备](https://kubernetes.io/docs/tasks/configure-pod-container/assign-resources/allocate-devices-dra/)
- [DRA API 对象](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/dra-api/)
- [CDI](https://github.com/cncf-tags/container-device-interface)
