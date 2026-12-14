---
title: "Wireshark TCP 握手、重传、窗口、RTT 与双端证据"
sidebar_label: "02. Wireshark TCP 握手、重传、窗口、RTT 与双端证据"
sidebar_position: 2
description: "从序号确认和窗口解释握手、重传、Zero Window、RTT 与应用等待，避免将专家提示当唯一根因。"
tags: [Wireshark, TShark, 网络排障]
---

# Wireshark TCP 握手、重传、窗口、RTT 与双端证据

## 1. 序号和确认

TCP 序号描述字节流，ACK 表示相应确认边界；一个包不必对应一次应用 write，一次请求也可能跨多个包。相对序号方便阅读，但双端对账时要保持口径一致。

```mermaid
sequenceDiagram
  participant C as 客户端观察点
  participant S as 服务端观察点
  C->>S: SYN
  S->>C: SYN ACK
  C->>S: ACK
  C->>S: 请求数据
  S->>C: 响应数据
```

握手完成只建立传输通道，后面还可能有 TLS、登录和业务执行。[TCP 分析字段](https://www.wireshark.org/docs/dfref/t/tcp.html)。

## 2. 重传不是单一因果

丢包、确认延迟、乱序和端点重传策略可导致相关标记；抓包遗漏也可能让分析器推测重传/缺段。单点观察不能确定丢在哪个设备，更不能直接将每个中间 hop 的 ICMP 丢包视为业务丢包。

```bash
tshark -n -r learning.pcapng -Y 'tcp.analysis.retransmission || tcp.analysis.zero_window' -T fields -e frame.number -e frame.time_relative -e tcp.stream
```

只对教学离线文件筛选提示，不发包。结果为空也不证明全链路无丢包，采集范围和可用字段有限。

## 3. 窗口与拥塞

接收窗口约束发送方可用接收缓冲空间，拥塞窗口反映发送端拥塞控制，两者不是同一个字段。Zero Window 常指接收方暂时不愿接收更多，可能与应用读取慢有关，不自动等于网络带宽耗尽。

Window Scale 需握手和分析上下文，缺握手时不要自信地把原始窗口字段当完整有效窗口。

## 4. RTT 与服务器处理

ACK RTT 估计受采集位置、重传、延迟 ACK 和分析规则影响。请求到响应的间隔包含服务与网络，不等于纯 CPU 执行时间。服务端已经收到请求但长时间无响应，要关联线程/队列/数据库，不再只查交换机。

## 5. 双端证据

统一时间/误差，匹配连接、序号与载荷范围；某包客户端发出、服务端未见，才缩小到两采集点之间，但也需排除采集丢弃和路径不对。TSO/GRO/Checksum Offload 会改变主机抓包的形态，不能据“大包/坏校验和”立即认定线上坏包。[Wireshark FAQ](https://www.wireshark.org/download/docs/faq)。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Zero Window 是否说明链路带宽满？**

答：不是，主要是接收方流量控制信号，可能因应用不及时读取等原因，要区分拥塞控制。

**问：客户端有重传，能否仅凭一份 PCAP 定位具体交换机？**

答：通常不能，需要双端或更多采集点、路径和丢弃证据，避免把分析提示当设备根因。
