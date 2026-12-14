---
title: "Higress Wasm 回调、流式 Body 与异步调用"
sidebar_label: "13. Wasm 回调、流式 Body 与异步调用"
sidebar_position: 13
description: "深入 VM、配置与Stream Context，分析分块处理、UTF-8/SSE边界、异步外调、暂停恢复、取消清理和内存成本。"
tags: [Higress, Wasm, Go, Stream, 生命周期]
---

# Higress Wasm 回调、流式 Body 与异步调用

## 1. Go 插件为什么不能按普通 HTTP 服务理解

Higress 中的 Go Wasm 插件最终是宿主加载的 Wasm 模块，网络、请求数据与流控制通过 SDK/Host Function 交互。不能默认普通 Go Server 的文件系统、任意 Socket、线程和全部标准库行为都可用。

本篇以 Higress **2.2.8** 的产品线和官方 Go 插件文档理解生命周期。构建仍要固定实际 SDK、编译器、目标和 ABI；不能因为都叫 Go，就与 APISIX Go Runner 的二进制或回调互换。

## 2. 三类状态分别活多久

| 状态 | 保存内容 | 不应保存什么 |
| --- | --- | --- |
| VM/模块状态 | 注册、有限共享数据、统计 | 无界用户数据和永久请求引用 |
| Root/插件配置状态 | 解析后的规则、只读配置版本 | 某个请求的 Token/Body |
| HTTP Stream Context | 当前流身份、解析状态、外调与缓冲 | 已结束流的长期引用 |

一个实例可能处理许多流，具体实例组织由宿主和版本决定；不要把包级变量当请求局部变量。配置更新也不意味着所有旧流瞬间换成新配置，应让每个流能够解释自己使用的规则版本。

## 3. Header、Body 和结束事件

SDK 提供请求头、请求 Body、响应头和响应 Body 等处理入口。不同入口拿到的信息不同，读取/修改函数也有适用阶段。[Go 插件开发](https://higress.cn/docs/latest/user/wasm-go/)。

```text
Headers → 决定是否读 Body、采用流式还是受限缓冲
Body chunk → 更新解析状态，不假设已收到完整消息
end-of-stream / trailers → 完成必要判断
response callbacks → 处理返回数据
stream end/reset → 取消等待、释放状态
```

无需 Body 的身份检查应尽早完成；不要默认拦住全部正文再开始授权。完整缓冲用于确实需要完整文档的规则，并设置边界；流式处理则需要明确解析和错误策略。

## 4. 一句话可以跨多个数据块

“你好”按 UTF-8 是 6 字节。如果第一个数据块只包含“你”的前两个字节，逐块独立转字符串可能产生替换字符，第二块也无法恢复原文。

正确模型是保留解码器状态，增量解码；对于 JSON/SSE，还要在字符解码之上保存解析状态。UTF-8 边界、JSON Token 边界、SSE 事件分隔和 HTTP 数据块是不同层次。

例如一个 SSE `data:` 事件可能被拆成多个 Body 回调，一次回调也可能包含多个事件。按每块加一次前缀、单独 JSON 解析或随意拼接换行，都可能改变协议。

同样不能无限累计直到流结束：SSE 可能持续很久。流式转换需要有界残留、单事件上限、错误处理，以及对已发出内容不可撤回的认识。

## 5. 暂停和恢复是状态机

需要外部判断时，提交宿主异步调用并按 SDK 规则暂停当前流。回调检查上下文和状态，只有仍等待且结果有效的流才能继续；拒绝则发送受控本地响应。

教学状态机不是可直接复制的 SDK API：

```text
onHeaders:
  validate trusted input
  state = waiting
  dispatch bounded call through host
  pause according to SDK contract

onCallResult:
  if stream ended or state != waiting: cleanup only
  else choose exactly one: continue / local reject / controlled error
```

还要处理异步调用提交本身失败，而不只是回调失败。若暂停后没有任何恢复或结束路径，请求会挂起直到其他超时；如果两个回调都恢复，则可能产生重复终态操作。

## 6. 外调为什么依赖 Envoy Cluster

Higress Go 包装层通过宿主调用与 Envoy Cluster 连接，Cluster 名称、服务发现、Endpoint、Host 和 TLS 都影响结果。仅在代码里写一个 URL，不代表目标已加入可用 Cluster。[HTTP 调用机制](https://higress.cn/docs/latest/user/plugins/wasm-dev/wasm17/)。

应固定允许访问的服务，限制目标和重定向，不让普通请求参数决定任意外调地址。外调超时覆盖等待预算，返回数据还需要大小、格式和身份校验。

不要在回调中阻塞等待普通网络请求，也不要把未知 SDK 能力包装成“后台开一个 Goroutine 就好”。线程与调度模型必须符合目标编译链和宿主。

## 7. 清理与成本

流取消、Reset、超时和正常结束都需要释放正文残留、外调状态、计时器及共享表引用。外部操作可能已经发生，清理本地上下文不等于远端撤销。

内存至少包含宿主 Buffer、Wasm 内存、解析结构和跨 ABI 拷贝。1000 个暂停流、每流额外保留 64 KiB，仅一份残留就为 62.5 MiB；大响应完整缓冲可能远大于这个量。

给出低基数指标：活跃/暂停流、外调结果与耗时、残留字节、超限、晚回调丢弃和终态分类。不要给每个 Prompt 或用户创建独立指标标签。

## 8. 自检与解答

**问：每个 Body 回调都可以独立做 JSON 反序列化吗？**

答：通常不可以。块不等于完整 JSON，字符与 Token 都可能跨块。应选择有上限的完整缓冲，或正确的增量解析，并处理流结束与错误。

**问：暂停流后外调提交失败，可以什么都不做等下一次回调吗？**

答：不可以。提交失败可能根本不会产生预期回调，必须按策略进入受控错误或拒绝路径，并确保只产生一次终态和完整清理。

## 9. 参考资料

- [Higress Go Wasm 开发](https://higress.cn/docs/latest/user/wasm-go/)
- [Higress HTTP 调用](https://higress.cn/docs/latest/user/plugins/wasm-dev/wasm17/)
- [Higress Wasm 原理](https://higress.cn/docs/latest/user/plugins/wasm-dev/wasm15/)
