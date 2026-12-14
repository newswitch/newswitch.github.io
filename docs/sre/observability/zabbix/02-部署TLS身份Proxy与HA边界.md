---
title: "Zabbix 部署、TLS、身份、Proxy 与 HA 边界"
sidebar_label: "02. Zabbix 部署、TLS、身份、Proxy 与 HA 边界"
sidebar_position: 2
description: "给出 Server、数据库、前端和 Agent 的部署步骤，解释 PSK/证书、权限和 HA 的真实覆盖范围。"
tags: [Zabbix, 监控, 可观测性]
---

# Zabbix 部署、TLS、身份、Proxy 与 HA 边界

## 1. 部署拓扑

规划 Server、数据库、前端、Proxy 和 Agent，选择 8.0 支持的正式包、数据库/PHP 等依赖，配置稳定 DNS、时间、目录、TLS、网络与备份。学习单机不能验证数据库 HA 或跨站点缓冲。

阶段是：初始化独立数据库/Schema，安装 Server/前端，配置受限身份与证书，接入 Proxy/Agent，添加最小主机和 Item，再验证历史、触发和恢复。[安装](https://www.zabbix.com/documentation/8.0/en/manual/installation)。

## 2. 传输身份

PSK 身份与密钥、证书模式、Host 名称和允许来源需对齐。密钥不放在模板宏的公开展示、日志或 Git；“连接被加密”不代替授权动作控制。

Agent 运行身份、Server/Proxy 执行身份和 Web 用户权限各不同；Remote Command/UserParameter 扩大了执行面，应最小授权而不是全局允许任意命令。

## 3. Proxy 的作用

Proxy 适合跨网段、站点与采集缓冲，不是让所有采集无限离线。规划本地库/缓冲、最大断连时间、补发峰值与权限。Active/Passive 影响连接方向，但不能突破数据保留与容量。

升级兼容也可能仅支持有限数据采集，不保证旧 Proxy 接收所有新配置；按当前 Server/Proxy 矩阵。[Proxy](https://www.zabbix.com/documentation/8.0/en/manual/distributed_monitoring/proxies)。

## 4. HA Server 不替代 DB HA

Zabbix Server HA 用于相应服务切换，数据库仍有独立可用性和恢复责任，前端/LB/网络也可能共享故障点。两台 Server 不等于两份独立历史数据库，更不等于业务零丢失。

只读查看本机服务状态的形态：

```bash
systemctl status zabbix-server --no-pager
systemctl status zabbix-agent2 --no-pager
```

服务 Active 只证明进程层，仍需采集、数据库、数据新鲜与通知验证。[HA](https://www.zabbix.com/documentation/8.0/en/manual/concepts/server/ha)。

## 5. 发布与恢复

先备份数据库、配置、秘密/证书与模块，再按官方路径升级；数据库 Schema 变化后不能只降级旧包。恢复需要对应版本、数据库和身份配套，不在线覆盖当前库试验。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Server 有两台，数据库只一台，是否没有单点？**

答：不是，数据库及其他共享依赖仍可能单点，Server HA 只覆盖其职责范围。

**问：TLS 连通后是否可以开放所有 Remote Command？**

答：不应，传输保护与执行授权不同，远程命令仍应限制身份、目标、参数与审计。
