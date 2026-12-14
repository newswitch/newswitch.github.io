---
title: "OpenSIPS Registrar、Auth、NAT、媒体协作与部署"
sidebar_label: "02. OpenSIPS Registrar、Auth、NAT、媒体协作与部署"
sidebar_position: 2
description: "给出 SIP 代理部署规划，解释注册位置、认证授权、NAT 和 RTP Relay，以及 TLS/管理接口安全。"
tags: [OpenSIPS, SIP, 信令代理]
---

# OpenSIPS Registrar、Auth、NAT、媒体协作与部署

## 1. 部署步骤

固定正式版本/模块与数据库 Schema，规划 SIP/TLS、地址、DNS、认证、位置库、路由/网关和管理接口；初始化独立库、配置模块、检查配置，再受限启动并验证注册、呼叫与媒体协作。

数据库、Dispatcher 配置、证书和管理秘密需要可恢复材料。容器开发样例不代表已完成生产安全和故障域规划。[官方手册](https://docs.opensips.org/manual/3-6/)。

## 2. Registrar 与 Usrloc

Registrar 处理相应 REGISTER 行为，Usrloc 保存地址/Contact 等位置状态，其缓存、数据库与复制模式不同。注册成功不证明 Contact 从后续路由节点可达，TTL/保活与 NAT 映射还要对应。

认证验证身份，授权决定该主体可以注册、呼叫哪些目标；合法用户也不能默认拨打所有外线。不要以密码校验通过替代反欺诈与路由限制。

## 3. NAT 与媒体协作

SIP 头部地址和 SDP 媒体地址分别处理；RTP Relay/rtpengine 等外部组件可参与媒体锚定。OpenSIPS 模块调用中继控制接口，不代表音频字节就在 SIP 代理进程里处理。

只修 Contact 不修媒体路径，或只修 SDP 不修对话内请求，都可能导致单通/掉话。[NAT 与前置协议](../sip-rtp/03-NAT-ICE-STUN-TURN-SRTP与媒体锚定.md)。

## 4. TLS 和管理接口

SIP TLS、内部数据库 TLS、媒体保护和管理 API 分别设计。MI/FIFO/HTTP 等控制入口拥有高影响动作，限制监听/身份/文件权限，禁止公网匿名管理。

```bash
opensips-cli -x mi version
```

只展示通过已授权管理通道查询版本，不实际连接；命令输出和认证配置不公开真实秘密。不同版本 MI 方法以实际文档为准。

## 5. 验收边界

注册、路由、认证失败、对话内请求、双向媒体和负面权限样本分别验证；一次 INVITE 200 不说明长期会话、转接或全运营商路径正常。真实测试可能产生话费，本文不执行。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：数据库里有注册 Contact，为什么后续 INVITE 仍到不了终端？**

答：Contact 可能不可达、过期、来自错误网络或缺保活/路由上下文，需要真实路径验证。

**问：接了 RTP Relay 后，OpenSIPS 是否自动完成全部转码和录音？**

答：不能推断，Relay、媒体服务及授权能力不同，需按具体产品和配置设计。
