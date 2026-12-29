---
title: "kubectl logs 有错误，SLS 或 Kibana 为什么搜不到"
sidebar_label: "15. 从容器日志到 SLS 与 ELK"
sidebar_position: 15
description: "跟踪一行模型日志从 stderr 到节点文件、采集规则和检索索引的路径，用请求号、容器实例和时间窗定位日志缺口。"
tags: [Kubernetes, containerd, SLS, LoongCollector, ELK]
---

# kubectl logs 有错误，SLS 或 Kibana 为什么搜不到

`atlas-chat` 的用户收到 504。值班人员用 `kubectl logs` 找到 `request_id=r781` 的一条超时记录，监控平台搜同一个请求号却只看到网关日志。究竟是后端没收到请求、日志没送出去，还是查询方式有问题？

下面用一次构造的请求走两条独立路径。SLS 是阿里云日志服务；ELK 指 Elasticsearch、Logstash 和 Kibana 组成的一类方案。两者是可选目的地。看到其中一套的采集器，不能推断同时写入了另一套。

## 1. 日志在哪里分叉

```mermaid
flowchart TD
  M["模型 main 容器"] --> S["stdout 与 stderr"]
  S --> F["运行时写入节点容器日志"]
  F --> K["kubelet 读取本地日志"]
  K --> U["API Server → kubectl logs"]
  F --> A["节点代理匹配采集规则"]
  M -. "另写文件，需可见且匹配" .-> A
  A --> P["解析、过滤、排队与发送"]
  P -->|"方案一"| L["SLS Project / Logstore"]
  P -->|"方案二"| E["可选 Logstash → Elasticsearch"]
  L --> Q["SLS 查询"]
  E --> D["Kibana Discover"]
  G["网关访问日志"] -. "单独核实规则与去向" .-> W["网关日志目标"]
```

常见 Linux 节点上，kubelet 把日志目录交给容器运行时，containerd 按 CRI 约定落盘。常见位置是 `/var/log/pods`，`/var/log/containers` 下也常有指向实际文件的符号链接。实际以节点配置为准。对比同一条消息的两种视图：

```text
节点文件：2026-06-08T02:15:01.120Z stderr F {"request_id":"r781","stage":"decode","msg":"timeout"}
应用内容：{"request_id":"r781","stage":"decode","msg":"timeout"}
```

前缀提供运行时时间、流和分片标记。`F` 表示完整记录或分片的最后一段，遇到 `P` 要先考虑拼接。把整行含前缀的文本直接交给 JSON 解析器，不一定能提取出 `request_id`。一段应用异常堆栈跨多行，又是另一种需要处理的合并问题。

## 2. 先固定容器实例和时间窗

```bash
kubectl -n demo get pod infer-a -o json | jq '{
  uid:.metadata.uid,node:.spec.nodeName,
  containers:[.status.containerStatuses[] |
    {name,containerID,restartCount,started:.state.running.startedAt}]}'
kubectl -n demo logs infer-a -c main --timestamps \
  --since-time=2026-06-08T02:14:00Z --tail=500 | grep -F r781
# 同一 Pod 的 main 确实有过重启时，再查上一实例
kubectl -n demo logs infer-a -c main --previous --timestamps \
  --since-time=2026-06-08T02:14:00Z --tail=500 | grep -F r781
```

`--previous` 指同一个 Pod 内容器的前一个实例，不会跨 UID 找已删除的旧 Pod。`--tail=500` 只是最后 500 行；容器日志轮转后，`kubectl logs` 也只提供最新日志文件的内容。找不到记录时先检查时间和轮转，不能从一次空结果推出应用没写过。

## 3. 采集器运行正常，只能说明进程还在

以 SLS 为例，常见方案由控制器分发规则，Logtail 或 LoongCollector 等采集器按规则工作。采用 DaemonSet 部署时，各节点的代理分别读取本机文件。调度到控制面节点的代理也可能在采集系统组件。要查模型日志，应找 **infer-a 所在节点**上的那份代理。下面用虚构的 `log-agent` 演示，只读挂载和状态：

```bash
kubectl -n observability get pods --field-selector spec.nodeName=gpu-a -o wide
kubectl -n observability get ds log-agent -o json | jq '
  .spec.template.spec |
  {sources:[.volumes[]? | select(.hostPath) | {name,path:.hostPath.path}],
   readers:[.containers[] | {name,mounts:[.volumeMounts[]? |
     {name,mountPath,readOnly}]}]}'
```

按卷名连接两列：主机目录是否挂进了**负责读取的容器**？符号链接指向的目录是否也可见？能否读取？若应用只写 `/app/logs/error.log`，代理只看标准流，就要另查文件是否共享及文件采集规则。不要为了查一行日志给容器开放整台主机的读写权限。

