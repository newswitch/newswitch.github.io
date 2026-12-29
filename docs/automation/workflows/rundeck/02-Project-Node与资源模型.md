---
title: "Rundeck Project、Node 与资源模型"
sidebar_label: "02. Project、Node 与资源模型"
sidebar_position: 2
description: "使用 Project 隔离配置，通过 Resource Model Source 管理 Node 属性、标签、动态发现和目标选择。"
tags: [Rundeck, Project, Node, Resource Model Source, Inventory]
---

# Rundeck Project、Node 与资源模型

## 1. Project 边界

Project 组织 Job、Node、配置、ACL 和执行历史。可按团队、环境或信任域划分，但不要仅靠 Project 隔离高风险凭据；目标网络和服务身份也要独立。

## 2. Node 模型

Node 是可执行目标的逻辑记录，包含名称、Hostname、Username、OS、Tag 和自定义属性。它不只代表物理机，也可代表 API Endpoint、网络设备或逻辑资源，具体由插件解释。

## 3. Resource Model Source

来源可以是文件、URL、CMDB、云 Provider 或插件。推荐由权威 Inventory 自动生成，避免人工列表漂移。

```text
CMDB/Cloud/Kubernetes
→ Resource Provider
→ 标准化 Node 属性
→ Project Node Cache
→ Job Node Filter
```

## 4. 属性设计

使用受控标签：`environment`、`region`、`service`、`role`、`owner`、`risk-tier`。禁止让任意仓库字段直接覆盖执行 Username、Hostname 或高权限标签。

## 5. Node Filter

高风险 Job 的 Filter 应由模板固定环境和角色，只允许用户从有限集合缩小范围，不能自由扩大。执行前显示解析后的精确 Node 数量和列表，并设置最大目标数。

## 6. 动态变化

从预览到真正执行期间节点可能扩缩。记录 Execution 实际目标快照；关键操作使用变更批次/实例 ID，而不是只依赖随时间变化的 Tag。

完整的身份、版本、参数及授权绑定见 [目标快照与资源漂移](../../platform/operations-platform/02-目标快照授权与资源漂移.md)。上层平台应保存 Task/Attempt 与 Rundeck Execution 的映射；资源模型返回同名 Node，并不能证明它仍是批准时的远端对象。

## 7. 质量与故障

监控来源刷新、节点总数突变、重复名称、缺失属性和陈旧节点。来源不可用时明确使用旧缓存还是拒绝运行；生产变更通常应拒绝使用超过阈值的陈旧 Inventory。

## 8. 过滤表达式先变成一份实际集合

假设资源源返回三台节点：A为`prod,web`，B为`prod,db`，C为`test,web`。作业只允许生产Web节点，用户再按区域缩小范围。过滤后的A才是本次候选，不应把“用户提供了prod”当作已授权；Job范围与ACL仍须约束最终集合。[Node模型与选择](https://docs.rundeck.com/docs/manual/05-nodes.html)。

```text
权威资源源 → 属性标准化 → 受控Job范围
→ 用户允许的缩小条件 → 节点授权 → 实际目标快照
```

快照至少记录节点稳定身份、连接地址、来源版本和时间。审批后A被替换成同名新机器时，名称仍匹配但对象已经改变；执行前需核对实例身份。过期缓存适合展示最后已知信息，却未必适合高风险变更，二者应有不同失效策略。

## 9. 理解检查与答案

**问题：Node Filter匹配一个节点，能证明用户有权操作它吗？**

答案：不能，选择和授权是两个步骤，最终范围还应受Job、ACL和目标端身份限制。

**问题：预览结果与执行结果不同，应该记录哪一个？**

答案：两者都保留以解释漂移，实际操作以经过校验的执行快照为准，变化超出审批范围时停止重新确认。
