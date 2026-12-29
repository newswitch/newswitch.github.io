---
title: "Jenkins Agent、Docker 与 Kubernetes 动态执行"
sidebar_label: "04. Agent 与动态执行"
sidebar_position: 4
description: "设计静态、容器和 Kubernetes Agent，处理镜像、Workspace、网络、ServiceAccount、资源与缓存隔离。"
tags: [Jenkins, Agent, Docker, Kubernetes, CI]
---

# Jenkins Agent、Docker 与 Kubernetes 动态执行

## 1. Agent 选择

| 类型 | 优点 | 风险 |
| --- | --- | --- |
| 静态 VM | 稳定、适合硬件工具 | 漂移、空闲成本、残留 Workspace |
| Docker | 环境可复制 | Docker Socket 高权限、宿主隔离 |
| Kubernetes Pod | 弹性、短生命周期 | 调度、镜像拉取、集群依赖 |

## 2. Agent 镜像

固定 Digest，包含最小工具链和 CA，不在启动时下载未知最新依赖。镜像升级先测试 Pipeline 兼容。

## 3. Kubernetes

- 独立 Namespace 和 ServiceAccount。
- Requests/Limits 与节点选择明确。
- 不默认挂载高权限 Token。
- Workspace 使用临时卷；缓存和制品独立。
- GPU/特权构建使用专用节点池和审批。

## 4. Docker Socket

挂载宿主 Docker Socket 通常接近宿主 root 权限。优先隔离构建服务、Rootless/专用 Builder 或组织标准方案。

## 5. 连接与回收

监控 Agent Provision 时间、离线率、Executor 使用、Pod Pending 和残留资源。Controller/Agent 网络中断时任务结果可能未知，发布动作需要幂等确认。

## 6. 动态Pod的准备路径

Kubernetes插件按Pod模板创建Agent Pod，Kubernetes负责调度、挂卷、拉镜像；Agent通信进程再连接Controller，满足Label的`node/agent`步骤才能使用它。Build容器与Agent容器的工具、用户和共享卷需要相容，Pod Running不等于通信通道已建立。[Kubernetes插件机制](https://plugins.jenkins.io/kubernetes/)。

```text
Queue申请Label → 插件选择模板 → 创建Pod
→ Kubernetes准备容器/卷 → Agent建立连接
→ 分配Executor与Workspace → 构建步骤 → 保留证据并回收
```

| 卡住位置 | 代表性证据 | 不能用什么替代 |
| --- | --- | --- |
| 没创建Pod | Label/模板、云配置、创建权限 | 只看工作节点CPU |
| Pod Pending | 调度事件、PVC、镜像拉取 | 只看Controller在线 |
| Pod Running但Agent离线 | 容器日志、Controller地址、CA、网络 | 只看Pod Phase |
| Agent在线但工具失败 | 实际容器、PATH、UID、卷权限 | 只看镜像名称 |

临时卷减轻残留状态，但Agent丢失后本地文件也可能丢失。构建结果应在阶段边界进入Artifact或受控制品库；为方便排障永久保留所有Pod，反而会积累凭据和磁盘占用。

## 7. 理解检查与答案

**问题：拉镜像很慢，增加Controller Executor有帮助吗？**

答案：它不增加Registry带宽、节点磁盘或镜像缓存能力，应定位镜像准备路径和并发拉取压力。

**问题：两个容器共享Workspace时，需要考虑什么？**

答案：文件所有权、路径和工具输出兼容；共享卷不代表不同UID都能读写，也不应让Secret混入可归档目录。
