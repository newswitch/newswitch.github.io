---
title: "Pod 如何使用上 GPU：Device Plugin 与 Container Toolkit"
sidebar_label: "03. Pod 如何使用上 GPU：Device Plugin 与 Container Toolkit"
sidebar_position: 3
description: "本文把整条链路串起来：宿主机上的 GPU，是怎么被 Kubernetes 里的 Pod 真正用上的？"
tags: ["Kubernetes", "GPU", "Device Plugin", "Container Toolkit", "学习路线"]
date: 2026-07-22 16:00:00
categories: 云原生
---

# Pod 如何使用上 GPU：Device Plugin 与 Container Toolkit

![封面：Pod 如何使用 GPU](/images/k8s-gpu/06-GPU分配链路/use-gpu-in-k8s-pod.png)

前面几篇分别讲了：

- [驱动 / CUDA / 容器运行时](../../driver-runtime/01-NVIDIA驱动CUDA与容器运行时的关系.md)：环境怎么搭起来
- [Device Plugin 机制](./01-Kubernetes%20如何识别和管理%20GPU.md)：扩展资源怎么接入
- [GPU Operator](./05-NVIDIA%20GPU%20Operator%20架构与组件说明.md)：生产里怎么自动化安装

本文把整条链路串起来：**宿主机上的 GPU，是怎么被 Kubernetes 里的 Pod 真正用上的？**

阅读基线：源码示例以 `k8s-device-plugin v0.17.1` 为准，hook 调用链描述 Toolkit 的 legacy 模式。CDI 模式具有不同路径，不能把后面的 prestart hook 当作所有运行时的必经步骤。

拆成两个问题：

1. Kubernetes **如何感知** GPU
2. GPU **如何分配** 给 Pod

## 1. 大致工作流程

### 1.1 Kubernetes 如何感知 GPU

