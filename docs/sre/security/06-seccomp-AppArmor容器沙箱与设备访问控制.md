---
title: "seccomp、AppArmor、容器沙箱与设备访问控制"
sidebar_label: "06. 容器沙箱与设备控制"
sidebar_position: 6
description: "从 Linux 权限模型理解 AI 容器的 Syscall、文件、Capability、HostPath 与 GPU/RDMA 设备访问边界。"
tags: [seccomp, AppArmor, 容器安全, GPU, Device]
---

# seccomp、AppArmor、容器沙箱与设备访问控制

## 1. 容器不是虚拟机边界

普通 Linux 进程容器与宿主机共享内核。一个训练镜像可能包含编译器、Shell、Notebook 和任意 Python 代码，因此应按不受信任应用管理，而不是因为“内部模型”就授予 Privileged。

## 2. 权限层次

以下是对同一个进程的多种约束，不是每次访问都会按固定顺序串行经过的检查点。

| 问题 | 应对照什么 |
| --- | --- |
| 谁在访问、能看到什么 | UID/GID、用户与挂载命名空间、目录和卷的可见范围 |
| 能否执行特权操作 | 有效能力集、no_new_privs、适用的内核安全机制 |
| 哪些系统调用和资源操作被限制 | seccomp、AppArmor/SELinux、具体内核与运行时配置 |
| 容器里为什么有这个设备 | 调度分配、设备插件或 CDI、运行时注入、设备访问策略和驱动 |

例如推理进程成功加载 GPU 库，但首次写内核编译缓存失败，优先核对写路径和身份；如果根本看不到分配的设备，就先检查分配与注入。两者都不能只凭 GPU 利用率为零来定性。

## 3. Pod 安全基线

以下是普通 Linux 业务的加固建议，不是原生 Restricted 的逐条定义。例如只读根需要额外约束。配置和示例输出见[安全上下文与容器进程权限](../../cloud-native/kubernetes/security/cluster/15-安全上下文与容器进程权限.md)。

- `runAsNonRoot` 与固定 UID/GID；
- `allowPrivilegeEscalation: false`；
- Drop All Capabilities，只添加必要项；
- `readOnlyRootFilesystem`，为缓存和 `/tmp` 单独挂载；
- 使用 RuntimeDefault seccomp 起步；
- 禁止 HostPID、HostIPC、HostNetwork，除非有明确技术需要；
- 禁止任意 HostPath 和容器 Runtime Socket；
- 限制 Proc Mount、Sysctl 和 Device。

GPU Runtime 需要设备和部分宿主库，不代表需要 Privileged。

## 4. seccomp 与 AppArmor

seccomp 过滤系统调用及原始参数值，AppArmor/SELinux 约束文件、Capability、网络等行为。训练框架可能使用 `clone3`、`perf_event_open`、共享内存或调试接口，应在测试环境结合 Audit、调用跟踪与功能需求维护最小策略，不能把一次采样自动生成的允许集直接视为完整生产策略。

遇到 Permission Denied 时不能直接改成 Unconfined；先关联 Audit Log、Syscall、进程和实际功能。

`--security-opt seccomp=unconfined` 不等于 `--privileged`，`Seccomp: 2` 也只能证明过滤器存在，不能直接证明本次错误由它造成。系统调用过滤原理、Docker 与 Kubernetes 配置对应关系，以及带输出解释的诊断方法，见 [seccomp 原理与容器配置](../../operating-systems/linux/system-internals/11-security/06-seccomp-BPF与系统调用边界.md)。

## 5. GPU 与 RDMA Device

设备插件或资源驱动参与设备发现与分配，容器运行时按分配结果准备设备、挂载或 CDI 配置。以下先按常规 Linux 进程容器检查 NVIDIA、昇腾或 RDMA 字符设备：

- 只暴露已分配设备；
- 容器内 Device Major/Minor 与 cgroup Allow List；
- 管理设备是否会扩大到全部 GPU；
- `/sys`、DebugFS、Fabric Manager Socket 是否必要；
- RDMA Device 与 VF/IOMMU 匹配。

## 6. 沙箱 Runtime

### 6.1 用一次打开文件的动作区别三种架构

假设推理程序读取 `/models/config.json`。三个环境可以使用同一个 OCI 镜像、相同的文件名和调用代码，但负责解释系统调用的组件不同。

