---
title: "HAMi Core 与 Memory 隔离测试"
sidebar_label: "11. HAMi Core 与 Memory 隔离测试"
sidebar_position: 11
description: "保留 A40、Kubernetes 1.23 与 HAMi 2.3 的历史隔离案例，解释计算配额、显存单位和 OOM 现象，并限定其与当前共享方案的关系。"
tags: ["Kubernetes", "GPU", "HAMi", "vGPU", "隔离测试", "学习路线"]
date: 2026-07-22 16:30:00
categories: 云原生
---

# HAMi Core 与 Memory 隔离测试

![封面：HAMi 隔离测试](/images/k8s-gpu/22-HAMi/hami-isolation-test.jpg)

本文保留参考案例中 A40、Kubernetes 1.23.17 与 HAMi 2.3.13 的测试环境、截图和日志，分析相应路径的计算/内存限额。**这是历史案例，不是对当前 2.11、DRA、图模式或任意分配 API 的实测认证**，也不是建议新建 1.23 集群。当前原理与配置入口见[HAMi vGPU 原理与实践](./10-HAMi%20vGPU%20原理与实践.md)。

**省流：**

| 能力 | 结论 |
|------|------|
| Core 配额 | 该负载与 force 策略的样本曲线接近配置值，不是所有负载的 GPU Util 合同 |
| Memory 配额 | 案例中的分配路径受到限制，不能外推为全部 API 和安全边界都已验证 |

## 1. 环境准备

测试环境示例：

| 项 | 版本 / 规格 |
|----|-------------|
| GPU | A40 × 2 |
| Kubernetes | v1.23.17 |
| HAMi | v2.3.13 |

### 1.1 前置

1. 用 [GPU Operator](../device-management/05-NVIDIA%20GPU%20Operator%20架构与组件说明.md) 装好驱动 / Toolkit 等
2. 按 [HAMi 原理与实践](./10-HAMi%20vGPU%20原理与实践.md) 安装 HAMi

### 1.2 测试镜像与脚本

```bash
docker pull pytorch/pytorch:2.4.1-cuda11.8-cudnn9-runtime
```

算力压测可用 PyTorch Examples 的 ImageNet 训练 Demo（会打印每步耗时；算力越低，单步越慢）：

```bash
git clone https://github.com/pytorch/examples.git
cd examples/imagenet
python main.py -a resnet18 --dummy
```

### 1.3 关键配置：强制算力限制

需要在 Pod 中设置：

```yaml
env:
  - name: GPU_CORE_UTILIZATION_POLICY
    value: "force"
```

本案例用 `force` 排除闲置资源借用对比较的影响。其他版本与模式需先核对策略定义，不把该变量当作所有共享方案的必备开关。`gpucores` 的控制输入也不等于监控 GPU Util 必须精确等值。

### 1.4 完整测试 YAML（30% 算力示例）

用 hostPath 挂载 `imagenet` 代码目录，command 直接跑训练：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: hami-30
  namespace: default
spec:
  restartPolicy: Never
  containers:
    - name: simple-container
      image: pytorch/pytorch:2.4.1-cuda11.8-cudnn9-runtime
      command:
        - python
        - /mnt/imagenet/main.py
        - -a
        - resnet18
        - --dummy
      resources:
        requests:
          cpu: "4"
          memory: "32Gi"
          nvidia.com/gpu: "1"
          nvidia.com/gpucores: "30"
          nvidia.com/gpumem: "20000"
        limits:
          cpu: "4"
          memory: "32Gi"
          nvidia.com/gpu: "1"
          nvidia.com/gpucores: "30"   # 30% 算力
          nvidia.com/gpumem: "20000"  # 默认内存因子下为 20000 MiB，约 19.53 GiB
      env:
        - name: GPU_CORE_UTILIZATION_POLICY
          value: "force"
      volumeMounts:
        - name: imagenet-volume
          mountPath: /mnt/imagenet
        - name: shm-volume
          mountPath: /dev/shm
  volumes:
    - name: imagenet-volume
      hostPath:
        path: /root/lixd/hami/examples/imagenet  # 按实际路径修改
        type: Directory
    - name: shm-volume
      emptyDir:
        medium: Memory
