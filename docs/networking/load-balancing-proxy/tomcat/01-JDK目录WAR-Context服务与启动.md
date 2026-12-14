---
title: "Tomcat JDK、目录、WAR、Context、服务与启动"
sidebar_label: "01. Tomcat JDK、目录、WAR、Context、服务与启动"
sidebar_position: 1
description: "解释 CATALINA_HOME/BASE、实例目录和应用 Context，给出包/容器部署步骤与分层就绪检查。"
tags: [Tomcat, Java, 应用服务]
---

# Tomcat JDK、目录、WAR、Context、服务与启动

## 1. 二进制和实例配置分开

CATALINA_HOME 表达 Tomcat 安装内容，CATALINA_BASE 表达实例配置/工作目录等；多个实例可以按支持方式共享二进制，但端口、日志、临时文件和应用状态必须隔离。目录名正确不等于运行进程实际使用它。

WAR、展开目录与 Context 关联 URL/应用边界，热部署行为取决于配置。将新 WAR 覆盖到正运行目录可能触发自动重部署，不是无副作用文件复制。[部署](https://tomcat.apache.org/tomcat-11.0-doc/deployer-howto.html)。

## 2. 部署步骤

固定正式 JDK/Tomcat/应用版本与摘要，创建专用低权限服务账户和目录，配置 CATALINA_BASE、Connector、日志与秘密，安装为受管服务或固定摘要容器，验证配置、启动，再按应用请求判断就绪。

容器镜像固定只证明内容来源，数据、上传目录、证书和外部配置还需持久化；非 root 运行要正确分配目录权限，不全盘 chmod。

## 3. 读取版本

```bash
java -version
/path/to/tomcat/bin/catalina.sh version
```

用于理解实际 JVM 和 Tomcat 安装，目标路径为示例。服务进程使用的 JAVA_HOME/参数可能与交互终端不同，要读取真实服务配置/进程证据，而不是只信当前 Shell。

## 4. Context 与失败

启动日志先看实例，再看每个 Context 初始化、类加载、Servlet/Listener 和依赖。缺类、规范不兼容、数据库认证、端口冲突和目录权限分别处理。

服务 Running → Connector 监听 → Context 可用 → 健康路径 → 业务依赖是不同层。不要仅对根目录默认页面返回 200 就宣布订单服务成功。

## 5. 配置和秘密

JVM 参数、server.xml、Context、应用配置、JNDI 与环境值有不同来源和生命周期。优先级明确并记录最终非秘密配置；密码不放公开 XML/命令参数，备份配置也要保护秘密。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：当前终端 java -version 正确，服务仍报旧 Java，为什么？**

答：systemd/容器或服务脚本可能使用另一 JAVA_HOME/路径，必须确认实际进程启动环境。

**问：CATALINA_HOME 和 BASE 为什么分开？**

答：区分共享安装内容与实例配置/状态，减少多实例端口、日志和升级冲突，但仍需明确权限与目录。
