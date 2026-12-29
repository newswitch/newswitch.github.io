---
title: "Salt State、SLS、Jinja、依赖、幂等与测试"
sidebar_label: "02. Salt State、SLS、Jinja、依赖、幂等与测试"
sidebar_position: 2
description: "从声明配置到渲染和依赖执行，解释 requisites、watch、test 模式及渲染自身的权限边界。"
tags: [Salt, 配置管理, 自动化]
---

# Salt State、SLS、Jinja、依赖、幂等与测试

## 1. State 不是任意命令集合

State 描述期望状态，执行模块提供动作。包、文件、服务可按实际差异收敛；cmd.run 直接执行命令不自动幂等，需要受支持条件和业务验证。

SLS 经 Renderer/Jinja/YAML 等阶段变成状态图，再按 require/watch 等依赖执行；ID、函数和参数都属于契约。[State 教程](https://docs.saltproject.io/en/3008/topics/tutorials/starting_states.html)。

## 2. 一个有限示例

```yaml
learning_banner:
  file.managed:
    - name: /etc/learning-banner
    - contents: "managed learning example"
    - user: root
    - group: root
    - mode: '0644'
```

它会创建/管理指定文件，属于变更，不执行；路径必须只在独立学习目标使用，不覆盖既有业务文件。YAML 可解析不证明 Minion 权限、路径与内容正确。

## 3. 依赖和事件式更新

require 表达前置要求，watch 等机制依据状态变化触发受支持后续行为；不是任意模块都能自动 Reload。服务重载与重启要按应用契约，不能为一个无关文件变化把全部服务重启。

Jinja 模板应主要处理有限数据与渲染，不隐藏远程命令和动态副作用；变量来源、默认与 Secret 范围需可审查。

## 4. test 模式的边界

```bash
salt 'learning-node-01' state.apply learning test=True
```

该形态仍连接目标、渲染并调用相应检查逻辑，不是完全离线或绝对无副作用保证；自定义 Renderer/模块可能执行代码。只有在授权隔离目标和明确模块行为下使用。

正式 apply 还需批次、失败阈值、可恢复配置和业务验证，不能从测试显示 would change 推导线上必然安全。

## 5. 测试层次

先做模板/配置静态检查，再用合成数据验证渲染与差异，最后在隔离真实 Minion 验证状态、幂等和失败恢复。Mock 结果不能证明包源、TLS、权限和服务 Reload 正确。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：SLS 是 YAML，是否就不会执行代码？**

答：不是，渲染器和模板可能执行逻辑，后续 State 更会调用动作，必须按代码供应链审查。

**问：test=True 是否可以随便对所有生产节点运行？**

答：不应，仍有连接、渲染和检查开销/风险，需明确目标、模块行为和授权。
