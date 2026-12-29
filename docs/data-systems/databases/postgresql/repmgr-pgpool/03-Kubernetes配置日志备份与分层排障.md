---
title: "PostgreSQL-HA：Kubernetes 配置、日志、备份与分层排障"
sidebar_label: "03. Kubernetes 封装与分层排障"
sidebar_position: 3
description: "识别 Helm Chart、StatefulSet、PVC、repmgr 和 Pgpool 的真实关系，用只读证据定位连接与复制故障。"
tags: [PostgreSQL, Kubernetes, repmgr, Pgpool-II, 备份恢复]
---

# PostgreSQL-HA：Kubernetes 配置、日志、备份与分层排障

Helm 把组件打包，不会消除数据库的复制和故障语义。StatefulSet ordinal 是稳定身份的一部分，不表示 `pg-0` 永远是主库；Pod Ready 也只是探针判断，不自动证明复制、代理和业务都正确。

## 1. 先识别封装，别猜 values 名称

以 Bitnami `postgresql-ha` 为例，Chart 组合了 PostgreSQL/repmgr 与 Pgpool-II，但这与名称相似的单数据库 Chart 或其他 Operator 不是同一实现。必须按实际版本阅读模板、启动脚本、镜像和配置。[Chart 说明](https://github.com/bitnami/charts/blob/main/bitnami/postgresql-ha/README.md)。

| 对象或配置 | 要核对的真实问题 |
| --- | --- |
| Chart 版本与包 | values 字段和模板属于哪一版 |
| 镜像标签、摘要、入口脚本 | 实际 PostgreSQL、repmgr、Pgpool 版本与启动行为 |
| StatefulSet / Pod | 稳定身份、启动顺序、资源、探针和终止行为 |
| Service / EndpointSlice | 客户端入口与内部发现分别指向谁 |
| PVC / PV / StorageClass | 数据在哪里、故障域、重挂载与回收策略 |
| ConfigMap / Secret 引用 | 文件如何生成、凭据如何更新、何时重载 |
| PDB / 反亲和 / 拓扑约束 | 计划维护与故障独立性是否真的满足 |

镜像可获取性、凭据要求及维护策略会变化，公开 Chart 还在不意味着任意历史镜像都有安全更新。不要用浮动标签抹平这些差异。

## 2. 部署前应该按什么顺序审阅

先固定组件矩阵及存储、域名和故障域，再渲染指定版本模板，检查最终的镜像、权限、凭据引用、探针、Service 和数据卷；之后才安排部署与验收。本文解释步骤，不在未知集群执行安装或故障注入。

审查时重点追踪：谁执行 promote，谁刷新 Pgpool 后端，启动脚本是否根据现有数据初始化，凭据轮换是否同时覆盖数据库与代理。Secret 改变不保证已建立的数据库账户密码自动变化，ConfigMap 更新也不保证进程已重载。

PDB 限制某些自愿驱逐，不阻止机器宕机，也不是复制安全检查。`ReadWriteOnce` 是卷访问模式约束，不能代替数据库级 fencing。

## 3. 第一层：Kubernetes 对象和进程

示例 namespace 为 `database`，Pod 和容器名必须替换为真实对象；下面只读取对象与有限日志：

```bash
kubectl -n database get sts,deploy,pod,svc,pvc -o wide
kubectl -n database get endpointslices
kubectl -n database describe pod pg-1
kubectl -n database logs pg-1 -c postgresql --since=15m --tail=200 --timestamps
kubectl -n database logs pg-1 -c postgresql --previous --tail=100 --timestamps
```

`--previous` 只在该容器有可用上一次实例日志时有效。日志可能混合入口脚本、数据库和管理进程信息，要按来源分组，不要把容器退出时间误当成数据库第一次异常时间。

Pending 查调度和卷绑定；ContainerCreating 查挂载、镜像和运行时；Running 但 NotReady 查探针与应用。不能因 PVC 已 Bound 就跳过挂载、文件系统和数据库恢复阶段。

## 4. 第二层：管理角色与真实数据库角色

在已有授权管理终端内执行 repmgr 查询，或通过团队已有的受控访问方式进入相应容器；执行命令属于额外访问权限，不应混称 Kubernetes 只读 RBAC。

```bash
repmgr -f /etc/repmgr.conf cluster show
repmgr -f /etc/repmgr.conf service status
```

真实配置路径、运行用户由镜像决定，不一定是 `/etc/repmgr.conf`。再直连数据库查询角色、复制连接和等待：

```sql
SELECT pg_is_in_recovery();
SELECT pid, usename, application_name, state,
       wait_event_type, wait_event
FROM pg_stat_activity
WHERE backend_type = 'client backend';
```

执行权限依监控账户而异。不要输出完整 SQL 文本或连接串中的密码。`wait_event` 为空不代表没有性能问题，还要结合执行状态和采样时机。

## 5. 第三层：代理与客户端路径

通过 Pgpool 查询 `SHOW pool_nodes;`，对照数据库直连角色与相应日志。如果客户端超时但直连主库正常，继续查代理连接池、Service 后端、DNS、NetworkPolicy 和既有长连接。

| 现象 | 证据组合 | 下一步 |
| --- | --- | --- |
| Pgpool 显示后端 down，直连正常 | 两个不同观察点可达性不同 | 查代理来源权限、网络和健康检查配置 |
| 主库正常，客户端连接等待 | PostgreSQL 活跃连接不一定满 | 查 Pgpool 前端/后端池及应用池预算 |
| 读到旧数据 | 查询实际落点与 replay 进度 | 查读写路由和一致性需求 |
| 切主后部分客户端仍失败 | 新建连接好、旧连接失败 | 查连接重建、事务重试及幂等，不只看 DNS |

健康检查成功可能只说明检查用户能建立连接；不能用它替代业务用户权限、事务和一致性验证。

## 6. 备份不属于“副本够多就自动有了”

误删除、逻辑损坏和错误 DDL 可以迅速复制到所有 Standby。多副本与 PVC 快照都不能自动替代可验证的 Base Backup、连续 WAL 和 PITR。

恢复所需的不止数据库文件，还包括所需 WAL 与 Timeline、扩展、配置、身份与加密密钥。复制账号、代理凭据、repmgr 元数据和旧集群访问必须有明确处理方式。恢复出的旧拓扑不能在未经隔离时自动发现并连接生产节点。

在独立隔离环境恢复后，先确认数据与业务时间点，再选择是否重建高可用拓扑。不要先恢复整套自动切主并开放业务，然后才检查它连到了哪里。具体备份链见 [pgBackRest、WAL-G 与跨集群 PITR](../04-ha-dr/19-pgBackRest-WAL-G-Patroni与跨集群PITR.md)；备份工具机制可复用，但控制面集成需要重新核对。

## 7. 教学案例：全部 Pod Running，应用仍报只读错误

假设故障后 `pg-1` 已晋升，但 Pgpool 仍把写路由到处于恢复状态的 `pg-0`。应用出现只读事务错误，数据库进程和网络端口都活着。

验证需要三组同窗口证据：两实例直连 `pg_is_in_recovery()`、Pgpool 后端角色与状态、切换钩子及代理刷新日志。如果证据成立，范围是控制面与访问层不同步；不是“Pod Running 所以数据库没问题”，也不应通过再次 promote `pg-0` 试图修复路由。先保护唯一写主，再修正集成和连接。

## 8. 自检与答案

1. **删除主库 Pod 是否等于安全切主？** 不等于，进程终止、存储、候选资格、旧主隔离和代理更新都需要协调。
2. **PVC 是 RWO，能否防止所有双主？** 不能，不同实例通常有不同卷，卷约束不禁止两个数据库各自在自己的卷上写入。
3. **为什么恢复时还要管 repmgr 和代理配置？** 它们决定恢复实例会连接谁、谁会晋升和谁能接流，错误拓扑可能破坏隔离与数据正确性。
