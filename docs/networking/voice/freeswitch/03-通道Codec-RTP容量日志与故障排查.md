---
title: "FreeSWITCH 通道、Codec、RTP、容量、日志与故障排查"
sidebar_label: "03. FreeSWITCH 通道、Codec、RTP、容量、日志与故障排查"
sidebar_position: 3
description: "结合信令、呼叫腿、媒体和资源区分无声、单通、掉话、转码饱和和外部依赖故障。"
tags: [FreeSWITCH, SIP, 媒体服务]
---

# FreeSWITCH 通道、Codec、RTP、容量、日志与故障排查

## 1. 容量单位先定义

Calls per Second、并发通话、Channel 数、媒体流、转码路数、录音吞吐与控制事件率是不同单位。相同并发在 Codec 透传、转码、录音和会议模式下成本差异很大。

沿信令建立、媒体持续与结束清理分别预算，不能只看稳态通话数。

## 2. 只读局部证据

```bash
fs_cli -x 'status'
fs_cli -x 'show channels count'
fs_cli -x 'sofia status'
```

需要授权控制连接，本文不执行。查询通道详细信息可能含号码、地址和变量，采集时限制范围并脱敏；开启全量 SIP/媒体 Debug 会增加负载和隐私风险。

show channels count 的合成输出：

```text
2 total.
```

该结果是通道数，不是“两个坐席正在通话”的证明。一个典型双腿桥接可能对应两个 Channel；会议、转接或呼叫建立阶段又有其他关系，需要按 UUID 和实际拓扑判断。status 的累计会话、每秒会话与当前数量也不能混用。

## 3. 常见故障

| 现象 | 先对应的证据 |
| --- | --- |
| 注册失败 | Profile、传输/TLS、认证、Directory |
| 不能拨号 | Dialplan、网关、授权与下游响应 |
| 接通单通/无声 | 各腿 SDP、双向 RTP、Codec/SRTP |
| 固定时间掉话 | 终止方、ACK/路由、会话/媒体计时器 |
| 音质差 | 丢包/抖动、Buffer、转码 CPU/时钟 |
| 资源增长 | 未清理 Channel、录音、事件队列、依赖等待 |

[SIP 与媒体前置](../sip-rtp/04-单通无声掉话抖动与分层排障.md)、[FreeSWITCH 手册](https://developer.signalwire.com/freeswitch/)。

## 4. 低 CPU 不排除瓶颈

单核、媒体线程、锁、网络、录音磁盘和外部控制服务可能限制路径。用统一时间关联 Channel UUID/呼叫腿、业务 ID、CPU/网络/磁盘和媒体统计，不用整机平均代表每路质量。

调高通道或线程上限不能创造 Codec/磁盘能力，可能让故障更晚出现但影响更多呼叫。

## 5. 修复和升级

先保留最早错误和版本/配置，有限改变路由、地址或 Codec，比较双向媒体与持续质量。升级前检查模块/配置、依赖和回退数据，不能仅重启后一次接通就宣布长期问题消失。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：并发通话相同，开启录音后为什么可能性能下降？**

答：增加媒体处理、磁盘/对象写入与队列开销，应按实际功能组合定容。

**问：只看 FreeSWITCH SIP 状态正常能否排除媒体故障？**

答：不能，媒体地址、包流、解码、转码和播放路径必须分别验证。