| 检查点 | 一种能解释缺口的现象 | 还应看什么 |
|---|---|---|
| 发现 | 代理在 gpu-b 正常，gpu-a 没有对应实例 | 节点选择、污点、代理调度状态 |
| 匹配 | 规则只收 `stdout`，异常来自 `stderr` | 实际生效的集群、命名空间、标签、容器名和流 |
| 读取 | 文件增长，读取位置连续不动 | 轮转前后的文件身份、权限、采集滞后 |
| 处理 | 读入量增长，解析失败或过滤计数也增长 | CRI 解包、JSON 解析、丢弃或保留原文策略 |
| 发送 | 缓冲积压、重试或目标拒收 | 目的地、凭据有效性、限额与接收确认 |

一个 10 MiB 文件，代理读到 8 MiB，说明同一文件还有约 2 MiB 未读。读到 10 MiB 也不能证明接收端已经持久化。进度文件用于恢复读取位置，不能补出已经清理的旧内容。若采集器停机期间发生了轮转，要检查旧文件是否还在、能否继续跟踪，以及缓冲中的记录是否可重发。

## 4. 用一条命中的原文区分没送到与没解析

先核对目的地和时间。`02:15:01Z` 是 UTC，东八区界面对应 10:15:01。应用事件时间、运行时记录时间和采集到达时间可能不同。用覆盖三者的短时间窗，先找原文，再加字段条件。以下都假设已选择日志目标并且相应字段可检索。

| 平台 | 看哪一份数据 | 先宽后窄的示例 |
|---|---|---|
| SLS | 地域、Project、Logstore、全文与字段索引 | 全文 `r781`，再查 `request_id:r781` |
| Kibana Discover | Data View、实际索引或数据流、时间字段 | KQL `message : "r781"`，再查 `request_id : "r781"` |

假设 `message` 是可分词的文本，`request_id` 是独立的精确值字段。宽查询命中了同一容器、同一时刻的下面这条文档，窄查询却没有结果：

```json
{
  "container": "main",
  "message": "{\"request_id\":\"r781\",\"stage\":\"decode\",\"msg\":\"timeout\"}"
}
```

这条记录中的请求号被包在字符串里，没有顶层 `request_id` 字段。原文已经到达，优先检查解包、字段提取和索引，而不是重启模型。如果字段已存在，检查实际层级、字段类型、索引生效范围和旧数据是否已处理。连全文索引都没有时，宽查询也可能找不到，需结合可用的原始记录视图或接收端写入记录判断。

## 5. 把网关和模型重新接上

```text
02:14:59.900Z  网关    r781  attempt=1  上游指向 g1
02:15:00.000Z  引擎    r781  收到请求
02:15:00.900Z  网关    r781  返回 504
02:15:01.120Z  引擎    r781  decode timeout
```

如果时钟已对齐、请求号确实透传且没有其他尝试，可以判定这次请求到过引擎，网关先结束等待。仍不能据此把超时归因于 GPU：还需要排队、执行、首字返回和各层超时预算。若网关有重试，按尝试编号、上游地址和副本身份拆开，避免把第一次失败和第二次成功接成一条时间线。

如果集中日志内只有引擎任务号，没有外部请求号，要回到 API 受理记录找两套编号的对应关系。参见[含重试、乱序与重复采集的完整例子](../../sre/observability/kubernetes/13-从入口请求到容器实例与推理任务的日志追踪.md)。

**问题：** 一台节点上，通用采集器 Ready，另一份网关采集器不断重启。能断定模型日志全丢了吗？

**答案：** 不能。分别找两份生效规则的输入、匹配对象和输出，再用同一时间窗的样本核对。没有证据表明模型日志经过网关采集器，就不能把它的重启当作模型日志缺失的原因。

[容器日志架构](https://kubernetes.io/docs/concepts/cluster-administration/logging/) · [SLS 采集方案](https://help.aliyun.com/zh/sls/kubernetes-cluster-container-log-collection-instructions) · [SLS 索引](https://help.aliyun.com/zh/sls/create-indexes) · [Kibana 查询语言](https://www.elastic.co/docs/explore-analyze/query-filter/languages/kql)

[LoongCollector 处理和可靠性](../../cloud-native/public-cloud/alibaba-cloud/sls/02-LoongCollector采集解析加工与可靠性.md) · [ELK 与 EFK](../../sre/observability/logging-platforms/00-ELK与EFK日志平台学习路线.md) · [回到集群学习路线](./00-统一学习路线.md)
