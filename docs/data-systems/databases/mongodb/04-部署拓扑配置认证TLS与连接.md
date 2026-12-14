---
title: "MongoDB 部署拓扑、配置、认证、TLS 与连接"
sidebar_label: "04. MongoDB 部署拓扑、配置、认证、TLS 与连接"
sidebar_position: 4
description: "给出独立学习实例、副本集和分片部署的阶段步骤，解释安全启动、连接串、发现地址与最小权限。"
tags: [MongoDB, 数据库, 运维]
---

# MongoDB 部署拓扑、配置、认证、TLS 与连接

## 1. 按学习目标选择拓扑

单实例适合学习文档与索引，但不能验证副本集选主和事务等全部特性。副本集适合学习复制与故障转移；分片集群在其上增加 mongos、配置元数据和分布设计。把所有角色塞到一台机器可以学习接口，不能当成独立故障域。

包安装、systemd、容器或 Operator 只是生命周期管理方式。都要事先确认官方支持的 OS/CPU、固定正式版本、数据目录、磁盘/文件系统、内存预算、时间同步与备份目标。[安装手册](https://www.mongodb.com/docs/manual/installation/)。

## 2. 部署步骤与关键配置

顺序是：确认清单和 DNS，配置目录/权限，准备成员间身份和 TLS，安装固定版本，受限启动，完成管理员与业务身份初始化，再验收角色和请求，最后配置监控/备份。

配置片段展示副本集成员的职责，不是完整生产配置：

```yaml
storage:
  dbPath: /var/lib/mongodb
net:
  port: 27017
  bindIp: 127.0.0.1,10.20.0.11
replication:
  replSetName: rs-learning
security:
  authorization: enabled
```

该片段未包含 TLS 与成员间认证材料，不能直接组成生产副本集。多成员需要受支持的 keyfile 或 X.509 等内部认证，并保证密钥权限和轮换；不能通过关闭认证完成“集群连通”。

## 3. 发现地址必须对客户端可达

客户端连接串可列多个 seed 地址和 replicaSet 名称，驱动随后使用服务器公布的拓扑地址。Seed 能访问但成员公布了客户端无法解析的名字，会出现发现后连接失败。

```bash
mongosh 'mongodb://mongo01.example.internal:27017,mongo02.example.internal:27017/?replicaSet=rs-learning' --username learning_reader --authenticationDatabase admin --tls --tlsCAFile /etc/pki/mongodb/ca.pem --password
```

示例要求交互输入秘密，不把密码嵌入 URI。DNS、证书 SAN、CA、认证库和实际用户定义要相互匹配；认证库 admin 不等于自动授予管理员角色。[连接串](https://www.mongodb.com/docs/manual/reference/connection-string/)、[安全清单](https://www.mongodb.com/docs/manual/administration/security-checklist/)。

## 4. 不同部署方式的持久化

容器必须保存数据目录，外部备份与密钥也需独立管理；删除 Pod 不等于删除数据，也不等于数据安全。Operator 的 Ready 证明某个控制器条件满足，不代替数据库业务读取、写关注、复制和恢复验证。

systemd 环境查询服务、端口和日志；容器环境另查挂载、资源限制、宿主机内核与重启原因。不要把容器 OOM 与 WiredTiger 逻辑错误混成一种故障。

## 5. 权限分开

业务读写、只读查询、监控、备份与集群管理身份分开，作用域限制到所需库与命令。Profiler、currentOp 和备份可能暴露查询或全库内容，不能因为“只读”就不做审计。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：配置 authorization enabled 是否就完成了副本集成员认证？**

答：不够。客户端授权与成员之间的内部身份是不同边界，还需要相应内部认证、TLS、用户初始化与网络配置。

**问：Seed 地址连得上，驱动为何仍报找不到可用主节点？**

答：检查驱动发现后的成员地址、replicaSet 名称、DNS/TLS、角色与超时；不能只重复测试一个种子端口。
