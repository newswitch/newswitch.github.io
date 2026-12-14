---
title: "Salt 事件、Reactor、编排、权限、升级与排障"
sidebar_label: "03. Salt 事件、Reactor、编排、权限、升级与排障"
sidebar_position: 3
description: "解释事件到动作的触发、重复与风暴，区分 Orchestration、Minion State、身份安全和恢复。"
tags: [Salt, 配置管理, 自动化]
---

# Salt 事件、Reactor、编排、权限、升级与排障

## 1. 事件不是操作授权

事件总线和 Beacon/Reactor 可将观察转成触发，但事件可重复、乱序或不完整。不能看到“服务异常”就无限重启，也不能让任意事件字段成为未校验命令参数。

将事件、策略判断、任务状态和实际动作分开，定义去重窗口、并发、冷却、失败熔断和恢复边界。[Reactor](https://docs.saltproject.io/en/3008/topics/reactor/)。

## 2. Orchestration 与单机 State

单机 State 收敛主机配置，Orchestration 协调跨目标步骤与依赖。跨机器动作仍不是一个可整体回滚的数据库事务；局部成功后需要状态查询、补偿和人工接管点。

JID 和结果保存目标、配置版本、动作与时间，不能只保留一个“成功率 100%”总数。

## 3. 权限和秘密

外部认证、Publisher ACL、目标限制和模块权限共同缩小操作面。Master 具高影响力，应保护端口、密钥、代码与更新；Pillar/返回器/任务缓存也可能包含敏感内容。

```bash
salt-master --version
salt-minion --version
```

这里只读本地二进制版本，不启动服务。模块和 Master/Minion 兼容应查正式矩阵，不能只按数字接近推断。

## 4. 升级与恢复

先备份配置、信任材料、State/Pillar 和受保护任务证据，再按支持版本/OS 路径升级。新 Master 不应盲目接纳所有 Minion；恢复后需确认资产指纹和最小动作。

控制平台恢复不自动证明所有节点配置正确，离线节点可能错过变更；需要重新读取实际状态并有界收敛，不无限广播命令。[安装和生命周期](https://docs.saltproject.io/salt/install-guide/en/latest/topics/salt-version-support-lifecycle.html)。

## 5. 故障分层

网络 → 信任/身份 → 目标匹配 → 渲染 → State 依赖 → 执行模块 → 业务验证 → 结果返回。无结果、失败与结果未知分别处理；不要先删除密钥、清缓存或重复执行高影响动作。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：同一告警重复 20 次，Reactor 是否应重启 20 次？**

答：不应，事件重复要经过策略、去重、并发和冷却，动作还需幂等与状态查询。

**问：Master 恢复成功是否说明所有节点已恢复期望配置？**

答：不是，Minion 可离线、状态可漂移，需读取真实结果并受控收敛。