| 方案 | 谁先处理应用的系统调用语义 | 再往下由谁提供资源 | 增加的限制 |
| --- | --- | --- | --- |
| 常规 Linux 容器，例如 runc 启动的进程 | 宿主内核按进程的命名空间、凭据与安全策略检查 | 宿主 VFS、文件系统及存储驱动 | 容器仍共享宿主内核 |
| gVisor | 用户态应用内核 Sentry 处理支持的 Linux 接口 | 通过受约束的宿主操作访问资源，文件路径取决于文件系统实现和配置 | 并非每种系统调用或设备接口都受支持 |
| Kata 的虚拟机沙箱 | 客户机内核处理应用调用 | 通过共享文件系统、虚拟块设备或客户机自己的挂载取得数据 | 需要客户机内核、驱动、虚拟化和设备通路配合 |

[gVisor 的架构](https://gvisor.dev/docs/architecture_guide/intro/)不是给每个系统调用套一张放行表。应用看到的是由用户态实现的接口，宿主内核接收的是沙箱为实现这些接口所需的操作，不一定是一一对应的调用。seccomp 则决定调用能否继续，本身不去实现文件系统。

[Kata 的运行时设计](https://github.com/kata-containers/kata-containers/blob/main/docs/design/architecture/README.md)将运行时管理与应用执行拆到虚拟机两侧。以 containerd 和 shim v2 为例：

```mermaid
flowchart TD
    A["节点 kubelet"] --> B["containerd 的 CRI 插件"]
    B --> C["Kata shim：管理沙箱生命周期"]
    C --> D["虚拟机监控器：启动轻量虚拟机"]
    D --> E["客户机内核与 kata-agent"]
    C -->|创建容器的控制消息| E
    E --> F["业务进程和边车进程"]
    F -->|文件与设备操作| G["客户机内核驱动"]
    G --> H["共享文件、虚拟设备或直通设备"]
```

图中有两种通信。创建业务容器时，宿主侧的运行时要把请求交给虚拟机内的 Agent；进程启动后，应用读文件并不需要每次都经过 kubelet 和 Agent。若虚拟机已经启动而 Agent 未就绪，可能无法创建容器；若 Agent 正常但挂载断开，应用可以存在却读不到文件。

通常一个 Pod 对应一个这样的沙箱。业务容器和边车不因此各有一套内核。若两者本身来自不同信任域，要重新评估是否让它们共享网络、卷和同一个沙箱。

### 6.2 换一种运行时，原来的观测手段还能看到什么

以文件读取慢为例，普通进程容器可以从节点上的进程、cgroup、文件系统和块设备逐层关联。虚拟机沙箱里，宿主观测工具看到的可能是虚拟机线程、共享文件服务或块设备请求，不一定能直接对应到客户机中的 Python 调用。gVisor 中应用发起的调用次数也不一定等于宿主统计到的次数。

因此保留两段时间线：一段记录 Pod UID、节点、沙箱 ID 与资源分配；另一段记录容器名、应用版本、模型文件、打开时间和读取耗时。按时间与标识关联，再决定向客户机还是宿主继续查。不要把“宿主没有看到该 Python 进程”直接解释成任务退出。

### 6.3 GPU 是经过代理，还是整块设备交给客户机

| 路径 | GPU 的内核驱动和设备请求 | 最先核对的证据 |
| --- | --- | --- |
| 普通 GPU 容器 | 常见配置使用节点 NVIDIA 驱动，容器得到分配的设备及所需用户态库 | 分配记录、设备清单、宿主驱动与容器库兼容性 |
| gVisor 的 nvproxy | 对支持的 GPU 接口进行代理，底层使用匹配的宿主驱动 | runsc 的 GPU 支持、驱动版本、所需设备文件与 ioctl 是否受支持 |
| Kata 的 VFIO 直通示例 | 宿主由 vfio-pci 管理用于直通的设备，客户机内使用对应 GPU 驱动 | PCI 地址与绑定、虚拟机设备分配、客户机枚举和驱动初始化 |

[gVisor GPU 文档](https://gvisor.dev/docs/user_guide/gpu/)列出了支持的驱动和接口范围。一个 CUDA 示例可以运行，不能推出自定义算子、性能采集接口或 RDMA 也可用。反过来，直通方案也不必通过 nvproxy；其检查点是另一条设备链。详见[从 GPU 资源名追到驱动绑定](./04-GPU-NPU-MIG-MPS-vGPU多租户隔离边界.md)。

## 7. 安全测试

对模型服务同时检查两个方向：已分配的设备可见、模型能只读加载、工作缓存可以更新；无关的设备、宿主目录和运行时套接字不应出现在业务规约中。把准入结果、运行时设备清单与正常业务结果分别留证。

参考：[Kubernetes Pod Security Standards](https://kubernetes.io/docs/concepts/security/pod-security-standards/)、[Kubernetes seccomp](https://kubernetes.io/docs/tutorials/security/seccomp/)、[AppArmor](https://apparmor.net/)。
