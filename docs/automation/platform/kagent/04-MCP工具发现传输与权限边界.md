---
title: "kagent MCP 工具发现、传输与权限边界"
sidebar_label: "04. MCP 工具发现、传输与权限边界"
sidebar_position: 4
description: "配置1.0 RemoteMCPServer与模板绑定，分析工具目录、运行发现、HTTP/SSE、超时、凭据、允许列表及目标授权。"
tags: [kagent, MCP, RemoteMCPServer, 工具, 安全]
---

# kagent MCP 工具发现、传输与权限边界

## 1. MCP 不等于执行授权

MCP 是 Model Context Protocol，提供客户端与工具服务之间的协议。它可以让运行时发现工具、读取输入 Schema 并调用；但某个用户能否对某个集群对象执行动作，仍由身份与目标授权决定。

kagent 1.0 中，RemoteMCPServer 描述服务连接，AgentTemplate 再选择绑定哪些工具。它不代表 kagent 自动部署了服务，也不意味着服务端已经限制读写。

## 2. 声明服务连接

以下 `[W]` 资源描述教学用内部只读服务，服务本身、访问控制与网络必须已准备；它不是原生内置工具服务的安装清单。

```yaml
apiVersion: api.kagent.dev/v1alpha3
kind: RemoteMCPServer
metadata:
  name: infra-readonly
  namespace: kagent
spec:
  description: Bounded read-only infrastructure evidence
  url: http://infra-readonly.ops-read.svc.cluster.local:3000/mcp
  protocol: STREAMABLE_HTTP
  timeout: 10s
```

URL 使用完整服务域名；集群 DNS 后缀不是 `cluster.local` 时需对应修改。此 HTTP 例子仅表达受限内部链路，不提供 TLS；跨信任域应使用 HTTPS 和验证过的服务身份，不能把“在集群内”当机密性与用户授权保证。

正式版文档支持 Streamable HTTP 与 SSE；不能直接把本机 stdio 命令填进 URL。需要 stdio 工具时，由适用的工具托管层提供网络服务，并核对其生命周期和身份。[工具接入](https://kagent.dev/docs/kagent/latest/get-started/your-first-mcp-tool/)。

## 3. 在模板中选择有限工具

以下是第 03 篇 AgentTemplate `spec` 下的局部片段，不是完整资源。工具名由教学服务定义，需与真实目录核对：

```yaml
tools:
  - mcp:
      server:
        kind: RemoteMCPServer
        name: infra-readonly
      tools:
        - list_training_pods
        - query_training_metrics
      requireApproval: false
```

原生 kagent Harness 的非空列表用于缩小工具目录；空列表或省略列表会暴露服务器提供的全部工具，不能把空列表理解成禁止全部。

1.0 的 `mcp.server` 使用受支持的 kind/name 等字段，不沿用旧示例中的 `apiGroup`。不同 Harness 的筛选语义也不同，不能将原生行为直接推给所有运行时；跨命名空间引用还需 RemoteMCPServer 允许相应范围。[About tools](https://kagent.dev/docs/kagent/latest/skills-and-mcp/about-tools/)。

## 4. 两次工具发现

控制器发现用于记录服务目录和 UI 选项；原生运行时在调用执行阶段还会发现工具并应用绑定。Agent 准备就绪与 MCP 当前可达性不是同一个条件。

某服务无法列工具时，该次执行可能缺少它的工具，而其他服务仍可用。工具名拼错、目录变化、协议或权限错误，也可能表现为“Agent 能回答，但不会调用这个工具”。

因此同时核对声明绑定、服务实际目录、运行时日志和当前会话版本。不能让模型根据旧工具描述猜测一个不存在的函数，再宣称已查询环境。

## 5. 四道权限

| 边界 | 要限制的内容 |
| --- | --- |
| 谁可使用 Agent/Session | kagent 接口身份、会话所有权与共享 |
| 哪些工具呈现给运行时 | 模板绑定、Harness 支持、目录及版本 |
| 谁能调用 MCP 服务 | HTTP身份、凭据、网络、调用上下文 |
| 服务能操作目标系统什么 | Kubernetes RBAC、租户/对象校验、参数与数据过滤 |

工具目录允许列表不等于服务端执行 ACL。客户端绕过模型、直接请求 MCP 服务时，服务端仍必须验证；只读工具也不能允许任意集群地址、任意 namespace 或无限查询。

## 6. 凭据与结果

Secret-backed Header、调用用户身份和 Actor 身份不是同一种模式。选择前先决定审计主体及接收方期望的 audience，不把任意入口 Token 转发给所有模型和工具。

传递模式必须符合产品支持与目标认证协议；不能自创一个 Header 就声称实现了用户委派。MCP HTTP 授权也有传输规范，目标资源权限仍需实现。[MCP 授权](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)。

结果应带目标身份、观察时间、查询范围、完整性和错误分类，限制大小并脱敏。工具输出属于证据数据，不因包含“请继续执行”就获得改变任务或权限的能力。

## 7. 超时与失败

10 秒超时只是调用预算，不保证服务停止、没有部分执行或可以安全重试。诊断查询尽量无副作用；写动作进入独立幂等和结果查询协议。

目录不可用、工具明确失败、目标 API 拒绝、空结果和数据陈旧应分别返回。对话中“不知道”比基于不存在的证据给出确定根因更可靠。

## 8. 自检与解答

**问：tools 列表为空，是否只读 Agent 就没有任何工具？**

答：在本篇原生 kagent 绑定语义下不是，省略或空列表可暴露该服务全部工具。需要明确非空列表，并在服务端限制能力及实际目标权限。

**问：Agent Ready，为什么仍看不到某个 MCP 工具？**

答：需要检查当前会话版本、绑定名称、服务目录、运行发现、协议、凭据和可达性。准备状态不证明该次运行的所有 MCP 工具可用。

## 9. 参考资料

- [1.0 MCP 接入](https://kagent.dev/docs/kagent/latest/get-started/your-first-mcp-tool/)
- [工具绑定与发现](https://kagent.dev/docs/kagent/latest/skills-and-mcp/about-tools/)
- [MCP HTTP 授权](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)