靠 Device Plugin 机制。NVIDIA 实现是 [NVIDIA/k8s-device-plugin](https://github.com/NVIDIA/k8s-device-plugin)，主要做两件事：

1. **检测并上报**节点 GPU → Kubelet → API Server
   集群因此知道每个节点有多少 `nvidia.com/gpu`，调度时才会往有 GPU 的节点靠
2. Pod 申请 GPU 时，给容器加上 **`NVIDIA_VISIBLE_DEVICES`**（以及可选的 mounts / devices / annotations）
   底层 Runtime 创建容器时，据此把 GPU 挂进容器

示例：

```text
NVIDIA_VISIBLE_DEVICES=GPU-03f69c50-207a-2038-9b45-23cac89cb67d
```

NVIDIA Device Plugin 策略较多，可用 `DEVICE_LIST_STRATEGY` 指定 env / volume-mounts / CDI 等，**默认仍是 env**。
`DEVICE_ID_STRATEGY` 默认是 **uuid**，所以 Pod 里常见的是 GPU UUID，而不是 Docker 里常见的 `0,1,2` 编号。

### 1.2 GPU 如何分配给 Pod

设备注入可以经过 Toolkit legacy hook，也可以由支持 CDI 的运行时消费设备规范。先看 legacy 模式的三件套：

| 组件 | 作用 |
|------|------|
| `nvidia-container-runtime` | 在创建容器前，把 hook 注入 OCI Spec |
| `nvidia-container-runtime-hook` | 解析 GPU 信息，调用 CLI 做配置 |
| `nvidia-container-cli` | 真正把驱动库 / 设备挂进容器 |

采用这条 legacy 路径时，需要配置对应 NVIDIA runtime，调用链变为：

![nvidia-container-runtime 调用链](/images/k8s-gpu/06-GPU分配链路/nv-container-runtime-call-flow.png)

*图：containerd → nvidia-container-runtime → runC*

#### 1.2.1 nvidia-container-runtime {/* #nvidia-container-runtime */}

Docker / containerd 是高级 Runtime，**runC** 是低级 Runtime，中间用 **OCI Spec** 交互。

`nvidia-container-runtime` 本身几乎不做「装 GPU」的业务逻辑，它负责：

> 修改容器 Spec，往 **prestart hook** 里注入 `nvidia-container-runtime-hook`

runC 按 Spec 启动容器时会执行该 hook，真正干活的是 hook。

#### 1.2.2 nvidia-container-runtime-hook {/* #nvidia-container-runtime-hook */}

核心逻辑两步：

1. 从容器 Spec 的 **env / mounts** 解析要给哪些 GPU（对应 Device Plugin 写的 Env / Mount / Device）
2. 调用 `nvidia-container-cli configure`，保证容器能用指定 GPU 及能力

#### 1.2.3 nvidia-container-cli {/* #nvidia-container-cli */}

命令行工具，常用子命令：

- `list`：打印 NVIDIA 驱动库及路径
- `info`：打印 GPU 设备
- `configure`：进入目标进程命名空间，把驱动库、设备等挂进容器

`configure` 会把 GPU Driver、CUDA Driver 等相关 `.so` 与设备节点，以挂载方式映射进容器。

### 1.3 端到端小结

以下六步只对应使用环境变量并通过 legacy hook 注入的路径：

```text
1. Device Plugin 上报节点 GPU
2. 用户创建 Pod，resources 申请 nvidia.com/gpu；Scheduler 选有足够 GPU 的节点
3. Device Plugin Allocate：为容器加 Env（如 NVIDIA_VISIBLE_DEVICES=UUID）等
4. docker/containerd 走 nvidia-container-runtime
5. runtime 把 nvidia-container-runtime-hook 写入 Spec.Prestart
6. runC 执行 hook → 解析 Env/Mounts → nvidia-container-cli configure → 挂库、挂设备
```

一句话：

- **Device Plugin**：按申请结果写好「给谁哪些 GPU」（主要是 Env）
- **nvidia-container-toolkit**：按 Env（等）把设备和驱动库挂进容器

也可以只有 Device Plugin、不配自家 toolkit：例如某些厂商实现只通过 `DeviceSpec` 挂 `/dev/xxx`。那样容器启动时会挂设备节点，但**若不挂驱动库，容器镜像里需要自带驱动用户态**。NVIDIA 路线则是 Plugin + Toolkit 分工明确、也兼容 Docker 的 `NVIDIA_VISIBLE_DEVICES` / `--gpus`。

### 1.4 插件已经返回设备，谁把它变成容器内的文件

以同一个设备 UUID 为例。设备 ID 是选择结果，具体依赖哪些设备节点、库、挂载和环境变量，则取决于交付协议。以下是 [NVIDIA 插件](https://github.com/NVIDIA/k8s-device-plugin)支持的几种描述方式，并非要求同时启用。

| 插件交给下游的线索 | 谁需要识别它 | 优先核对 |
| --- | --- | --- |
| `envvar` | 配置过 NVIDIA 支持的运行时链路 | 设备列表、运行时选择、Toolkit 模式 |
| `volume-mounts` | 理解设备列表挂载约定的 NVIDIA 运行时 | 挂载约定和运行时配置是否配套 |
| `cdi-annotations` | 理解 CDI 注解的运行时 | 注解是否传到运行时，限定名能否解析 |
| `cdi-cri` | kubelet、CRI 与支持 CDI 的容器运行时 | CDI 设备字段、规格文件、实际设备与库 |

在已经安装相应工具的**目标节点**上查看，不是在任意管理机上查：

```bash
nvidia-smi --query-gpu=uuid,pci.bus_id --format=csv
nvidia-ctk cdi list
```

例如，容器创建日志里是 `unresolvable CDI devices`，主机驱动却能正常列卡。先把报错里的完整限定名和该节点实际 CDI 清单逐字对照。若不在清单中，查节点归属、驱动或 MIG 布局变化、规范同步；若在清单中，再查运行时启用状态、发现目录、读取权限和刷新时间。工具能列出设备不保证运行时读的是同一目录。

若采用传统环境变量方式，没有 CDI 清单不能单独证明故障。相反，CDI 模式下无需先补上一个 `NVIDIA_VISIBLE_DEVICES=all` 来试；那会改变可见范围，反而掩盖错误。继续对照 [Toolkit CDI 支持](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/cdi-support.html)及[容器侧可见性检查](../troubleshooting/04-Pod%20分配%20GPU%20后看不到%20GPU.md)。

## 2. Device Plugin 源码要点（Allocate）

仓库：[NVIDIA/k8s-device-plugin](https://github.com/NVIDIA/k8s-device-plugin)

`Allocate` 对每个容器请求校验设备 ID，再组装 `ContainerAllocateResponse`：

```go
func (plugin *nvidiaDevicePlugin) Allocate(ctx context.Context, reqs *pluginapi.AllocateRequest) (*pluginapi.AllocateResponse, error) {
	responses := pluginapi.AllocateResponse{}
	for _, req := range reqs.ContainerRequests {
		if err := plugin.rm.ValidateRequest(req.DevicesIDs); err != nil {
			return nil, fmt.Errorf("invalid allocation request for %q: %w", plugin.rm.Resource(), err)
		}
		response, err := plugin.getAllocateResponse(req.DevicesIDs)
		if err != nil {
			return nil, fmt.Errorf("failed to get allocate response: %v", err)
		}
		responses.ContainerResponses = append(responses.ContainerResponses, response)
	}
	return &responses, nil
}
```

`getAllocateResponse` 会按策略分支（CDI、MPS、envvar、volume-mounts、PassDeviceSpecs、GDS、MOFED 等）。默认最常见的是 **envvar**：

```go
if plugin.deviceListStrategies.Includes(spec.DeviceListStrategyEnvVar) {
	plugin.updateResponseForDeviceListEnvVar(response, deviceIDs...)
}
```

```go
func (plugin *nvidiaDevicePlugin) updateResponseForDeviceListEnvVar(
	response *pluginapi.ContainerAllocateResponse, deviceIDs ...string,
) {
	response.Envs[plugin.deviceListEnvvar] = strings.Join(deviceIDs, ",")
}
```

其中 `deviceListEnvvar` 初始化为 **`NVIDIA_VISIBLE_DEVICES`**。
device ID 策略：

```go
const (
	DeviceIDStrategyUUID  = "uuid"
	DeviceIDStrategyIndex = "index"
)
```

因此 Allocate 的「主产物」常常就是：

```text
NVIDIA_VISIBLE_DEVICES=GPU-03f69c50-207a-2038-9b45-23cac89cb67d
# 或
NVIDIA_VISIBLE_DEVICES=1,2
```

这与 Docker 侧一致：

```bash
docker run --gpus device=0 -it tensorflow/tensorflow:latest-gpu bash
# 等价思路：
docker run -e NVIDIA_VISIBLE_DEVICES=0 -it tensorflow/tensorflow:latest-gpu bash
```

Kubernetes 里用 Env 传递，正好对接 nvidia-container-toolkit。

## 3. nvidia-container-toolkit 源码要点

仓库：[NVIDIA/nvidia-container-toolkit](https://github.com/NVIDIA/nvidia-container-toolkit)
底层挂载能力多在 [libnvidia-container](https://github.com/NVIDIA/libnvidia-container)（`nvidia-container-cli`）。

### 3.1 nvidia-container-runtime：注入 Prestart Hook

入口大致是 `runtime.New().Run(argv)` → `newNVIDIAContainerRuntime` → 对 **create** 子命令包一层 **SpecModifier**，再交给底层 runC。

legacy 模式下，`stableRuntimeModifier.Modify` 核心：

```go
spec.Hooks.Prestart = append(spec.Hooks.Prestart, specs.Hook{
	Path: path, // nvidia-container-runtime-hook 二进制路径
	Args: append(args, "prestart"),
})
```

若 Spec 里已有 NVIDIA prestart hook，则不再重复添加。

### 3.2 nvidia-container-runtime-hook：解析 GPU 并调用 CLI

`prestart` 分支走 `doPrestart()`：

1. `getContainerConfig`：从 stdin 的 hook state + bundle 里的 `config.json` 解析容器配置
2. 若不是 GPU 容器（解析不到 NVIDIA 配置），直接返回
3. 组装 `nvidia-container-cli ... configure --device=... --pid=... <rootfs>`
4. `syscall.Exec` 执行 CLI

解析设备时，`getDevices` 优先（若开启）从 **volume mounts** 取，否则从 **Env** 取：

```go
// 伪逻辑
if AcceptDeviceListAsVolumeMounts {
	devices := getDevicesFromMounts(mounts)
	if devices != nil { return devices }
}
devices := getDevicesFromEnvvar(image, ...) // 读 NVIDIA_VISIBLE_DEVICES
```

这也解释了：Device Plugin 的 env / volume-mounts 策略，需要和 Toolkit 侧接收方式对齐。

`getDevicesFromEnvvar` 核心是读：

```text
NVIDIA_VISIBLE_DEVICES
```

该 Env 来自 OCI Spec 的 `Process.Env`（正是 Device Plugin Allocate 写入的）。

#### 3.2.1 为什么「没申请 GPU，Pod 里却能看到所有卡」？ {/* #为什么没申请-gpupod-里却能看到所有卡 */}

特殊逻辑：若没有解析到任何 device，且镜像是 **legacy image**，则默认当作 `all`：

```text
// Environment variable unset with legacy image: default to "all".
```

legacy 判定大致为：存在 `CUDA_VERSION`，且没有 `NVIDIA_REQUIRE_CUDA`。

因此某些老 CUDA 镜像即使 Pod **没写** `nvidia.com/gpu`，只要走了 nvidia runtime，仍可能看到全部 GPU。生产上要注意镜像标签、runtime 默认策略，以及是否误把非 GPU 负载调度到 GPU 节点。

### 3.3 nvidia-container-cli configure：真正挂载

CLI（C）大致步骤：

1. `nvc_driver_info_new` / `nvc_device_info_new`：查驱动与设备信息
2. 按参数选出可见 GPU
3. `driver_mount` / `device_mount`：把驱动库与设备挂进容器命名空间

libnvidia-container 多用 **bind mount** 把需要的 libraries/binaries **逐个**挂进容器，而不是整目录硬塞。

可用环境变量控制挂哪些能力，例如：

```bash
docker run \
  -e NVIDIA_VISIBLE_DEVICES=0,1 \
  -e NVIDIA_DRIVER_CAPABILITIES=compute,utility \
  -it tensorflow/tensorflow:latest-gpu bash
```

`NVIDIA_DRIVER_CAPABILITIES=compute,utility` 表示挂载 compute / utility 相关库。

## 4. 全链路再串一遍

```text
Device Plugin ListAndWatch
  → Node.capacity.nvidia.com/gpu

Pod: limits.nvidia.com/gpu: 1
  → Scheduler 选节点

Kubelet Allocate
  → NVIDIA_VISIBLE_DEVICES=<uuid 或 index>
  →（可选）Devices / Mounts / CDI

containerd/docker → nvidia-container-runtime
  → Spec.Hooks.Prestart += nvidia-container-runtime-hook

runC prestart
  → hook 读 Env/Mounts
  → nvidia-container-cli configure
  → 挂驱动库 + 设备节点

容器内 nvidia-smi / CUDA 可用
```

核心就两步：

1. Device Plugin 写 **`NVIDIA_VISIBLE_DEVICES`**（表达「分哪些卡」）
2. Toolkit 按该 Env **挂设备与驱动库**（落实「容器里真能用」）

## 5. 小结

| 环节 | 组件 | 关键动作 |
|------|------|----------|
| 感知 | Device Plugin | 上报 `nvidia.com/gpu` |
| 调度 | kube-scheduler | 按扩展资源选节点 |
| 分配意图 | Device Plugin `Allocate` | 写 `NVIDIA_VISIBLE_DEVICES` 等 |
| 落实到容器 | nvidia-container-runtime / hook / cli | Prestart → configure → bind mount |

排查「Node 有 GPU，但容器里没有 / 看到了不该看的卡」时，可按这条链逐段查：Plugin 是否 Running、Env 是否写入、runtime 是否为 nvidia、镜像是否 legacy、CLI configure 是否成功。

生产配置与 Pending 排查可继续阅读：[Kubernetes GPU Pod 配置详解](./04-Kubernetes%20GPU%20Pod%20配置详解.md)、[GPU Pod 一直 Pending 的排查流程](../troubleshooting/01-GPU%20Pod%20一直%20Pending%20的排查流程.md)。

## 6. CDI 与 legacy 的分支

CDI 即 Container Device Interface，用设备名和设备规范描述容器所需编辑，包括设备节点、挂载与必要 hook。Device Plugin 可以返回 CDI 相关信息，再由兼容的 kubelet、CRI 和运行时处理；是否可用取决于整条组件链，而不只是插件支持某个参数。

`v0.17.1` 的 `getAllocateResponse` 先构建空响应，处理已启用的 CDI 策略；若所有策略均为 CDI，则直接返回，不再构造后面的 envvar/volume-mounts 路径。这个提前返回说明“Allocate 一定写 NVIDIA_VISIBLE_DEVICES”是过度概括。混合策略时还会继续处理其他分支。

```text
ListAndWatch 告知可用设备 → 调度器选择节点 → kubelet 请求 Allocate
                                  ├─ envvar → legacy runtime/hook/CLI
                                  └─ CDI 信息 → 兼容的 CRI/运行时 → 设备规范编辑
```

图只表示分工，不保证同一环境两种策略同时启用。CDI 规范中的 hook 也不能与 legacy 的 NVIDIA prestart hook 简单混为一谈。MIG 重配置后，应刷新规范与设备发现，避免新分配引用过期身份。

## 7. 资源账本与设备权限

Scheduler 处理 GPU 资源数量与节点约束，通常不选择具体 GPU UUID；kubelet/插件在节点内完成设备分配。Device Plugin 报告不健康可以影响后续分配，但不会自动迁移已运行的应用、修复物理卡或保证现有作业继续成功。

容器中 `nvidia-smi` 正常只证明部分管理能力可用。CUDA Kernel、目标动态库版本、设备隔离和 RDMA 数据面需要分别验证。反过来，容器没有 `nvidia-smi` 可执行文件也不能单独证明 CUDA 不可用。

源码阅读可追踪 `Allocate → getAllocateResponse → updateResponseForCDI/updateResponseForDeviceListEnvVar`，比较不同策略返回字段，而不是将函数名背成线性调用链。

## 8. 参考与致谢 {/* #参考与致谢 */}

- [NVIDIA/k8s-device-plugin](https://github.com/NVIDIA/k8s-device-plugin)
- [NVIDIA/nvidia-container-toolkit](https://github.com/NVIDIA/nvidia-container-toolkit)
- [NVIDIA/libnvidia-container](https://github.com/NVIDIA/libnvidia-container)
- [Device Plugin v0.17.1 Allocate 与响应分支](https://github.com/NVIDIA/k8s-device-plugin/blob/v0.17.1/internal/plugin/server.go#L303-L357)
- [NVIDIA CDI Support](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/cdi-support.html)

本文参考 [意琦行 / KubeExplorer - 在 K8S 中创建 Pod 是如何使用到 GPU 的](https://www.cnblogs.com/KubeExplorer/p/18624112)，并结合当前 Kubernetes 与 NVIDIA 组件的数据路径进行校订。
