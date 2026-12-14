---
title: "FreeSWITCH Core、Sofia、呼叫腿、Dialplan 与媒体路径"
sidebar_label: "01. FreeSWITCH Core、Sofia、呼叫腿、Dialplan 与媒体路径"
sidebar_position: 1
description: "解释 SIP 接入、目录认证、路由、A/B Leg 和媒体模式，区分对话、通道、会话与业务呼叫。"
tags: [FreeSWITCH, SIP, 媒体服务]
---

# FreeSWITCH Core、Sofia、呼叫腿、Dialplan 与媒体路径

## 1. 组件职责

Core 管会话与应用执行，mod_sofia 提供相应 SIP 接入，Directory 提供用户/相关身份信息，Dialplan 决定呼叫路由和应用动作，媒体模块参与 Codec、播放/转码等。

XML 配置可有预处理/包含和运行时数据来源，不是改任意一个同名文件就能保证目标 Profile 生效。[官方手册](https://developer.signalwire.com/freeswitch/)。

## 2. 呼叫经过什么

SIP INVITE 进入 Profile，经过认证/ACL/变量与路由选择，创建相应 Channel/Session，执行 Dialplan；bridge 等动作可能建立另一条呼叫腿。不同腿的 UUID/对话标识需与业务呼叫 ID 显式关联，不默认共享同一个 Call-ID。

早期媒体、应答、桥接、挂断与业务完成是不同状态；接到 200 不表示录音或外部业务任务已完成。

## 3. 媒体模式

媒体可经 FreeSWITCH 处理，也可能按配置采用旁路/直通等模式。旁路减少某些处理开销，却可能限制录音、转码与 DTMF 等能力；不能一边绕过媒体一边承诺所有媒体功能仍可用。

转码涉及两侧 Codec、采样率/帧和 CPU，不能按同 Codec 透传的容量估算转码容量。

## 4. 只读命令

```bash
fs_cli -x 'status'
fs_cli -x 'sofia status'
fs_cli -x 'show channels count'
```

这些通过已有受授权控制接口查询状态，不在本机执行。fs_cli 连接认证本身必须受保护，不能使用公开示例口令或向公网暴露 Event Socket。

## 5. 状态与关联

保存 Channel UUID、各腿 Call-ID、Profile、网关、Codec、媒体地址与挂断原因，不把“通道数”直接等于坐席数或并发通话数。一个业务呼叫可能有多腿，也可能有会议/转接等额外状态。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：100 条 Channel 是否就等于 100 个双向通话？**

答：不一定，呼叫腿、会议、转接与单腿状态不同，应按业务定义聚合。

**问：媒体旁路后还能默认录下所有音频吗？**

答：不能，媒体是否经过处理节点决定相关功能可用性，要按配置和文档确认。
