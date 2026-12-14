---
title: "Apache httpd 日志、连接、Worker、容量、缓存与故障排查"
sidebar_label: "03. Apache httpd 日志、连接、Worker、容量、缓存与故障排查"
sidebar_position: 3
description: "关联访问日志、错误日志、MPM 和后端池，解释并发、缓存键、超时和资源预算。"
tags: [Apache HTTP Server, HTTP, 代理]
---

# Apache httpd 日志、连接、Worker、容量、缓存与故障排查

## 1. 访问与错误日志

保留时间、虚拟主机、路径模板、状态、字节和请求 ID，避免完整秘密参数。错误日志中的模块和上下文帮助定位 TLS、权限、代理和应用问题；同一个 403/502 可能来自不同阶段。

```bash
apachectl -M
apachectl -S
```

查询配置与模块，有助于判断真实 MPM/VirtualHost，不改 Worker 或重启。实际包路径与服务环境按目标机确认。[日志](https://httpd.apache.org/docs/2.4/logs.html)。

## 2. Worker 与吞吐

活跃请求、空闲连接、进程/线程、后端连接池和应用服务时间决定吞吐。MaxRequestWorkers 增大可能提高并发，也可能耗尽内存并压垮 PHP/数据库；队列无限增大只会增加等待。

按相应 MPM、每进程/线程工作集、峰值连接和系统预算测算，不能用 CPU 核数乘一个固定系数解决所有负载。

## 3. 缓存

mod_cache 等缓存机制有自己的存储、键、Vary、Cookie/Authorization 与失效边界。静态文件 Cache-Control 不等于代理已缓存动态响应；认证页面不应因路由相同而共享私有内容。

缓存命中率、对象大小、回源与更新都要观察，删除缓存可能造成回源风暴，不作为默认排障第一步。[缓存指南](https://httpd.apache.org/docs/2.4/caching.html)。

## 4. 分层排障

请求未进日志看 DNS/连接/监听，TLS 错看证书/协议，403 看 VirtualHost/授权/路径，代理错误看后端网络/证书/连接池，P99 高看 MPM 排队/慢客户端/后端与存储。

状态页应限制管理网络和身份，不能为方便把全部运行信息公开。服务 Active、配置通过与真实请求成功分别验证。

### 4.1 思考与答案 {/* #思考与答案 */}

**问：Worker 满、CPU 低，为什么不一定要加 CPU？**

答：线程/进程可能在等后端、锁或客户端，先检查服务时间与连接池，增加 CPU 可能无效。

**问：缓存键只有 URL 会有什么风险？**

答：可能遗漏 Host、Vary、身份/Cookie 或其他影响响应的维度，导致错误内容复用或数据泄露。
