---
title: "Apache HTTP Server 学习路线"
sidebar_label: "00. Apache HTTP Server 学习路线"
sidebar_position: 0
description: "从 MPM、模块与 VirtualHost 到反向代理、TLS、配置验证和容量排障，学习 Apache httpd。"
tags: [Apache HTTP Server, HTTP, 代理]
---

# Apache HTTP Server 学习路线

Apache 是基金会名称，Apache HTTP Server（httpd）是具体 Web 服务；它不是 Tomcat、Kafka 或 Hadoop。学习它要理解 MPM 与模块如何组织连接和请求，而不只是把 Nginx 配置换语法。

本组采用正式 2.4 系列文档；发行版包可能回移修复，版本判断结合包来源和安全公告，不只看主版本字符串。[官方文档](https://httpd.apache.org/docs/2.4/)。

## 1. 阅读路线

[MPM 和请求](./01-MPM模块VirtualHost与请求生命周期.md) → [部署、TLS 和代理](./02-部署VirtualHost-TLS代理与配置验证.md) → [日志、容量和排障](./03-日志连接Worker容量缓存与故障排查.md)。

不安装、不重载、不发布端口。配置片段使用回环学习入口，不是公网生产模板。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：event MPM 是否等于 Nginx 的所有行为？**

答：不是，它有自己的进程线程、模块和连接处理模型，可比较但不能视为同一实现。

**问：安装 Tomcat 是否就安装了 Apache HTTP Server？**

答：不等于，它们是独立产品和进程，可组合也可分别运行。
