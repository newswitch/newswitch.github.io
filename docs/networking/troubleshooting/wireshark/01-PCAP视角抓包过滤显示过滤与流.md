---
title: "Wireshark PCAP 视角、抓包过滤、显示过滤与流"
sidebar_label: "01. Wireshark PCAP 视角、抓包过滤、显示过滤与流"
sidebar_position: 1
description: "解释 PCAP/PCAPNG、采集点、BPF 与显示过滤差异，利用 TShark 离线提取有限证据。"
tags: [Wireshark, TShark, 网络排障]
---

# Wireshark PCAP 视角、抓包过滤、显示过滤与流

## 1. 先确定观察点

客户端、服务端、宿主、Pod、隧道外层和交换镜像看到的包不同。NAT 改地址，Overlay 加封装，硬件直通可能绕过宿主某接口；“这里没有包”只限制于该采集视角。

PCAP/PCAPNG 保存报文与时间等信息，PCAPNG 还可承载接口等元信息。截断长度、采集丢弃和时钟要保留，不从缺失内容直接推出业务未发送。

## 2. 两种过滤语言

```text
抓包过滤：host 192.0.2.10 and tcp port 443
显示过滤：ip.addr == 192.0.2.10 && tcp.port == 443
```

抓包过滤在采集阶段限制入文件的报文，显示过滤在已收集内容中选择显示；后者不能恢复前者已经丢弃的证据。[Capture Filters](https://wiki.wireshark.org/CaptureFilters)、[显示过滤](https://www.wireshark.org/docs/man-pages/wireshark-filter.html)。

## 3. 离线读取命令

```bash
tshark -n -r learning.pcapng -Y 'tcp.stream eq 0' -T fields -e frame.number -e frame.time_relative -e ip.src -e tcp.seq -e tcp.ack
```

-r 读文件，-n 禁名称解析，-Y 显示过滤，-T fields/多个 -e 选择字段。stream 0 是该文件内的分析编号，不是跨两份抓包通用连接 ID。输入为教学文件名，本文不执行。[TShark](https://www.wireshark.org/docs/man-pages/tshark.html)。

## 4. Follow Stream 的边界

流重组帮助看应用对话，但丢包、截断、TCP 重组规则和加密会影响结果。重组文本不等于线上应用实际成功解析，更不等于能够直接重放未知内容。

不要把 PCAP 当作无害公开素材，它可含凭据、业务正文和内部地址；公开前脱敏还需保留关联分析所需语义。

## 5. 采集规划

先定义源/目标/协议、接口、时间、有限文件轮转、权限与保存位置；确保文件上限和数据敏感度受控。抓包程序的采集权限与 GUI 分离，不以长期开 root 运行全部桌面分析作为默认。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：显示过滤改宽后，为什么仍看不到此前排除的 UDP 包？**

答：它可能在抓包过滤阶段就未保存，显示过滤不能补回不存在的报文。

**问：两份抓包的 tcp.stream=0 是否就是同一连接？**

答：不一定，编号是文件内分析结果，应结合五元组、NAT 映射、序号与时间关联。
