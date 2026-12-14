---
title: "APISIX Go Plugin Runner 进程模型与请求链"
sidebar_label: "05. Go Runner 进程模型与请求链"
sidebar_position: 5
description: "追踪 APISIX Route、Lua 外部插件、Unix Socket、Go Runner 和 RequestFilter，解释阶段、配置、短路及源码能力边界。"
tags: [APISIX, Go, Plugin Runner, Unix Socket, 源码]
---

# APISIX Go Plugin Runner 进程模型与请求链

## 1. Go 代码不是在 Nginx Worker 里执行

APISIX 的 Lua 插件运行在 Worker 中；Go Runner 则是独立进程，通过本机 Unix Socket RPC 接收过滤请求。Go 插件通常与 Runner 库一起编译成可执行文件，不是把任意 `.go` 或 `.so` 上传给 APISIX 即可执行。

本篇以 APISIX 3.21.0 的外部插件配置说明和 Go Runner v0.5.0 的固定 tag 阅读机制。Runner 与 APISIX 分别发布，部署前还需核验实际组合的协议与能力，不按两个“最新版本”自动推导兼容。

## 2. 请求如何进入 Go

```text
客户端 → APISIX Worker → Route 匹配
  → ext-plugin-pre-req / ext-plugin-post-req
  → Unix Socket RPC → Go Runner
       → 配置解析结果 → 按顺序调用 Go RequestFilter
       → 返回改写指令或本地响应
  → APISIX 应用结果 → 后续插件/上游
```

`ext-plugin-pre-req` 与 `ext-plugin-post-req` 分别表达请求侧外部过滤与内置插件的前后位置；**post-req 不等于“上游响应完成后”**。不能把它用于推导任意响应体过滤能力。[前置插件](https://apisix.apache.org/docs/apisix/plugins/ext-plugin-pre-req/)、[后置插件](https://apisix.apache.org/docs/apisix/plugins/ext-plugin-post-req/)。

如果规则依赖内置认证插件产生的身份，放在身份尚未建立的阶段就得不到同样上下文。应先画出实际阶段和插件顺序，再决定挂载位置。

## 3. 本地配置与 Route 配置不同

本地 `config.yaml` 指定受控可执行文件及启动参数，下面是 `[W]` 配置片段：

```yaml
ext-plugin:
  cmd: ["/opt/gateway/go-runner", "run"]
```

它不是 Go 业务配置，也不证明 Runner 中存在某个插件。路径由运维受控发布，不能允许普通 Route 编辑者指定任意程序。官方管理方式将 Runner 作为子进程运行，进程用户和 Socket 权限都属于安全边界。[Runner v0.5.0 说明](https://github.com/apache/apisix-go-plugin-runner/blob/v0.5.0/README.md)。

Route 再声明调用哪些已注册插件及其参数。下面为教学 Route 文档，`tenant-check` 是自定义名称，不是 APISIX 内置能力：

```json
{
  "uri": "/orders/*",
  "plugins": {
    "ext-plugin-pre-req": {
      "conf": [{"name": "tenant-check", "value": "{\"policyVersion\":\"p7\"}"}],
      "allow_degradation": false
    }
  },
  "upstream": {"type": "roundrobin", "nodes": {"orders.internal:8080": 1}}
}
```

`conf[].value` 是传给自定义解析器的字符串，外层 JSON 合法不代表内层参数语义正确。`policyVersion` 的含义由插件定义，不是平台自动提供的版本隔离。

此例选择前置阶段，假设自定义插件自己验证凭据并建立可信身份；它不能读取尚未运行的内置认证结果。若规则依赖后续内置身份，应重新设计阶段与配置，而不是直接沿用此例。

## 4. Go SDK 的入口分别做什么

固定 tag 的 `pkg/plugin/plugin.go` 中，`Name` 标识插件；`ParseConf` 把配置解析为可复用对象；`RequestFilter` 处理这一阶段的请求；注册发生在 Runner 启动服务之前。

读取源码时尤其注意：v0.5.0 公共接口的旧注释仍将 `ResponseFilter` 写成预定义但未实现，但同一 tag 的 `internal/plugin/plugin.go` 已有 `HTTPRespCall → ResponsePhase.filter → plugin.ResponseFilter` 实际实现。**注释已经不能作为“未支持响应处理”的依据**，需要沿注册、RPC 分发和具体阶段继续核对，而不是只看接口或注释。[公共接口](https://github.com/apache/apisix-go-plugin-runner/blob/v0.5.0/pkg/plugin/plugin.go)、[内部调用实现](https://github.com/apache/apisix-go-plugin-runner/blob/v0.5.0/internal/plugin/plugin.go)。

这也不代表响应处理是任意协议的透明流式过滤。APISIX 的 `ext-plugin-post-resp` 有自己访问上游和兼容插件的限制，不能与请求侧 `post-req` 混为一谈。[响应阶段限制](https://apisix.apache.org/docs/apisix/plugins/ext-plugin-post-resp/)。

源码阅读路径可以从 `cmd/go-runner` 看启动和注册，从 `pkg/plugin` 看公共接口，再进入 `internal` 查 RPC、配置缓存和具体 dispatch；不要只看一个示例方法就判断全部支持范围。

## 5. 短路响应与请求改写

在请求过滤器中写本地响应，意味着当前插件链可能结束，不再访问原上游；只修改允许的请求信息，则由 APISIX 恢复代理路径。Runner 并不拥有整个 HTTP 生命周期。

因此普通 `http.ResponseWriter` 的相似形状，不代表这里就是完整 Go HTTP Server。修改响应头、写响应、读取 Body、修改路径分别要按该 SDK 和阶段的能力理解。

授权插件应将允许、拒绝和执行错误分开；写了一个 200 调试响应，会直接改变业务结果，而不是“额外打印一条消息”。

## 6. 进程隔离的实际代价

额外的序列化、Socket 往返、Go 堆和调度都消耗资源。进程独立降低了某些同进程故障耦合，但 Runner 不可用仍会影响配置了它的请求。

共享配置应只读或安全同步，每请求状态单独保存；不要把用户身份写入可复用配置对象。OS 用户、文件访问和网络权限也不会因为“进程外插件”自动变成沙箱。

## 7. 自检与解答

**问：ext-plugin-post-req 是否就是处理上游响应？**

答：不是。它仍是请求侧外部插件位置，不能从名称推导响应阶段支持。响应相关插件和 Runner 能力需要另外核对具体版本。

**问：Go 接口里存在 ResponseFilter，能证明该版本可用吗？**

答：不能只凭接口判断，也不能只凭旧注释否定。v0.5.0 的公共注释与内部响应调用实现存在差异，应沿实际注册、RPC 分发和 APISIX 对应阶段验证能力及限制。

## 8. 参考资料

- [Go Runner v0.5.0](https://github.com/apache/apisix-go-plugin-runner/tree/v0.5.0)
- [APISIX 外部插件](https://apisix.apache.org/docs/apisix/external-plugin/)
- [滚动 Getting Started](https://apisix.apache.org/docs/go-plugin-runner/getting-started/)
