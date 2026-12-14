---
title: "Java Agent 插件、上下文传播与异步边界"
sidebar_label: "02. Java Agent 插件、上下文传播与异步边界"
sidebar_position: 2
description: "理解 Java Agent 字节码增强、接入配置、插件匹配、sw8 传播、异步任务与日志关联，排查 Trace 断点。"
tags: [SkyWalking, Java, Agent, 上下文传播]
---

# Java Agent 插件、上下文传播与异步边界

自动埋点不是扫描所有 Java 方法。Agent 在特定框架和库的边界增强字节码，围绕请求接收、远端调用和数据库访问等操作创建观测信息。没有对应插件、插件版本不匹配或调用绕过了增强点，都会形成盲区。

## 1. JVM 启动时发生什么

`-javaagent` 让 JVM 在应用启动阶段加载 Agent。Agent 注册转换逻辑，在类加载过程中对匹配的类和方法加入拦截；拦截逻辑读取或创建上下文，记录开始、结束和异常，再交给上报通道。

这种机制与改写业务源代码不同，但并非没有兼容边界。JDK、字节码工具、类加载器、其他 Agent 和实际框架版本都会影响结果。Java Agent 9.8.0 文档列出 JDK 8—25；这不代表每个插件支持范围都与 JDK 范围一样。[安装说明](https://skywalking.apache.org/docs/skywalking-java/v9.8.0/en/setup/service-agent/java-agent/readme/)

## 2. 最小接入配置

以下是 Linux 上已有应用 JAR 的接入方式。路径必须是容器或进程内部真实可读路径，完整 Agent 目录及配置、插件应一起提供。

```bash
export SW_AGENT_NAME=prod-order
export SW_AGENT_COLLECTOR_BACKEND_SERVICES=skywalking-oap.observability.svc.cluster.local:11800
java -javaagent:/opt/skywalking/agent/skywalking-agent.jar -jar /app/order.jar
```

| 配置 | 含义 | 易错点 |
| --- | --- | --- |
| `SW_AGENT_NAME` | 逻辑服务名 | 不要每个 Pod 都生成一个新服务 |
| `SW_AGENT_INSTANCE_NAME` | 服务内实例身份，可选 | 不要给所有副本设置相同值 |
| `SW_AGENT_COLLECTOR_BACKEND_SERVICES` | Agent 上报地址 | 不是 Horizon UI 的 8081 端口 |
| `SW_AGENT_AUTHENTICATION` | 与后端匹配的认证配置 | 认证不等于传输加密 |
| `SW_AGENT_SAMPLE` | 每 3 秒片段采样数量控制 | 非百分比，不是全系统统一每秒配额 |

环境变量名来自 Agent 配置映射，而不是所有配置键都可以随意转换成大写。容器注入时还应防止 `JAVA_TOOL_OPTIONS` 和启动命令重复加载同一个 Agent。[配置表](https://skywalking.apache.org/docs/skywalking-java/v9.8.0/en/setup/service-agent/java-agent/configurations/)

## 3. 插件为什么会缺失

默认 `plugins`、`optional-plugins`、特殊类加载边界所需插件不是同一类。可选插件需要按对应说明启用，不能为了“完整”一次性把所有 JAR 都复制进去；重叠增强可能造成重复 Span 或冲突。

以 HTTP 有 Trace、数据库调用没有 Span 为例，依次核对：实际连接库和版本、该库是否经过被支持的 API、插件是否装载、Agent 是否报告增强失败、异步边界前后上下文是否存在。不要只看 Maven 中声明的版本，最终运行的依赖和打包方式才决定匹配结果。

接入前后用相同负载比较 CPU、堆、GC、P99、输出字节和 Span 数量。可以先用少量实例接入，再逐步放量。禁止默认捕获密码、完整 Authorization、个人信息和无边界的请求正文。

## 4. 跨进程传播与跨线程传播

跨进程时，SkyWalking 原生协议使用 `sw8` 等头传递关联信息。网关、代理、RPC 和消息客户端必须让对应插件正确注入、提取和保留上下文。`sw8` 不等于 W3C `traceparent`；同时存在两个头，也不自动证明两套观测系统共享同一个 Trace。

跨线程时，线程本地变量不会天然继承到任意线程池。受支持的异步框架可能已处理传播，手写 Runnable、第三方队列或自定义执行器仍需检查。SkyWalking Toolkit 提供跨线程包装等方式；应在提交任务时捕获上下文，在执行时恢复，并在结束后释放，不能把一次请求的上下文长期绑定在线程池线程上。[跨线程支持](https://skywalking.apache.org/docs/skywalking-java/v9.8.0/en/setup/service-agent/java-agent/application-toolkit-trace-cross-thread/)

消息重试、批消费和一条消息派生多个任务时，关联模型会更复杂。一次业务处理可能生成多条消费记录；应保留业务消息 ID 与 Trace 关联，不能把“相同 Trace ID”当成恰好执行一次的证明。

## 5. 日志如何和 Trace 对上

日志输出 Trace ID 需要对应日志工具包或插件与日志格式配合。把占位符写进日志配置，不代表当前线程确实存在有效上下文。异步边界丢失时，同一请求的部分日志可能没有 Trace ID。

Trace ID 用于技术关联，Request ID 用于请求入口追踪，业务 ID 用于业务对象关联，三者可以同时存在。不要把这些高基数 ID 全做成 Prometheus Label。日志关联也不会自动把所有日志上传到 OAP，采集与存储仍需单独配置。

## 6. 断链排查顺序

先选择一条有明确入口时间、请求 ID 和服务路径的测试请求，再检查入口 Span、出口 Span、传播头、下游入口和异步任务。上游出口没有 Span，优先查插件；上下游都有 Span 但不相连，优先查传播；同一 JVM 跨线程丢失，优先查上下文捕获与恢复。

不要在生产全量打印传播头。短时采样、脱敏和限定请求即可回答问题，避免把观测排查变成敏感信息泄露。

## 7. 理解检查与答案

**问题：把 Agent JAR 加到业务依赖中，就等于启用了自动埋点吗？**

答案：不等于。自动埋点依赖 JVM 加载 Agent、完整插件配置及匹配的运行库。普通依赖和 `-javaagent` 的加载机制不同。

**问题：两个服务各自能查到 Trace，为什么链路仍断开？**

答案：本地埋点有效不代表跨边界传播有效。应核对出口注入、代理透传、入口提取、协议兼容与采样，而不是只查 OAP 连通性。

**问题：为什么不直接全量埋点所有方法？**

答案：方法量、调用频率和敏感字段会放大开销与存储，且大量细节未必提高诊断价值。先观测框架边界和关键业务操作，再按具体问题增加细节。
