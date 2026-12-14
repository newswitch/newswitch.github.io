---
title: "Falco Kubernetes 部署、输出链路、性能与丢事件排查"
sidebar_label: "03. 部署与运行排查"
sidebar_position: 3
description: "说明 Falco Helm 部署中的版本、权限、节点覆盖、规则校验和事件到告警的逐层验证。"
tags: [Falco, Helm, Kubernetes, 性能分析]
---

# Falco Kubernetes 部署、输出链路、性能与丢事件排查

运行时检测属于宿主机观测基础设施。部署成功至少要同时满足节点覆盖、驱动可用、事件进入、规则加载、上下文可用和告警可送达，不能只检查 DaemonSet 的 Ready 数。

## 1. 先锁定五类版本

记录 Kubernetes/内核与架构、Falco 二进制、Chart、驱动方式、规则和插件版本。Chart 可能修改默认值和安全上下文，规则包可能独立升级；“镜像没变”不代表检测逻辑没变。

部署可先在本地查看受信任 Chart，不直接安装：

```bash
helm repo add falcosecurity https://falcosecurity.github.io/charts
helm repo update
helm search repo falcosecurity/falco --versions
helm show chart falcosecurity/falco --version "$FALCO_CHART_VERSION"
helm show values falcosecurity/falco --version "$FALCO_CHART_VERSION"
```

先把 `FALCO_CHART_VERSION` 设置为选定的正式 Chart 版本，不使用占位值执行。上面操作访问仓库并写本地 Helm 缓存，但不修改集群。接着用 `helm template` 离线审阅目标节点选择、容忍、宿主路径、ServiceAccount、权限和镜像；模板通过不等于驱动运行成功。[部署文档](https://falco.org/docs/setup/kubernetes/)还说明了 Chart 与引擎的版本区别。

## 2. 配置层次不要混用

Chart 的 `values.yaml`、Falco 引擎配置、规则文件不是同一种配置。引擎侧的典型片段如下，不应原样当作任意 Chart 的顶层 values：

```yaml
engine:
  kind: modern_ebpf
json_output: true
stdout_output:
  enabled: true
```

Chart 可能用 `driver.kind` 选择驱动，并将 `falco` 对象映射成引擎配置。实际键必须按锁定版本的 values 和渲染结果确认。不要把文档中的旧键复制到新 Chart 后，仅凭 Helm 没报错就认为已生效；未知 values 键未必都会被拒绝。

定制规则应使用独立文件或 Chart 支持的规则机制，不直接在运行中 Pod 内改默认文件。规则和镜像一起经过审查与灰度，避免重新调度后规则消失。

## 3. 权限与覆盖检查

Falco 需要访问内核采集能力和必要的运行时信息。modern eBPF 的最小权限取决于内核、引擎和部署模式，不应不分环境地承诺“任何节点只要几项 Capability 就够”。

节点有 Taint 时，DaemonSet 未配置适当 Toleration 就可能漏掉专用 GPU 或控制面节点；配置了 NodeSelector 也可能只覆盖一部分机器。覆盖数应以“需要检测的节点集合”为分母，而不是总节点数或已经创建的 Pod 数。

```bash
kubectl -n falco get daemonset -o wide
kubectl -n falco get pods -o wide
kubectl -n falco get events --sort-by=.metadata.creationTimestamp
```

这些为只读诊断命令。然后查看采集器启动日志中的驱动、规则和插件信息，验证实际运行配置，而不只看提交的 values。

## 4. 区分三种“丢失”

| 阶段 | 典型现象 | 优先检查 |
| --- | --- | --- |
| 内核采集到用户态 | 采集 dropped events 增长 | 事件速率、缓冲、CPU 限额、用户态消费能力 |
| 用户态规则 | 没有预期命中 | 事件源、规则加载、字段、例外与上下文 |
| 告警输出 | 引擎有结果，平台没收到 | 输出队列、接收器、网络、限额与重试 |

采集事件量、命中量和发送量本来就不相等。绝大多数系统调用不会命中安全规则，因此不能用“事件数远大于告警数”判断丢事件。

采集缓冲耗尽会影响检测完整性，相关机制见 [Dropped Syscall Events](https://falco.org/docs/concepts/event-sources/kernel/dropped-events/)。先确认事件产生与消费速率，再考虑缓冲、CPU、规则成本和输出解耦；盲目把缓冲扩大可能只增加内存，并延迟再次溢出。

## 5. 输出链路也是关键依赖

结构化输出便于保留规则名、优先级、节点/容器/进程和时间。接收器负责分组、脱敏、路由和通知时，还应防止自己形成单点；命中风暴不应直接等比例转成聊天消息。

Falcosidekick 等组件属于可选告警转发层，不等于 Falco 内核采集器，也不能补回采集层已丢失的事件。输出确认和重试也不应被笼统称为端到端恰好一次；用唯一关联信息核对接收与去重结果。

## 6. 性能问题怎么缩小

把高负载区间对齐到事件速率、用户态 CPU、采集丢失、规则改动和输出阻塞。文件/网络密集型工作负载可能产生大量事件，不能照搬一个空闲节点的资源配置。

先使用官方支持的指标和采集统计，再评估是否调整规则集合或观测范围。为降低开销排除事件类型时，要说明会损失哪些检测能力。安静不是唯一优化目标，覆盖和资源消耗需要同时报告。

## 7. 自检与解答

**问题：所有 Falco Pod 都 Ready，是否证明全节点都受到检测？**

不证明。还需核对目标节点集合、调度约束、驱动、规则和实际事件流。Ready 的实例可能只部署在部分节点。

**问题：提高告警接收器副本数，是否能解决内核事件丢失？**

不能直接解决。先定位丢失阶段；内核到用户态的瓶颈通常需要从采集缓冲和消费能力入手，而不是只扩最后一跳。
