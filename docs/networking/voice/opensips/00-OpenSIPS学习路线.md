---
title: "OpenSIPS 学习路线"
sidebar_label: "00. OpenSIPS 学习路线"
sidebar_position: 0
description: "从 SIP 路由脚本、事务和对话到注册认证、媒体协作、部署、HA 与排障，学习 OpenSIPS。"
tags: [OpenSIPS, SIP, 信令代理]
---

# OpenSIPS 学习路线

OpenSIPS 常用作 SIP 代理、注册/位置与路由平台，不自动成为处理全部音频的媒体服务器。SIP Proxy、B2BUA、RTP Relay 的职责要分别理解。

本组采用受支持的 3.6 LTS 正式系列；官方同时维护 4.0，而 4.1/master 属开发版本，不能混用模块参数。[版本状态](https://www.opensips.org/About/AvailableVersions)。

## 1. 阅读路线

[脚本、事务与对话](./01-路由脚本TM-RR-Dialog与消息路径.md) → [注册/媒体/安全部署](./02-Registrar-Auth-NAT媒体协作与部署.md) → [HA、升级与排障](./03-状态复制Dispatcher容量升级与排障.md)。

前置 [SIP](../sip-rtp/00-SIP与RTP学习路线.md)，不启动、不注册、不拨号、不更新位置库或路由。不同产品/版本不复用未经核对的配置文件。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：OpenSIPS 转发 INVITE，是否所有 RTP 都经过它？**

答：不一定，媒体路径由 SDP、NAT、RTP 中继和端点决定，信令经过不推出媒体经过。

**问：3.6 模块手册能否直接作为 4.0 全部参数契约？**

答：不能，升级有接口和行为变化，应按目标正式版本核对。
