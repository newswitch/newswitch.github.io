---
title: "Prometheus GPU 告警策略设计"
sidebar_label: "02. Prometheus GPU 告警策略设计"
sidebar_position: 2
description: "有 DCGM 指标之后，要把「异常」变成可行动的告警：太敏感会疲劳，太迟钝会漏掉掉卡。本文给出分级思路与示例规则，指标来源见 第 38 篇；栈部署见 kube-prometheus。"
tags: ["Prometheus", "Alertmanager", "DCGM", "GPU", "告警", "学习路线"]
date: 2026-07-22 18:35:00
categories: 云原生
---

# Prometheus GPU 告警策略设计

有 DCGM 指标之后，要把「异常」变成可行动的告警：太敏感会疲劳，太迟钝会漏掉掉卡。本文给出分级思路与示例规则，指标来源见 [第 38 篇](./01-DCGM%20Exporter%20GPU%20监控指标详解.md)；栈部署见 [kube-prometheus](https://docs.nvidia.com/datacenter/cloud-native/gpu-telemetry/latest/kube-prometheus.html)。

## 1. 分级原则

| 级别 | 含义 | 例 |
|------|------|-----|
| **P0 紧急** | 硬件/节点不可用，立刻人肉 | Xid 关键错误、GPU 消失、节点 NotReady |
| **P1 严重** | 服务降级或大面积风险 | 高温持续、ECC UE、Device Plugin Down |
| **P2 警告** | 需排班处理 | 高显存、replay 上涨、利用率长期异常 |
| **P3 信息** | 容量与成本 | 队列积压、低利用率浪费 |

每条规则写清：**持续时间（for）**、**聚合标签**、**runbook 链接**（指向本系列排障篇）。

### 1.1 先建立统一设备契约

以下按 Exporter 4.10 默认名称/单位编写，且只覆盖非 MIG、独占整卡的物理设备视图。
抓取任务 `dcgm-physical` 必须来自独立的设备级采集视图，不启用 Pod/容器/HPC/DRA 用量映射，
并在 Target Label 中加入 `cluster`；节点标签使用 `hostname`，`UUID` 表示物理设备。
不能只给带进程归因的指标改一个 Job 名，就把它当物理活动率。

先创建站点自定义 Recording Rule：

```yaml
groups:
  - name: gpu-device-contract
    rules:
      - record: site_gpu_device_util_ratio
        expr: max by (cluster, hostname, UUID) (DCGM_FI_DEV_GPU_UTIL_RATIO{job="dcgm-physical",GPU_I_ID="",UUID=~"GPU-.+"})
      - record: site_gpu_device_memory_used_bytes
        expr: max by (cluster, hostname, UUID) (DCGM_FI_DEV_FB_USED_BYTES{job="dcgm-physical",GPU_I_ID="",UUID=~"GPU-.+"})
      - record: site_gpu_device_memory_free_bytes
        expr: max by (cluster, hostname, UUID) (DCGM_FI_DEV_FB_FREE_BYTES{job="dcgm-physical",GPU_I_ID="",UUID=~"GPU-.+"})
```

这里的 `max` 只用于相同设备的重复观测去重，不是把不同 Pod/MIG 的利用率归并成物理测量。
三种规则必须具有同一身份和采集范围；旧名称需在独立兼容分支中换算，不能把 80% 当成 Ratio 80。
不支持或缺失的字段保留为 No Data，并独立监控 Target 和预期设备集合，不能补零当空闲。
[4.9 名称与单位迁移](https://github.com/NVIDIA/dcgm-exporter/releases/tag/4.9.0)、
[4.10 默认字段](https://github.com/NVIDIA/dcgm-exporter/blob/4.10.0/etc/default-counters.csv)。

## 2. 硬件与健康

```yaml
groups:
  - name: gpu-health
    rules:
      - alert: GPUXidError
        expr: DCGM_FI_DEV_XID_ERROR{job="dcgm-physical"} > 0
        for: 2m
        labels:
          severity: critical
        annotations:
          summary: "GPU {{ $labels.UUID }} on {{ $labels.hostname }} Xid={{ $value }}"
          runbook: "见系列第 47 篇 Xid 排查"

      - alert: GPUHighTemperature
        expr: DCGM_FI_DEV_GPU_TEMP_CELSIUS{job="dcgm-physical"} > 85
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "GPU 温度过高 {{ $value }}℃"

      - alert: GPUCriticalTemperature
        expr: DCGM_FI_DEV_GPU_TEMP_CELSIUS{job="dcgm-physical"} > 90
        for: 2m
        labels:
          severity: critical

      # ECC：字段名以你导出的 CSV 为准，示意
      - alert: GPUECCUncorrectable
        expr: increase(DCGM_FI_DEV_ECC_DBE_VOL_TOTAL[1h]) > 0
        for: 0m
        labels:
          severity: critical
        annotations:
          summary: "不可纠正 ECC 增加，安排下线检修"
```

阈值按卡型与机房空调调整；数据中心常把 warning 设在厂商规格以下留余量。

Xid 字段是最近错误编号，不是 Counter，不能对它求 `rate` 来统计事件。
持续非零也不证明错误刚刚再次发生，应关联内核日志时间；使用额外 Xid 事件 Counter 时，先启用对应采集并处理重置。
ECC 为可选字段，规则存在但指标未导出时不会自动告警。

## 3. PCIe / 链路

```yaml
      - alert: GPUPCIeReplayRising
        expr: increase(DCGM_FI_DEV_PCIE_REPLAY_TOTAL{job="dcgm-physical"}[30m]) > 10
        for: 10m
        labels:
          severity: warning
        annotations:
          summary: "PCIe replay 上升，检查槽位/线缆/ACS"
```

与 NCCL 跨机问题交叉时，再查 [训练网络全链路排障](../../../networking/ai-fabric/production/07-训练网络全链路故障排查.md) / [NCCL Timeout](../../../gpu/cluster/troubleshooting/07-NCCL%20Timeout%20排查流程.md)。

## 4. 软件栈与调度

纯 DCGM 看不到的，用 kube-state-metrics / 探针补：

```yaml
  - name: gpu-stack
    rules:
      - alert: NVIDIADevicePluginDown
        expr: |
          kube_daemonset_status_number_unavailable{
            namespace="gpu-operator",
            daemonset="nvidia-device-plugin-daemonset"
          } > 0
        for: 5m
        labels:
          severity: critical
        annotations:
          summary: "Device Plugin 不可用，GPU 可能无法调度"

      - alert: DCGMExporterDown
        expr: up{job=~".*dcgm.*"} == 0
        for: 5m
        labels:
          severity: warning

      - alert: GPUPodPendingTooLong
        expr: |
          kube_pod_status_phase{phase="Pending"} == 1
          and on(pod,namespace) kube_pod_labels{label_app=~".*gpu.*|.*vllm.*|.*train.*"}
        for: 30m
        labels:
          severity: warning
        annotations:
          summary: "GPU 相关 Pod Pending 过久，查配额/污点/空闲卡"
          # 更精确可用：等待资源含 nvidia.com/gpu 的自定义记录规则
```

Pending 精细规则可对 `kube_pod_container_resource_requests{resource="nvidia_com_gpu"}` 与调度失败事件做记录规则，按集群习惯裁剪。

Device Plugin 并不保证提供一个叫 `nvidia-device-plugin` 的 Prometheus Job。
上例检查 KSM 中的 DaemonSet 状态，Namespace/名称需按实际安装替换；还需监控 KSM 本身和预期对象缺失，
因为整个 DaemonSet 被删除后，这条状态时序也可能消失。设备是否可调度再结合 Node Allocatable 与 Pod 事件判断。

## 5. 利用率与容量

```yaml
      - alert: GPUResidentLowActivity
        expr: |
          site_gpu_device_util_ratio < 0.05
          and site_gpu_device_memory_used_bytes > 1024 * 1024 * 1024
        for: 45m
        labels:
          severity: info
        annotations:
          summary: "高显存低活动候选：先确认请求量、预留和等待原因"
          runbook: "第 41 篇"

      - alert: GPUClusterSaturation
        expr: |
          (
            sum by (cluster) (site_gpu_device_util_ratio > bool 0.8)
            /
            count by (cluster) (site_gpu_device_util_ratio)
          ) > 0.9
        for: 30m
        labels:
          severity: warning
        annotations:
          summary: "观测设备中高活动占比过高，结合 SLO、等待和库存确认容量风险"
```

「低利用率浪费」也可单独做日报，不必全部进即时告警。

## 6. 推理业务侧（可选）

若已抓 vLLM `/metrics`（[第 28 篇](../../../ai-systems/inference/serving/06-大模型推理服务性能指标设计.md)）：

```yaml
      - alert: VLLMHighQueue
        expr: vllm:num_requests_waiting > 50
        for: 10m
        labels:
          severity: warning

      - alert: VLLMKVCacheNearFull
        expr: vllm:kv_cache_usage_perc > 0.95
        for: 10m
        labels:
          severity: warning
```

KV 高 + GPU 活动高，只能形成容量假设，还需看排队、Prefill/Decode、输入长度、Goodput 和扩容收益；
KV 高 + 活动低也可能是预分配、Host 等待或通信阻塞，不能凭两条曲线直接确定根因。
`kv_cache_usage_perc` 的阈值按端点真实单位核对，不因名称含 `perc` 就自动乘 100。

## 7. 落地注意

1. **for 按风险设置**：效率信号可持续观察，严重错误不应统一等待 2～10 分钟
2. **按 cluster/hostname/UUID 分组**，实例视图另外携带 MIG 身份
3. **inhibit**：先验证 Node 名与设备 hostname 的身份映射，再按风险抑制明确的衍生信号；不默认同名，也不隐藏业务 SLO
4. **路由**：P0 进值班电话；P2 进工单/IM
5. **先在 Prometheus UI 验证 expr**，再写入 PrometheusRule

```bash
promtool check rules gpu-alerts.yaml
```

上文是原生规则文件中的 `groups`/`rules` 结构。合并各片段后先用匹配版本的 promtool 检查；
Operator 部署还需包装为 `monitoring.coreos.com/v1` 的 PrometheusRule，并让 `spec.groups` 和 Rule Selector 正确匹配，
不能直接对仅含 `groups` 的文件执行 `kubectl apply`。

## 8. 小结

| 类别 | 代表告警 |
|------|----------|
| 健康 | Xid、高温、ECC |
| 链路 | PCIe replay |
| 栈 | Device Plugin / exporter Down、Pending |
| 效率 | 占卡低利用率、集群饱和 |
| 业务 | vLLM 排队 / KV |

下一篇：[Grafana GPU 集群总览看板设计](./03-Grafana%20GPU%20集群总览看板设计.md)。

## 9. 参考与致谢 {/* #参考与致谢 */}

- [使用 DCGM 监控 Kubernetes 中的 GPU](https://developer.nvidia.cn/blog/monitoring-gpus-in-kubernetes-with-dcgm/)
- [Setting up Prometheus](https://docs.nvidia.com/datacenter/cloud-native/gpu-telemetry/latest/kube-prometheus.html)
- [About GPU Telemetry](https://docs.nvidia.com/datacenter/cloud-native/gpu-telemetry/latest/index.html)

告警阈值需按机房与卡型校准；本文提供可改的模板而非绝对标准。
