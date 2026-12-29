---
title: "GitLab Runner、Executor、Docker 与 Kubernetes"
sidebar_label: "04. Runner 与 Executor"
sidebar_position: 4
description: "部署和隔离 Runner，选择 Shell、Docker、Kubernetes Executor，并治理 Tag、并发、镜像和缓存。"
tags: [GitLab Runner, Executor, Docker, Kubernetes]
---

# GitLab Runner、Executor、Docker 与 Kubernetes

## 1. Executor

| Executor | 优点 | 风险 |
| --- | --- | --- |
| Shell | 简单、硬件访问直接 | 宿主污染、隔离弱 |
| Docker | 环境一致 | Socket/Privileged 风险 |
| Kubernetes | 弹性和短生命周期 | 调度、镜像、集群依赖 |

## 2. Runner 分池

按信任、资源和网络划分：外部 PR、普通构建、特权镜像构建、生产发布、GPU/硬件测试。Tag 只是调度条件，必须与实际权限控制一致。

## 3. 注册与认证

当前流程先在 GitLab 创建 Runner，再用该 Runner 的认证 Token 将执行器注册到实例。
认证 Token 通常带 `glrt-` 前缀，与旧式项目/组 Registration Token、Job Token、访问 API 的个人 Token 不是一类凭据。
[Runner 注册流程](https://docs.gitlab.com/runner/register/)。

Runner 的 Tag、保护级别和 Scope 应在创建/管理端明确配置，不能沿用一份旧注册脚本就假定隔离条件全部生效。
认证 Token 只交给对应 Runner，不能写进镜像、Git 或 Job 日志；泄露后按 Runner 身份轮换。
升级时同时固定 GitLab、Runner 与 Runner Helper 镜像，保留 `config.toml` 的受控备份，并验证任务获取与 Executor 准备。

## 4. Kubernetes

使用独立 Namespace/ServiceAccount、资源 Requests/Limits、NetworkPolicy、临时 Workspace 和按 Digest 镜像。生产凭据只进入受保护发布 Job。

## 5. Privileged

Privileged 或宿主 Socket 接近节点高权限。使用专用节点、隔离构建服务和明确审批，不与不可信任务混跑。

## 6. 运维

监控 Runner 在线、并发、Job 获取、Pod Pending、OOM、磁盘、缓存和版本兼容。升级先 Drain，再小批量替换。

## 7. Runner进程与临时Pod如何配合

Kubernetes Executor中，长期Runner进程通过Kubernetes API创建Job Pod。Pod里的Build容器运行用户脚本，Helper承担源码、缓存和制品等辅助步骤，Service容器提供本次Job依赖。容器共享哪些卷、网络和身份由Pod配置决定，不是彼此独立的虚拟机。

```text
Runner取得Job → 认证Kubernetes API → 创建Pod
→ 调度/挂卷/拉取镜像 → Helper准备 → Build脚本
→ 上传Artifact/Cache → 清理Pod与临时资源
```

因此Runner在线只证明领取服务仍在；Pod Pending可能卡在调度或存储，脚本无输出可能仍在镜像准备。先保存Job ID、Pod UID、事件和最后成功阶段，再判断重试是否会重复外部操作。[Kubernetes Executor](https://docs.gitlab.com/runner/executors/kubernetes/)。

| 隔离边界 | 需要验证的事实 |
| --- | --- |
| Runner ServiceAccount | 能否创建/查看所需Pod，是否超出专用Namespace |
| Job Pod身份 | 是否错误继承了可读生产Secret的账号 |
| 工作卷与缓存 | 其他Job是否能读取旧源码、令牌或可执行缓存 |
| 节点与网络 | 不可信代码能否访问宿主设备、元数据服务和生产网段 |

Shell直接复用宿主环境，Docker隔离进程和文件系统，Kubernetes还增加调度与Pod生命周期；它们交换了启动开销、可控性与依赖数量。没有一种Executor名称本身能保证安全，尤其是特权容器或挂载宿主Socket时。[Executor比较](https://docs.gitlab.com/runner/executors/)。

## 8. 理解检查与答案

**问题：每Job一个Pod，是否就不能影响其他Job？**

答案：不是。过宽的身份、共享宿主卷、特权、网络权限和共享节点资源仍能跨越预期边界，必须检查实际Pod规范。

**问题：Pod已删除，是否证明Job的远端部署被取消？**

答案：不证明。删除本地执行环境不会撤销已经提交给外部系统的操作，应查询目标状态并按业务幂等键处理。
