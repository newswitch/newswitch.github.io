---
title: "DCGM Exporter GPU 监控指标详解"
sidebar_label: "01. DCGM Exporter GPU 监控指标详解"
sidebar_position: 1
description: "解释 DCGM Exporter 4.10 的部署配套、默认指标与单位迁移、健康探针、MIG 实体和 Pod 归因边界。"
tags: ["DCGM", "dcgm-exporter", "Prometheus", "GPU", "监控", "学习路线"]
date: 2026-07-22 18:30:00
categories: 云原生
---

# DCGM Exporter GPU 监控指标详解

GPU 集群没有指标，就无法做容量、排障和租户对账。推荐栈：**DCGM → dcgm-exporter → Prometheus → Grafana**。本文整理自 [使用 DCGM 监控 Kubernetes 中的 GPU](https://developer.nvidia.cn/blog/monitoring-gpus-in-kubernetes-with-dcgm/)、[About GPU Telemetry](https://docs.nvidia.com/datacenter/cloud-native/gpu-telemetry/latest/index.html)、[DCGM Exporter](https://docs.nvidia.com/datacenter/cloud-native/gpu-telemetry/latest/dcgm-exporter.html)。前置：[GPU Operator](../../../gpu/cluster/device-management/05-NVIDIA%20GPU%20Operator%20架构与组件说明.md)（默认可带上 dcgm-exporter）。

## 1. 监控栈长什么样

```text
GPU 节点
  └─ DCGM (nv-hostengine，可嵌入 exporter)
       └─ dcgm-exporter :9400/metrics
            └─ Prometheus scrape (+ ServiceMonitor)
                 ├─ Grafana 看板
                 └─ Alertmanager 告警
```

要点：

- **DCGM**：数据中心 GPU 管理与遥测（健康、诊断、功耗/时钟策略等）
- **dcgm-exporter**：用 Go 绑定拉 DCGM 字段，以 Prometheus 格式暴露
- **Kubelet Pod Resources API**（`/var/lib/kubelet/pod-resources`）：把 GPU 指标打上 **Pod / Namespace** 标签，才能做「谁在用哪张卡」

GPU Operator 默认会部署 dcgm-exporter；也可单独 Helm 安装。

## 2. 部署方式

当前正式入口为 Exporter 4.10.0，随包 DCGM 为 4.8.0，官方 Chart 也为 4.10.0。
三个坐标分别记录；GPU Operator 用户应采用其支持的组合，不能越过兼容矩阵单独换镜像。
[4.10.0 发行](https://github.com/NVIDIA/dcgm-exporter/releases/tag/4.10.0)、
[固定 Chart](https://github.com/NVIDIA/dcgm-exporter/blob/4.10.0/deployment/Chart.yaml)。

### 2.1 已有 GPU Operator

确认 DaemonSet / Pod 在跑：

```bash
kubectl get pods -A | grep -i dcgm
kubectl get svc -A | grep dcgm
```

指标端口常见为 **9400**。

### 2.2 单独 Helm（官方 Telemetry 文档路径）

先按 [Prometheus 部署](../prometheus/03-deployment-scaling/09-二进制-systemd-Docker-Helm-Prometheus-Operator与kube-prometheus-stack.md)
建立固定的 Stack/Operator 组合。下面只演示独立安装 Exporter；已有 Operator 管理的实例不要重复安装。
生产另行准备资源、权限、抓取选择器、NetworkPolicy 和 TLS Values，不默认把 Prometheus 开成 NodePort：

```bash
helm repo add gpu-helm-charts https://nvidia.github.io/dcgm-exporter/helm-charts
helm repo update
helm upgrade --install dcgm-exporter gpu-helm-charts/dcgm-exporter \
  --version 4.10.0 \
  --namespace gpu-monitoring --create-namespace
```

核对渲染出的 ServiceMonitor 是否被 Prometheus 选择，不能以 Helm 安装成功替代 Target 和指标验收。

### 2.3 Docker 快速验证

```bash
DCGM_EXPORTER_IMAGE=nvcr.io/nvidia/k8s/dcgm-exporter:4.10.0
docker run -d --rm \
  --name dcgm-exporter --gpus all --cap-add SYS_ADMIN \
  -p 127.0.0.1:9400:9400 \
  "$DCGM_EXPORTER_IMAGE"

curl localhost:9400/metrics | head
```

4.9 起正式镜像使用 Distroless，不再拼接旧 `-ubuntu22.04` 标签，也不能假设容器里有 Shell。
上例仅绑定本机 9400；`SYS_ADMIN` 用于受控验证，生产按 DCGM/MIG/Profiling 的实际权限要求收敛。

若已有 `nv-hostengine`，可连接单独管理的 Host Engine。客户端库不低于服务端只是连接的技术前提，
不是任意两版都获支持的保证；应使用发行说明中经过测试的组合。
桥接网络中容器内 `localhost` 指容器自身，不是宿主机。
[版本兼容条件](https://docs.nvidia.com/datacenter/dcgm/latest/installation/install-dcgm-exporter.html)。

### 2.4 健康探针与配置迁移

4.10 的指标监听不再提供旧 `/health`。Chart 默认使用独立 HTTP 健康端口 9401，
`/healthz` 用于启动/存活，`/readyz` 用于就绪。定制配置的 `server.listen_health` 必须与 Chart 的探针端口一致；
即使 Metrics 使用 TLS/认证，也不能把同样的 Scheme 和路径机械复制给探针。
4.9 的 Helm 参数已转向 `config` 与 `configMap`，旧 Values 不是简单原样继承。
[4.9 配置迁移](https://github.com/NVIDIA/dcgm-exporter/releases/tag/4.9.0)、
[4.10 探针迁移](https://github.com/NVIDIA/dcgm-exporter/releases/tag/4.10.0)。

### 2.5 常用参数

| 环境变量 / 参数 | 含义 |
|-----------------|------|
| `-f` / `DCGM_EXPORTER_COLLECTORS` | 采集字段 CSV（默认 counters 文件） |
| `-a` / `DCGM_EXPORTER_LISTEN` | 监听地址，默认 `:9400` |
| `-c` / `DCGM_EXPORTER_INTERVAL` | 采集间隔 ms，默认 30000 |
| `-k` / `DCGM_EXPORTER_KUBERNETES` | Kubernetes 资源映射；按目标版本的 true/false/auto 配置及所需实体视图选择 |
| `-r` / `DCGM_REMOTE_HOSTENGINE_INFO` | 连接远程 hostengine |
| `-d` | 监控哪些 GPU / MIG instance |

K8s 映射需挂载 kubelet pod-resources socket，Helm chart 一般已配好。租户视图需要映射，
独立物理卡视图则应避免混入 Pod/容器映射；不能把开启映射当成所有采集实例的统一生产设置。

## 3. 核心指标怎么读

下面按 4.10.0 的默认 CSV 解释，不把历史名称当成当前默认输出。
4.9 已把利用率百分数改为 Ratio、显存 MiB 改为 Byte、时钟 MHz 改为 Hertz、能量 mJ 改为 Joule；
4.10 又为四个 PCIe/NVLink Profiling 速率名补上 `PER_SECOND`。
自定义 Collector 可保留部分旧名称，最终应同时核对 CSV、HELP/TYPE 和实际样本，而不是只改查询字符串。
[固定字段与单位](https://github.com/NVIDIA/dcgm-exporter/blob/4.10.0/etc/default-counters.csv)。

### 3.1 利用率与 Profiling

| 指标（示例） | 含义 |
|--------------|------|
| `DCGM_FI_DEV_GPU_UTIL_RATIO` | 物理设备活动比例，0～1；不是峰值 FLOPS 使用率 |
| `DCGM_FI_PROF_GR_ENGINE_UTIL_RATIO` | Graphics/Compute Engine 活跃时间比例 |
| `DCGM_FI_PROF_TENSOR_UTIL_RATIO` | Tensor 管线活跃周期比例 |
| `DCGM_FI_PROF_DRAM_UTIL_RATIO` | 显存接口忙于收发数据的周期比例，不是显存容量比例 |

旧 `GPU_UTIL=80` 与新 `GPU_UTIL_RATIO=0.8` 不能共用阈值 80。
引擎活动、Tensor 管线活动和显存接口活动分别观察不同部件，不能相互替代。

博客用 `dcgmproftester` 打 FP16 Tensor 负载时，可见 GrActive 接近满载、Tensor 利用率升高——适合验收看板。

### 3.2 显存

| 指标 | 含义 |
|------|------|
| `DCGM_FI_DEV_FB_USED_BYTES` | 已用显存 Byte，容量统计而不是传输速率 |
| `DCGM_FI_DEV_FB_FREE_BYTES` | 空闲显存 Byte |
| `DCGM_FI_DEV_FB_CAPACITY_BYTES` | 总 Framebuffer 容量；还要区分 Reserved 与可用分母 |

推理「显存打满、利用率很低」的分析见 [第 41 篇](./04-GPU%20利用率低但显存占满怎么分析.md)。

### 3.3 温度 / 功耗 / 时钟

| 指标 | 含义 |
|------|------|
| `DCGM_FI_DEV_GPU_TEMP_CELSIUS` | GPU 温度 ℃ |
| `DCGM_FI_DEV_MEMORY_TEMP_CELSIUS` | 显存温度 ℃ |
| `DCGM_FI_DEV_BOARD_POWER_WATTS` | 板卡功耗 W |
| `DCGM_FI_DEV_GPU_ENERGY_JOULES_TOTAL` | 累计能量 J，Counter；求速率后才是平均功率 |
| `DCGM_FI_DEV_SM_CLOCK_HERTZ` / `DCGM_FI_DEV_MEMORY_CLOCK_HERTZ` | SM / 显存时钟 Hz；显示 MHz 时除以 10⁶ |

高温 + 降频（时钟掉下去）会直接拖慢训练步速。

### 3.4 健康：Xid / ECC

| 指标 | 含义 |
|------|------|
| `DCGM_FI_DEV_XID_ERROR` | 最近 Xid 编号，是 Gauge，不是错误次数 Counter |
| ECC 相关字段（视 CSV） | 可纠正/不可纠正错误计数 |

Xid 专项见第 47 篇；告警规则见 [第 39 篇](./02-Prometheus%20GPU%20告警策略设计.md)。

### 3.5 PCIe / NVLink

| 指标 | 含义 |
|------|------|
| `DCGM_FI_DEV_PCIE_REPLAY_TOTAL` | PCIe Replay 累计次数，关注窗口增量与重置 |
| `DCGM_FI_PROF_PCIE_TX_BYTES_PER_SECOND` / `DCGM_FI_PROF_PCIE_RX_BYTES_PER_SECOND` | 已计算好的 Byte/s Gauge，不能再用 rate 当吞吐 |
| `DCGM_FI_DEV_NVLINK_THROUGHPUT_BYTES_PER_SECOND` | NVLink 总吞吐 Byte/s；不是链路额定带宽 |

多机训练结合 NCCL 网络篇：[NCCL 通信原理](../../../ai-systems/training/distributed/05-NCCL%20通信原理与常见问题.md)、[AI 网络可观测性](../../../networking/ai-fabric/production/05-AI网络可观测性指标体系.md)。

### 3.6 MIG

开启 MIG 后，exporter 可同时暴露 **整卡** 与 **GPU Instance** 指标（标签含 `GPU_I_PROFILE`、`GPU_I_ID` 等）。MIG 模式下调度按 instance 记账，看板需按标签区分。

## 4. 标签与「每 Pod」视角

开启 Kubernetes 映射后，指标可带 `pod`、`namespace`、`container` 等（具体 label 名以你版本为准）。这样就能：

```promql
# 已确认是 Pod 用量视图时，按命名空间观察其导出值；不是物理卡占用率
avg by (namespace) (DCGM_FI_DEV_GPU_UTIL_RATIO{namespace!=""})
```

当前默认节点标签为 `hostname`，旧看板中的 `Hostname` 需要迁移。物理身份至少组合 `cluster/hostname/UUID`，
并分离 GPU、GI、CI 等 Entity；没有 Pod 映射时不能直接生成准确的租户账单。

映射带标签不一定表示该值是进程独占测量。4.9 起部分 Pod 指标会汇总进程用量，Pod 的利用率 Ratio 甚至可能超过 1；
不能把物理卡、实例和 Pod 视图混合求和或统一截断到 100%。
详见 [GPU 容量与归因](./06-GPU容量利用率与多租户归因.md)。

## 5. 验收清单

```bash
# 1. exporter 有数据
curl -s http://<node>:9400/metrics | grep DCGM_FI_DEV_GPU_UTIL_RATIO

# 2. Prometheus 能搜到
# 在 Prometheus UI 查：DCGM_FI_DEV_GPU_UTIL_RATIO

# 3. 打负载看曲线
# kubectl run / Job 跑 CUDA 或 dcgmproftester（需 SYS_ADMIN 等，见博客）
```

导入 NVIDIA 提供的 Grafana JSON（博客与 Telemetry 文档有入口），确认利用率、功耗、显存面板有数。

## 6. 小结

| 主题 | 要点 |
|------|------|
| 部署 | Operator 自带，或 Helm + kube-prometheus-stack |
| 端点 | `:9400/metrics` |
| 必看 | 利用率 / Tensor / 显存 / 温度功耗 / Xid / PCIe·NVLink |
| 增值 | `-k` 关联 Pod/Namespace |

下一篇：[Prometheus GPU 告警策略设计](./02-Prometheus%20GPU%20告警策略设计.md)。

## 7. 从设备字段到租户视角

DCGM 的 Entity、Field 和采样值，Exporter 导出的时序，以及 Kubernetes 的 Pod/容器映射属于不同层。为设备指标附上 Pod 标签，不会自动把整卡利用率精确分摊到各租户。Time-Slicing、MPS 或其他共享方式下，一个设备值可能关联多个消费者，直接求和会重复计算。

MIG 场景也要区分物理 GPU、GI/CI 和具体字段支持。计数器不可用、不支持或采集失败，不能统一替换成零。否则看板会把监控缺口显示为“设备很闲”，进而错误缩容或计费。

## 8. 时间窗口与采样误差

教学例子：GPU 在 10 秒中工作 1 秒后空闲 9 秒，长期平均活动比例约 10%；若低频快照总在某个阶段采集，观察结果可能偏离这一比例。不同字段本身还有不同统计窗口，不能只把 scrape interval 改短就宣称获得了真实瞬时计算行为。

累计计数需要处理重启与设备重配，Gauge 与 Counter 不能机械使用同一查询。原始值的单位、有效范围和字段支持应来自目标版本定义；异常占位值与采集错误应单独过滤并告警，而不是进入普通平均数。

## 9. 缺失与低值的区别

目标抓取失败、目标消失、字段缺失、字段不支持和字段有效值为零，是五种不同状态。先看 Prometheus 抓取目标、Exporter/Host Engine、设备发现与字段输出，再看业务利用率。

NVSM 可提供整机和平台关联信息，见[整机健康模型](../../../gpu/bare-metal-fleet/08-NVSM整机健康告警与证据关联.md)。时序数据、驱动事件与主动诊断各有证据范围，不宜用单一字段覆盖全部健康判定。

## 10. 掌握检查

同一 GPU 的利用率被两个共享 Pod 各标为 80%，是否说明总利用率 160%？不是，先确定是否复制了设备级指标。设备指标消失，是否等于卡空闲？不是，先验证采集与设备状态。

## 11. 参考与致谢 {/* #参考与致谢 */}

- [使用 DCGM 监控 Kubernetes 中的 GPU](https://developer.nvidia.cn/blog/monitoring-gpus-in-kubernetes-with-dcgm/)
- [About GPU Telemetry](https://docs.nvidia.com/datacenter/cloud-native/gpu-telemetry/latest/index.html)
- [DCGM Exporter](https://docs.nvidia.com/datacenter/cloud-native/gpu-telemetry/latest/dcgm-exporter.html)
- [Setting up Prometheus](https://docs.nvidia.com/datacenter/cloud-native/gpu-telemetry/latest/kube-prometheus.html)

本文基于上述 NVIDIA 博客与官方 Telemetry 文档整理。
