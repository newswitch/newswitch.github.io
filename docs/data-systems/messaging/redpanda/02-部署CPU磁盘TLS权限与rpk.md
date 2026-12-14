---
title: "Redpanda 部署、CPU、磁盘、TLS、权限与 rpk"
sidebar_label: "02. Redpanda 部署、CPU、磁盘、TLS、权限与 rpk"
sidebar_position: 2
description: "给出部署规划与验收步骤，区分 Kafka/Admin/RPC 端点、Advertised Address 和安全生产配置。"
tags: [Redpanda, Kafka, 消息系统]
---

# Redpanda 部署、CPU、磁盘、TLS、权限与 rpk

## 1. 规划与安装

选择受支持 OS/CPU、正式版本和授权，规划独立数据目录、CPU/内存、磁盘、节点身份、机架/故障域、Kafka/Admin/RPC 端点和证书，再按安装方式部署。容器开发模式只帮助接口学习，不能替代生产资源和持久性设置。

检查版本、宿主要求与磁盘方式，不能直接使用开发参数关闭保护以获得一张启动成功截图。[部署文档](https://docs.redpanda.com/streaming/current/deploy/)。

## 2. 三类地址

监听地址决定进程在哪接收，Advertised 地址决定客户端/节点发现后连接哪里。客户端能连第一个 Bootstrap，不代表它能访问返回的所有 Broker 地址；DNS、路由和证书 SAN 都要一致。

Kafka 客户端、Admin API 和内部 RPC 分别有用途与安全边界，不应将所有端口发布到公网。

## 3. TLS 与认证授权

TLS 验证传输和身份，SASL/mTLS 等认证决定主体，ACL/管理权限决定动作。认证成功不等于可创建 Topic 或读取任意记录；业务生产、消费、监控和运维身份分开。

```bash
rpk profile list
rpk topic list
rpk group list
```

只读查询需预先配置正确 Profile，避免将 Token/密码写命令行和日志；Profile 名称本身不证明认证到的集群正确。[rpk 文档](https://docs.redpanda.com/streaming/current/reference/rpk/)。

## 4. 验收步骤

先版本/配置，再 TLS/身份与网络，查节点、分区与副本状态，然后在独立学习 Topic 设计有限消息与消费验证，最后核对备份、监控和恢复。本文不创建 Topic 或发送消息。

注意 Readiness 与完整集群健康不同，节点端口响应不证明全部副本和目标磁盘正常。

## 5. 升级和许可

当前正式发行对某些功能、资源规模和升级路径有授权限制，应在规划时核对，不到升级失败才发现。滚动升级也需检查可用副本、维护容量、版本偏差与客户端兼容。[发行说明](https://docs.redpanda.com/streaming/current/reference/releases/redpanda/)。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：Bootstrap 地址可达，客户端为何仍一直重连？**

答：Advertised Broker 地址可能不可达或证书不匹配，需要检查发现后的真实目标。

**问：为何监控用户不该直接用集群超级用户？**

答：读指标与管理/数据变更权限不同，最小授权可以减少凭据泄漏和误操作影响。
