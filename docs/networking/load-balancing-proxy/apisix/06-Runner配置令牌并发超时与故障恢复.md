---
title: "APISIX Runner 配置令牌、并发、超时与故障恢复"
sidebar_label: "06. Runner 配置、并发、超时与恢复"
sidebar_position: 6
description: "解析 PrepareConf、HTTPReqCall、ExtraInfo 和配置缓存，分析 Runner 重启、解析失败、Body读取、外调超时与降级边界。"
tags: [APISIX, Go Runner, RPC, 配置, 排障]
---

# APISIX Runner 配置令牌、并发、超时与故障恢复

## 1. 为什么请求里不直接附完整配置

同一 Route 会处理大量请求，反复解析同一配置会增加传输和 CPU 成本。APISIX 的 Runner 协议将准备配置和执行请求分开：`PrepareConf` 准备并缓存配置，返回代表它的令牌；`HTTPReqCall` 带令牌使用对应配置。[官方协议说明](https://apisix.apache.org/docs/apisix/internal/plugin-runner/)。

这个 conf token 是 Runner 配置引用，不是用户凭据、业务幂等键或授权证明。不能用它代替策略版本，也不能跨 Runner 生命周期无限信任。

## 2. 三类交互的关系

```text
配置变化：APISIX → PrepareConf → Runner 缓存 → conf token

业务请求：APISIX → HTTPReqCall(token, request)
                   ↔ 按需 ExtraInfo
                   ← 过滤结果/改写/本地响应
```

`ExtraInfo` 用于获取协议初始请求没有携带的信息，例如变量或 Body。这不是无成本的本地字段读取：可能引入额外 RPC、Body 等待、复制和缓冲。

要读取多少正文、是否完整、超过上限如何处理，应在插件契约中定义。不能因为 Header 过滤很快，就推断带大 Body 的路径具有相同成本。

## 3. 配置缓存和失效

协议说明使用 `APISIX_CONF_EXPIRE_TIME` 协调配置缓存生命周期，并通过重新准备刷新仍使用的配置。进程重启后缓存和 token 可能失效，APISIX 与 Runner 需要恢复可用映射。

插件解析配置时应校验类型、范围、必需项和策略版本，昂贵的只读结构尽量在准备阶段建立。不要将“解析失败”处理为一个默认全允许对象。

Go Runner v0.5.0 的 `internal/plugin/conf.go` 在插件未注册或 `ParseConf` 失败时跳过相应配置项，再缓存准备结果。这对安全插件尤其重要：必须在发布前拒绝错误配置，并核对最终准备项；**不能假定 `ParseConf` 返回错误就一定阻断请求**。[准备配置源码](https://github.com/apache/apisix-go-plugin-runner/blob/v0.5.0/internal/plugin/conf.go)。

## 4. 同一配置可能被并发使用

解析结果是可复用状态，当前请求的租户、用户、Body 和错误应保存在请求对象或局部变量中。共享 Map、统计和缓存需要同步及容量上限。

把一个全局锁包住“查远端策略服务”，会让所有请求串行等待；启动无界 Goroutine，又会把压力移到连接池和内存。应使用有界外调并发、连接复用、总超时和限额。

Unix Socket 的本机传输不意味着零延迟。进程暂停、CPU 争用、阻塞日志、Go GC、配置重复准备和大对象复制都可能形成尾延迟。

## 5. 三层超时分别负责什么

| 层次 | 保护范围 | 容易混淆的地方 |
| --- | --- | --- |
| APISIX 等待 Runner | 网关请求预算 | 网关不等了，不代表 Go 外调已取消 |
| Runner 调用依赖 | 外部连接、排队和请求 | 只设 Dial Timeout 不覆盖完整调用 |
| 整体客户端请求 | 用户可接受时间 | 插件用尽预算后，上游可能已无时间 |

Runner 接口是否能传播客户端取消，要核对具体版本。不能虚构一个通用 `r.Context()` 就认为它与 APISIX 断连天然联动；即使没有完整传播，也应给自己的外调设置有界生命周期，避免无限悬挂。

授权检查应尽量无业务副作用。远端调用已经发生后，Socket 超时并不能撤回它；需要副作用时采用稳定操作键和结果查询，见 [运维动作的未知结果](../../../automation/platform/operations-platform/04-幂等结果未知取消与恢复.md)。

## 6. 降级与重启怎样分析

`allow_degradation` 在 Runner 不可用时允许请求继续，默认 false。它不是“所有插件错误均可安全容忍”的保证，更不能修补错误配置被跳过的问题。[插件属性](https://apisix.apache.org/docs/apisix/plugins/ext-plugin-pre-req/)。

排障顺序：确认本机 Runner 与进程用户 → Socket 路径和权限 → 版本与插件注册 → PrepareConf 结果 → token 与缓存 → HTTPReqCall/ExtraInfo → Go 规则 → 外部依赖。

重启前保存错误分类和版本，不把“重启恢复了”写成根因。滚动更新也要考虑 APISIX 管理 Runner 子进程的方式，不能把它当一个完全独立、可任意替换的远端服务。

## 7. 自检与解答

**问：conf token 能否用作租户授权缓存键？**

答：不能直接使用。它表示 Runner 中的一份配置，不一定包含主体、资源和动作，也不是稳定跨重启身份。授权缓存需要覆盖真实决策输入和版本。

**问：设置 allow_degradation=false，是否就证明安全插件所有错误都 fail-close？**

答：不能。还需检查配置解析、插件跳过、RPC、规则本身和返回值映射。这个开关处理特定 Runner 不可用路径，不等于认证完整安全契约。

## 8. 参考资料

- [Plugin Runner 协议](https://apisix.apache.org/docs/apisix/internal/plugin-runner/)
- [Go Runner 固定接口](https://github.com/apache/apisix-go-plugin-runner/blob/v0.5.0/pkg/plugin/plugin.go)
- [ext-plugin-pre-req](https://apisix.apache.org/docs/apisix/plugins/ext-plugin-pre-req/)