```

测 60% 时，把 `name` 改成 `hami-60`，并把 `nvidia.com/gpucores` 改为 `"60"` 即可。

## 2. Core 隔离测试

### 2.1 gpucores = 30%

稳定后单步耗时大约在 **0.6s** 量级（节选）：

```text
[HAMI-core Msg(...)]: Initializing.....
=> creating model 'resnet18'
=> Dummy data is used!
Epoch: [0][  11/5005]  Time  0.605 ( 0.806)  ...
Epoch: [0][  51/5005]  Time  0.611 ( 0.645)  ...
Epoch: [0][ 101/5005]  Time  0.616 ( 0.626)  ...
Epoch: [0][ 151/5005]  Time  0.608 ( 0.617)  ...
```

Grafana / 监控上的 GPU 利用率：

![30% 算力隔离](/images/k8s-gpu/22-HAMi/hami-isolation-test1.png)

*图：利用率围绕 30% 波动，一段时间平均大致落在设定值附近*

### 2.2 gpucores = 60%

稳定后单步耗时大约在 **0.3s** 量级：

```text
Epoch: [0][  11/5005]  Time  0.227 ( 0.597)  ...
Epoch: [0][  51/5005]  Time  0.627 ( 0.327)  ...
Epoch: [0][ 101/5005]  Time  0.365 ( 0.280)  ...
Epoch: [0][ 151/5005]  Time  0.367 ( 0.289)  ...
```

对比：

| gpucores | 单步耗时（约） | 相对关系 |
|----------|----------------|----------|
| 30% | ~0.6s | 基准 |
| 60% | ~0.3s | 约快一倍，与算力翻倍相符 |

利用率曲线：

![60% 算力隔离](/images/k8s-gpu/22-HAMi/hami-isolation-test2.png)

*图：利用率围绕 60% 波动，平均与设定基本一致*

## 3. Memory 隔离测试

案例将 `nvidia.com/gpumem` 设为 **20000**；按其默认内存因子为 20000 MiB。容器内查询视图如下，显示配额不等于已经验证所有实际分配接口：

```text
|   0  NVIDIA A40  ... |  0MiB / 20000MiB | ...
```

下方历史脚本与日志将单位打印为 MB，但脚本乘数是 `1024 × 1024`，实际测试量按 MiB 计算。不能把这两个单位混用，也不能把查询总量全部留给一个 Tensor；Context、库和分配器还有开销。

### 3.1 压测脚本

```python
import torch
import sys

def allocate_memory(memory_size_mb):
    num_elements = memory_size_mb * 1024 * 1024 // 4  # float32 = 4 bytes
    try:
        print(f"Attempting to allocate {memory_size_mb} MB on GPU...")
        x = torch.empty(num_elements, dtype=torch.float32, device="cuda")
        print(f"Successfully allocated {memory_size_mb} MB on GPU.")
    except torch.cuda.OutOfMemoryError as e:
        print(f"Failed to allocate {memory_size_mb} MB on GPU: OOM.")
        print(e)

if __name__ == "__main__":
    memory_size_mb = int(sys.argv[1]) if len(sys.argv) > 1 else 1024
    allocate_memory(memory_size_mb)
```

### 3.2 结果

申请 **20000 MB**（顶满配额）：

```text
Attempting to allocate 20000 MB on GPU...
[HAMI-core ERROR (... allocator.c:49)]: Device 0 OOM 21244149760 / 20971520000
Failed to allocate 20000 MB on GPU: OOM.
```

申请 **19500 MB**：

```text
Attempting to allocate 19500 MB on GPU...
Successfully allocated 19500 MB on GPU.
```

这支持“案例对应分配路径受到限额”的判断。20000 MiB 的单 Tensor 加上其他开销可能超过总预算，而 19500 MiB 留有余量；不能仅凭这两次结果推出任意框架、异步分配、VMM 或绕过控制库的路径都被覆盖。

## 4. 小结

演示脚本只捕获明确的 OOM；其他 RuntimeError 应继续保留原始异常，不统一标成显存不足。前述历史曲线与日志不因脚本诊断改进而成为新版回归结果。

| 测试项 | 现象 | 结论 |
|--------|------|------|
| Core 30% | 单步 ~0.6s，利用率在 30% 附近波动 | 平均算力受控 |
| Core 60% | 单步 ~0.3s，利用率在 60% 附近波动 | 与 30% 对比符合预期 |
| Memory 20000 | `nvidia-smi` 显示 20000MiB；alloc 20000 OOM、19500 成功 | 超额直接 OOM |

在该历史版本、策略和样本范围内，现象符合其限额预期：

- **Core**：案例平均曲线接近设置，不能等同于 SM 硬分区或性能线性保证
- **Memory**：案例路径表现为预算限制，不等同硬件地址空间与全部故障隔离

生产验证时注意：

1. 单租户场景记得设 `GPU_CORE_UTILIZATION_POLICY=force`，否则可能测不出算力限制
2. 显存测试留一点余量（元数据 / 对齐 / 其它开销），不要卡死在配额整数上
3. 结合 DCGM / Grafana 看一段窗口的平均值，比看单个瞬时点更有意义

## 5. 参考与致谢 {/* #参考与致谢 */}

本文参考 [意琦行 / KubeExplorer - 开源 vGPU 方案 HAMi: core&memory 隔离测试](https://www.cnblogs.com/KubeExplorer/p/18964975)，并结合当前 HAMi 组件行为校订。前置阅读：[HAMi vGPU 原理与实践](./10-HAMi%20vGPU%20原理与实践.md)。
