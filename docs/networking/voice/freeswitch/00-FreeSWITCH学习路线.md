---
title: "FreeSWITCH 学习路线"
sidebar_label: "00. FreeSWITCH 学习路线"
sidebar_position: 0
description: "从 Core、Sofia、呼叫腿、Dialplan 到媒体、部署、ESL、安全和排障，理解 FreeSWITCH。"
tags: [FreeSWITCH, SIP, 媒体服务]
---

# FreeSWITCH 学习路线

FreeSWITCH 可作为多协议通信与媒体平台，典型 B2BUA 模式终止并建立呼叫腿，支持播放、录音、桥接和转码等能力；它不是只转发 SIP 的简单代理。

本组采用 1.11 正式系列文档与发行记录，旧教程的模块、依赖和示例口令不直接照用。[发行页](https://github.com/signalwire/freeswitch/releases)、[官方手册](https://developer.signalwire.com/freeswitch/)。

## 1. 阅读路线

[呼叫与媒体路径](./01-Core-Sofia呼叫腿Dialplan与媒体路径.md) → [部署与安全](./02-部署Profile目录Dialplan-TLS与ESL安全.md) → [容量、日志与排障](./03-通道Codec-RTP容量日志与故障排查.md)。

前置 [SIP/RTP](../sip-rtp/00-SIP与RTP学习路线.md)。不安装、不注册、不拨号、不录音、不发 ESL 动作；真实呼叫与线路有授权和费用，示例不接入运营商。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：FreeSWITCH 和 SIP Proxy 的主要区别是什么？**

答：典型 B2BUA/媒体服务维护独立呼叫腿并处理媒体，代理侧重信令转发/路由；具体模式会影响媒体路径。

**问：SIP Profile 启动是否证明通话正常？**

答：不证明，用户/网关、Dialplan、Codec、媒体地址和业务权限仍需分别验证。
