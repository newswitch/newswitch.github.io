---
title: "Salt 学习路线"
sidebar_label: "00. Salt 学习路线"
sidebar_position: 0
description: "从 Master/Minion、身份和远程执行到 State、Pillar、事件编排与安全运维，学习 Salt。"
tags: [Salt, 配置管理, 自动化]
---

# Salt 学习路线

Salt 同时提供远程执行、配置状态和事件驱动能力。与 Ansible 相比，常见 Master/Minion 模式有常驻连接与身份管理，但也存在 Salt SSH、无 Master 等形态；不能用一种模式概括所有 Salt。

本组采用 3008 正式系列文档，具体 LTS/STS、补丁和 OS 支持按官方生命周期核对，不使用开发分支作为生产基线。[生命周期](https://docs.saltproject.io/salt/install-guide/en/latest/topics/salt-version-support-lifecycle.html)、[3008 文档](https://docs.saltproject.io/en/3008/)。

## 1. 阅读顺序

[执行、身份与数据](./01-Master-Minion密钥Grains-Pillar与执行.md) → [State 与渲染](./02-State-SLS-Jinja依赖幂等与测试.md) → [事件、编排与维护](./03-事件Reactor编排权限升级与排障.md)。

已有 Ansible 用于比较配置收敛，不代替 Salt 的密钥、Pillar 和事件机制。本文不安装、接纳 Minion 密钥、远程执行或应用 State。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：Salt 是否只能通过常驻 Minion 工作？**

答：不是，还存在其他受支持模式，但身份、依赖和能力边界需分别核对。

**问：远程命令执行成功，是否就证明配置幂等？**

答：不能，命令返回一次成功与反复执行收敛为目标状态是不同保证。
