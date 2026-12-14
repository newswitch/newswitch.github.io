---
title: "SIP 消息、事务、对话、注册与呼叫"
sidebar_label: "01. SIP 消息、事务、对话、注册与呼叫"
sidebar_position: 1
description: "解释 REGISTER、INVITE、响应、ACK、CANCEL 和 BYE，区分事务、Dialog 与业务呼叫关联。"
tags: [SIP, SDP, RTP, 语音]
---

# SIP 消息、事务、对话、注册与呼叫

## 1. 三个层次

Message 是一次请求/响应；Transaction 组织相应请求、重传与响应；Dialog 表达持续的端到端关系，常用 Call-ID 与双方 Tag 等坐标识别。业务“同一次通话”还可能跨多个 Dialog/呼叫腿，不能只靠一条 Call-ID 贯穿所有系统。

Via/branch、CSeq、Route/Record-Route、Contact 分别参与事务、顺序与路由，不是互相替代字段。[RFC 3261](https://www.rfc-editor.org/rfc/rfc3261.html)。

## 2. 注册不是拨号

REGISTER 建立地址/Contact 的相应绑定与有效期，认证挑战和续期属于它的生命周期。注册成功不保证到目标的拨号路由、网关和媒体正常；REGISTER Contact 可达也不代表 SDP 中的媒体地址可达。

401/407 可能是正常认证挑战，需看后续是否完成；不是看到一次 401 就认定密码错误或服务故障。

## 3. 一次呼叫

```mermaid
sequenceDiagram
  participant A as 主叫
  participant P as SIP 代理
  participant B as 被叫
  A->>P: INVITE
  P->>B: INVITE
  B-->>A: 180 Ringing / 相应临时响应
  B-->>A: 200 OK
  A->>B: ACK（按实际路由）
  A-->>B: RTP / SRTP 媒体（路径可不同）
  A->>B: BYE
  B-->>A: 200 OK
```

图省略逐跳转发与可选早期媒体，不能用于推断响应一定直达或所有部署都有相同消息数。

## 4. CANCEL 与 BYE

CANCEL 取消相应尚未最终完成的请求，不是终止所有已接通通话的通用动作。INVITE 已获 2xx 时通常需按对话处理 ACK，再用 BYE 结束；CANCEL 与最终响应并发存在竞态。

ACK 对 2xx 与非 2xx 的事务/对话处理不同，不把所有 ACK 一律理解为同一种新事务。UDP 重传、可靠传输和会话计时器也分开理解。

## 5. 状态码与原因

404/403/408/480/486/5xx 是故障范围线索，实际由哪个节点生成、前面发生什么才决定归因。网关可能把下游原因映射为 SIP 状态，单个状态码不能证明运营商线路或数据库为根因。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：收到 200 OK 后发 CANCEL，是否等价于结束通话？**

答：不能这样理解，CANCEL 针对未完成请求，已建立对话应按 ACK/BYE 等正确语义处理竞态。

**问：注册正常却无法拨通，下一步是什么？**

答：看 INVITE 路由、认证/授权、目标状态和网关响应，再检查 SDP/媒体，注册只覆盖地址绑定的一部分。
