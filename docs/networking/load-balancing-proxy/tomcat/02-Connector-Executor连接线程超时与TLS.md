---
title: "Tomcat Connector、Executor、连接、线程、超时与 TLS"
sidebar_label: "02. Tomcat Connector、Executor、连接、线程、超时与 TLS"
sidebar_position: 2
description: "区分连接数、请求并发、工作线程与排队，解释连接超时、Keep-Alive、异步处理和 TLS 的参数边界。"
tags: [Tomcat, Java, 应用服务]
---

# Tomcat Connector、Executor、连接、线程、超时与 TLS

## 1. 连接不是工作线程

NIO/NIO2 Connector 可以管理很多等待网络事件的连接，同步 Servlet 执行业务时仍可能占用线程。maxConnections、acceptCount、maxThreads/Executor 分别参与不同容量层，不能统一设为同一个并发数。

若 Connector 关联外部 Executor，线程相关参数的实际生效位置要查配置；调了被忽略参数不会改变运行容量。[HTTP Connector](https://tomcat.apache.org/tomcat-11.0-doc/config/http.html)、[Executor](https://tomcat.apache.org/tomcat-11.0-doc/config/executor.html)。

## 2. 等待在哪一层

```text
TCP 接收/连接 → 请求读取 → 执行排队 → Servlet
→ 下游连接/SQL → 响应写出 → Keep-Alive
```

connectionTimeout 主要不是一个强制终止所有业务执行的通用超时；keepAliveTimeout、异步超时、代理与 JDBC 超时各有用途。应用已超过用户预算时，后端线程可能仍在等待数据库，必须设计取消/超时传播。

## 3. 配置示例的含义

```xml
<Connector port="8080" address="127.0.0.1"
           protocol="org.apache.coyote.http11.Http11NioProtocol"
           maxThreads="80" maxConnections="800"
           acceptCount="100" connectionTimeout="10000" />
```

只展示隔离学习实例、回环监听的属性关系，不是生产推荐。80 个线程也不能承诺 80 个请求/秒，吞吐还取决于服务时间；加大队列会延长等待，并不创造处理能力。

## 4. TLS 和代理头

TLS 配置按 SSLHostConfig/证书和当前支持接口，证书链、私钥、SAN、协议和密码套件分别核对。前端代理终止 TLS 后，Tomcat 接收的 scheme/地址信息可能来自受信代理配置，不能盲目信任任意客户端 Forwarded/X-Forwarded-*。

AJP 有独立安全要求，不需要时不启用/不暴露，不能用它绕过 HTTP 入口安全。

## 5. 调优验证

固定请求分布与下游能力，比较活跃线程、连接、队列、下游池、CPU/GC 和业务 P99。更多线程可能把数据库压满、增加内存/上下文切换；先处理慢依赖与背压，再增加并发。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：设置 connectionTimeout=10 秒，是否 10 秒后所有 Controller 都停止？**

答：不是，它不等于通用业务执行截止时间，需按各层超时和取消机制设计。

**问：800 个连接、80 个线程，是否配置矛盾？**

答：不矛盾，空闲/等待网络连接不必持续占用业务线程，连接与执行并发是不同对象。
