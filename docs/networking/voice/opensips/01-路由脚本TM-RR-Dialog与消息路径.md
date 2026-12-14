---
title: "OpenSIPS 路由脚本、TM、RR、Dialog 与消息路径"
sidebar_label: "01. OpenSIPS 路由脚本、TM、RR、Dialog 与消息路径"
sidebar_position: 1
description: "解释初始请求与对话内请求、无状态/有状态转发、Record-Route 和事务对话模块的分工。"
tags: [OpenSIPS, SIP, 信令代理]
---

# OpenSIPS 路由脚本、TM、RR、Dialog 与消息路径

## 1. 脚本决定请求分支

请求进入后，脚本解析、检查、鉴权和路由，再由相应模块发送。Request Route、Reply/Failure 等处理点用途不同，不能把响应处理逻辑随意写进只处理请求的分支。

模块提供函数和状态，脚本中的变量与来源还要区分可信配置和不可信 SIP 输入。[3.6 手册](https://docs.opensips.org/manual/3-6/)。

## 2. TM 与无状态处理

Transaction Module 管相应有状态转发、重传、分支和失败处理。无状态回复/转发适用不同场景，不能把所有 SIP 都按同一事务定时器处理。

临时响应、分支失败和最终失败不同；Fork 到多个目标可能出现多个对话/早期媒体，需要正确处理后续 ACK/CANCEL 和返回。[TM](https://docs.opensips.org/manual/3-6/modules/tm/)。

## 3. RR 和 Dialog

Record-Route/Route 决定代理是否位于后续对话请求路径，Dialog 模块保存更高层对话状态与相关管理能力。维护事务状态不等于已维护完整呼叫对话，反过来也不替代业务计费/唯一呼叫关联。

初始 INVITE 正常而 BYE/ACK 路由错误，可能与 Contact/Record-Route/NAT 有关，不是“已接通所以路由完全正确”。[RR](https://docs.opensips.org/manual/3-6/modules/rr/)。

## 4. 配置检查

```bash
opensips -V
opensips -C -f /etc/opensips/learning.cfg
```

-V 读二进制信息，-C 形态用于相应配置检查；目标版本帮助和模块加载前提必须确认。解析通过不证明数据库、证书、所有路由和计费逻辑正确，不实际执行。

## 5. 消息与业务状态

Call-ID、Tag、Via branch、CSeq、内部事务/对话 ID 及业务 ID 分别关联；不要把同一个电话号码当作唯一并发标识。脚本输出日志要保留有限坐标，避免完整认证头和号码暴露。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：TM 能处理事务，是否就不需要 RR 或 Dialog？**

答：不等价，事务、后续路由和持续对话状态是不同职责，应按需要组合。

**问：配置语法通过，为什么 BYE 仍失败？**

答：路由、对话/NAT 状态、Record-Route/Contact 和网络依赖需真实验证，语法不证明行为。
