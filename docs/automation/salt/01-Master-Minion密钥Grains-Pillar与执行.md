---
title: "Salt Master、Minion、密钥、Grains、Pillar 与执行"
sidebar_label: "01. Salt Master、Minion、密钥、Grains、Pillar 与执行"
sidebar_position: 1
description: "解释任务发布、目标选择、返回数据与信任关系，区分主机事实、秘密配置和授权依据。"
tags: [Salt, 配置管理, 自动化]
---

# Salt Master、Minion、密钥、Grains、Pillar 与执行

## 1. 远程执行路径

Master 按目标和授权发布任务，Minion 验证信任并调用相应模块，结果带 JID 等坐标返回。JID 是任务关联，不自动说明全部目标都完成；离线节点、超时与部分成功要分别记录。

```text
操作者 → Master 身份/授权 → 目标匹配 → Minion 执行
→ Return → JID/目标/退出与结构化结果
```

[Salt 架构](https://docs.saltproject.io/en/3008/topics/index.html)、[远程执行](https://docs.saltproject.io/en/3008/topics/execution/)。

## 2. 密钥接纳不是日常无风险操作

Minion ID、主机资产身份和公钥指纹必须核对。自动接纳所有请求可让错误或恶意节点进入管理域；同名 ID 冲突也不能靠随意删除密钥解决。

```bash
salt-key -L
```

此形态列出密钥状态，不接纳/删除。结果含节点标识，真实环境按权限保护；Master 密钥与缓存需要安全备份和恢复设计。

## 3. Grains 与 Pillar

Grains 表达 Minion 事实，适合辅助目标选择，但不能把客户端可影响的事实当唯一授权依据。Pillar 向目标提供相应配置/秘密，渲染、缓存和返回日志都可能泄露数据。

```bash
salt 'learning-node-01' test.version
```

这是受支持环境下对单个明确目标执行版本模块，不在本地运行。不要用通配所有主机先试一次；读取 Pillar 全量也不能当成普通巡检。

## 4. 命令、超时与结果

目标表达式、模块参数、任务预算和返回器构成接口。客户端超时不证明 Minion 已停止动作；对安装、重启或数据库变更需先查 JID/目标状态，不能无条件重发。

缺结果与明确失败分开，结构化结果保存目标和错误分类，秘密不回显。

### 4.1 思考与答案 {/* #思考与答案 */}

**问：Grains 显示 production，是否足以授予生产管理权限？**

答：不应，主机报告的事实不是独立可信授权源，还需资产、身份和服务端策略。

**问：任务超时后立即重复重启动作，有什么风险？**

答：原任务可能仍执行，会重复副作用或扩大中断，先查询任务和目标状态。
