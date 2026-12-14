---
title: "Tomcat 运维学习路线"
sidebar_label: "00. Tomcat 运维学习路线"
sidebar_position: 0
description: "从独立实例、应用制品与 Connector 到线程连接、TLS、会话、发布升级和排障，学习 Tomcat 运维。"
tags: [Tomcat, Java, 应用服务]
---

# Tomcat 运维学习路线

Tomcat 承载 Servlet/Jakarta Web 应用，和反向代理、JVM、业务框架分别负责不同层。独立 Tomcat 与 Spring Boot 内嵌实例共享很多机制，但目录、启动与升级责任不同。

本组以 11.0.30 正式版配置文档为基线；Tomcat 9、10.1、11 的规范与 Java 要求不同，javax 到 jakarta 的变化不能仅通过改版本号完成。[版本选择](https://tomcat.apache.org/whichversion.html)、[11 配置](https://tomcat.apache.org/tomcat-11.0-doc/config/http.html)。

## 1. 阅读路径

[部署与生命周期](./01-JDK目录WAR-Context服务与启动.md) → [连接线程与 TLS](./02-Connector-Executor连接线程超时与TLS.md) → [会话与发布](./03-会话代理排空发布升级与恢复.md) → [性能排障](./04-访问日志线程连接池GC与故障排查.md)。

[Servlet 请求原理](../../../development/spring/03-web/01-Servlet-Tomcat线程与请求生命周期.md)已有深入说明，本组补独立实例的管理路径，不复制源码实验。

## 2. 范围

不安装 JDK、不部署 WAR、不启动服务或发起压测。示例命令只解释；管理应用和 AJP 不默认暴露，凭据、Heap Dump 与线程中的敏感数据不公开。

### 2.1 思考与答案 {/* #思考与答案 */}

**问：Tomcat 正常启动，是否说明所有 Web 应用都已加载？**

答：不是，某个 Context 可失败，依赖和业务就绪还需逐应用验证。

**问：从 Tomcat 9 直接换 11 是否只需替换目录？**

答：不能，Java、规范/命名空间、应用依赖与配置都要迁移验证，数据与会话也有边界。
