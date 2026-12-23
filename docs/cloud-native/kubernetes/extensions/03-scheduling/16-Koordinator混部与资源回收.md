---
title: "在线推理与离线任务混部：空闲 CPU 能借多少"
sidebar_label: "16. Koordinator 混部与资源回收"
sidebar_position: 16
description: "按时间窗口区分资源申请、利用率、可出借容量和实际干扰，阅读 Koordinator 的批资源、抑制与驱逐。"
tags: [Koordinator, QoS, 混部, Kubernetes]
---

# 在线推理与离线任务混部：空闲 CPU 能借多少

一台推理节点有 32 个逻辑 CPU。在线服务申请了 26 个，白天实际只用 9 个。能不能让离线清洗任务用剩下的 23 个？先确定哪些 CPU 已经承诺给了谁，哪些只是这一刻没有执行指令。

## 1. 两种账与一条反馈路径

常规调度用请求做资源适配。若 32 是 Allocatable，其他请求忽略，则新增普通容器的 CPU 请求预算只有 6。降低在线请求换取调度空间，会一并改变未来可承诺给在线任务的资源，甚至改变按请求计算的 HPA 利用率。

Koordinator 的一种混部路径是在常规资源之外，估算可供低优先级任务使用的批资源。节点侧采集负载，控制器更新可分配量，调度器按对应资源选节点，节点代理在负载变化时执行保护策略。示例中可见 `kubernetes.io/batch-cpu`、`kubernetes.io/batch-memory`；需核对组件版本与准入后的实际资源名。两套账背后是同一台物理机。

```text
在线流量增加 → 空闲量缩小 → 下调后续可承诺的批资源
                         → 对已运行任务另做限速、隔离或驱逐
```

只调小可供调度的数量，并不会自动让已运行的任务停止消耗 CPU。这正是节点侧保护不可缺少的原因。

## 2. 手算一个保护水位

为便于推演，用简化预算，不复刻产品公式。假设节点允许在线及批任务合用的 CPU 目标为 24 核，已另留系统和突发余量。观察窗口内在线用量按较高分位估算，当前批任务用量 8 核。

| 时段 | 在线估计 | 批任务总预算 | 当前还能再借 |
|---|---:|---:|---:|
| 平稳 | 10 | 14 | 6 |
| 突发 | 21 | 3 | 0，原用量还多 5 |

水位过高，突发时在线线程排队；过低，批作业完成慢。若采样和执行滞后，平均值明明未超，短时间的排队仍可能拉高首字延迟。CPU 可以减少时间份额或缩小运行范围，内存中的匿名页却不能靠降低 CPU 预算直接释放。

## 3. 从资源名查到干扰证据

```bash
kubectl get node worker-a -o json | jq '.status.allocatable |
  with_entries(select(.key | test("batch|cpu|memory")))'
kubectl -n demo get pod preprocess -o json | jq '{
  qos:.status.qosClass,priority:.spec.priorityClassName,
  resources:[.spec.containers[] | {name,resources}]}'
# 在 Linux 节点看主机级压力，不是单个 Pod 的压力
cat /proc/pressure/cpu /proc/pressure/memory
```

按正式配置确认在线和批任务分类。Kubernetes 原生 QoS、PriorityClass 和混部组件自己的分类分别影响不同决策。看到 `BestEffort` 不能单独证明已启用批资源回收。

一次模拟对照：在线请求量和输入长度相近，批任务开始后 CPU 等待升高、模型线程送卡间隔扩大、GPU 空闲变多。如果批任务被抑制后等待与延迟同时下降，支持 CPU 干扰假设。若此时内存压力和磁盘读也同时回落，仍需分离页缓存和 I/O 竞争。驱逐则会终止任务，要把检查点、重试和重复写入的代价计入选择。

**问题：** 换成没有混部插件的自建集群，能保留什么？

**答案：** 可以保留分类、容量核算和延迟保护目标。先用节点池分离、请求与限制、优先级等原生能力建立边界；批资源的动态估算和节点回收需要另外的实现，不能只搬运扩展资源键。

[ACK 混部](https://help.aliyun.com/zh/ack/product-overview/ack-koordinator-fka-ack-slo-manager/) · [批资源](https://koordinator.sh/docs/best-practices/batch-colocation-quick-start) · [抑制策略](https://koordinator.sh/docs/user-manuals/slo-config) · [CPU 驱逐](https://koordinator.sh/docs/user-manuals/cpu-evict) · [队列准入](./15-ElasticQuota与Koordinator和ACK任务队列.md)
