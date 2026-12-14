---
title: "FreeSWITCH 部署、Profile、Directory、Dialplan、TLS 与 ESL 安全"
sidebar_label: "02. FreeSWITCH 部署、Profile、Directory、Dialplan、TLS 与 ESL 安全"
sidebar_position: 2
description: "给出安装和配置阶段，解释信令/RTP 地址、用户/网关授权、ESL 控制权限与运行期重载。"
tags: [FreeSWITCH, SIP, 媒体服务]
---

# FreeSWITCH 部署、Profile、Directory、Dialplan、TLS 与 ESL 安全

## 1. 部署前规划

固定正式软件、依赖和 Codec 模块，规划 CPU、网络、SIP/RTP 端口范围、DNS/时间、外部地址、证书、用户/网关与媒体存储。源码、包和容器的支持/升级方式不同，不使用未知脚本装到生产机。

新系列会调整模块和依赖，不能根据旧配置文件存在就认定所有模块仍支持。[发行记录](https://github.com/signalwire/freeswitch/releases)、[手册](https://developer.signalwire.com/freeswitch/)。

## 2. Profile 和外部地址

SIP 监听/对外通告地址与 RTP 监听/通告地址分别配置，NAT 映射和媒体范围也不同。信令登录成功不证明 RTP 双向可达；多网卡环境需明确选路，不能用一条“外网 IP”参数修复所有情况。

证书、域名和目标协议核对，SIP TLS 不自动开启 SRTP。

## 3. Directory、网关与 Dialplan

用户认证、外线网关、呼叫授权和路由匹配共同决定可呼叫范围。示例号码/口令应删除或替换为受管身份，禁止未经授权的外呼和高费率路由。

Dialplan 是执行逻辑，不把来自 SIP Header 的不可信数据直接作为系统命令或任意目标；修改路由前核对范围与负面样本。

## 4. ESL 是高影响控制面

Event Socket/ESL 可以读事件并调用动作，不只是监控端口。限制监听、来源、认证和动作权限，秘密不放命令参数/公开日志；不要把管理接口开放公网。

```bash
fs_cli -x 'version'
fs_cli -x 'sofia status'
```

只展示现有授权接口查询形态，不实际连接。Reloadxml、Profile rescan/restart 等有不同生效范围和中断影响，不能一律视为无风险读取。

## 5. 验收与备份

先配置解析/模块与监听，再用户/路由/信令和媒体，最后资源、日志/录音保护与恢复。保留配置、身份、证书、业务关联和必要状态；录音/PCAP 包含敏感内容，不公开真实样本。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：为什么 ESL 不应与普通健康检查端口一样暴露？**

答：它有强控制能力，泄漏凭据或误用可触发呼叫/管理动作，需要独立最小权限与网络保护。

**问：reloadxml 是否一定让全部新配置立即无中断生效？**

答：不是，不同模块/Profile 的读取和重载机制不同，可能需其他动作并影响在途呼叫。
