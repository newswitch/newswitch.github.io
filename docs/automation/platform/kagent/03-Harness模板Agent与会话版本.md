---
title: "kagent Harness、模板、Agent 与会话版本"
sidebar_label: "03. Harness、模板、Agent 与会话版本"
sidebar_position: 3
description: "通过1.0声明资源解释运行时与行为配对、引用作用域、不可变revision、准备条件和Session版本固定。"
tags: [kagent, Harness, AgentTemplate, Session, revision]
---

# kagent Harness、模板、Agent 与会话版本

## 1. 三个资源不是三种写法

Harness 选择怎样运行，AgentTemplate 描述做什么，Agent 明确引用两者。仅创建 Harness 或模板，不会自动获得一个可调用 Agent，也不会因为名字相似自动配对。

本篇使用 v1.0.2 的 `api.kagent.dev/v1alpha3`。以下均为 `[W]` 教学资源；假设命名空间、模型配置、WorkerPool 和快照位置已存在。镜像摘要是占位，不能直接部署。

## 2. Harness 定义运行条件

```yaml
apiVersion: api.kagent.dev/v1alpha3
kind: Harness
metadata:
  name: reviewed-native
  namespace: kagent
spec:
  kagent: {}
  workload:
    image: registry.example.invalid/kagent/native-runtime@sha256:0000000000000000000000000000000000000000000000000000000000000000
  substrate:
    workerPoolRef:
      name: kagent-default
    snapshotPolicy:
      location: s3://reviewed-snapshots/kagent/
```

`kagent: {}` 选择原生运行时分支；`workload` 指定受控运行镜像；`substrate` 指向执行容量和快照位置。引用一个地址不会自动创建桶、授予权限或验证恢复。

这里不是训练任务的 GPU 配置。若 Agent 通过模型 API 调用 vLLM，GPU 通常由模型服务使用，不应把 WorkerPool 和模型 GPU 资源池当成一件事。

## 3. 模板定义行为

```yaml
apiVersion: api.kagent.dev/v1alpha3
kind: AgentTemplate
metadata:
  name: infra-reader
  namespace: kagent
spec:
  description: Read bounded infrastructure evidence
  modelConfig:
    name: reviewed-model
  systemPrompt: |
    Read evidence only through the configured tools.
    State the source, target identity and observation time.
    When evidence is missing, describe the uncertainty.
```

`reviewed-model` 必须是同一引用作用域内有效的 ModelConfig，服务端模型、凭据和运行时兼容另行核对。提示要求保留证据，但不构成权限强制；此模板尚未绑定 MCP 工具，不能凭空读取集群。

工具在下一章加入，使用明确列表和执行身份。不要复制某个全能模板，再只改一句“只读”就认为完成隔离。

## 4. Agent 将它们配对

```yaml
apiVersion: api.kagent.dev/v1alpha3
kind: Agent
metadata:
  name: infra-reader
  namespace: kagent
spec:
  template:
    ref:
      name: infra-reader
  harnessRef:
    name: reviewed-native
```

1.0 也支持完整 inline 模板，但它是完整定义，不是对某个 ref 做局部覆盖；Harness 仍使用引用。资源引用按相应作用域解析，跨命名空间不能任意拼一个同名对象代替权限设计。[第一 Agent](https://kagent.dev/docs/kagent/latest/get-started/your-first-agent/)。

## 5. 编译版本与会话

Controller 解析资源并准备不可变 revision，现有 Session 固定它开始时选择的版本。编辑模板或工具绑定后，旧会话不一定改变；测试新配置应确认新 revision 并使用新 Session，或使用该版本明确支持的会话操作。

不能把 1.1 预发布中的会话升级功能写成 v1.0.2 默认行为。也不要为了“刷新配置”删除数据库会话和对象存储目录。

```bash
# [R] 读1.0 Agent条件及版本线索
kubectl get agents.api.kagent.dev infra-reader -n kagent -o yaml

# [W] 创建持久Session；不是kubectl创建CRD
kagent agent session create --agent infra-reader -n kagent

# [W] 仅在已配置下一章只读工具后调用；可能访问环境并产生模型费用
kagent agent invoke --session "$KAGENT_SESSION_ID" \
  --task "说明training命名空间Pod的状态和证据时间，不执行变更。"
```

`KAGENT_SESSION_ID` 来自本次受控创建结果，不能复用不明来源的其他用户 Session。只读工具仍可能访问敏感信息，需继续验证授权。

## 6. Ready 条件能证明什么

Agent 条件用于区分接受、引用解析、兼容和运行准备。Ready 不代表每个 MCP 服务此刻都可达，也不证明模型输出事实正确。

Harness 和 AgentTemplate 是共享配置，不能照搬 Agent 的 Ready 状态去判断它们。排障应在真正拥有状态的对象和接口读取信息，而不是把“没有 status”当控制器故障。

## 7. 自检与解答

**问：修改 AgentTemplate 后，同一个 Session 仍看到旧工具，是不是缓存坏了？**

答：不一定。Session 固定准备版本，先核对 revision 和配置更新，再用新会话测试新绑定，不应直接清空运行数据。

**问：模板写了“只读”，但没有绑定工具，能否读取 Pod？**

答：不能凭提示获得真实数据或权限。需要明确工具绑定、可达服务和实际执行身份；没有证据时只能说明信息不足。

## 8. 参考资料

- [1.0 核心概念](https://kagent.dev/docs/kagent/latest/about/core-concepts/)
- [1.0 第一 Agent](https://kagent.dev/docs/kagent/latest/get-started/your-first-agent/)
- [1.0 API 参考](https://kagent.dev/docs/kagent/latest/reference/api-ref/)
