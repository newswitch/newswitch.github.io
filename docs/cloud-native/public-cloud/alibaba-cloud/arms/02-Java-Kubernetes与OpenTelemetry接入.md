---
title: "ARMS Java、Kubernetes 与 OpenTelemetry 接入"
sidebar_label: "02. ARMS Java、Kubernetes 与 OpenTelemetry 接入"
sidebar_position: 2
description: "解释 V4 Java Agent 配置文件、ACK Pod 模板注入标签、OTLP Collector 与受保护端点，给出接入步骤和只读生效检查。"
tags: [ARMS, Java, Kubernetes, Agent, OTLP, 部署]
---

# ARMS Java、Kubernetes 与 OpenTelemetry 接入

接入有三件不同的事：进程真正加载采集代码、数据能够安全发到目标端点、控制台把数据归入正确应用。只在配置文件里写一个应用名，不能证明这三件事已完成。

## 1. 选择一种清晰的接入路径

| 路径 | 典型配置 | 注意 |
| --- | --- | --- |
| ARMS 语言 Agent | 制品、License、应用身份与地域 | 兼容语言/JDK/框架，不能任意混装 |
| ACK/通用 K8s 注入 | 组件/Webhook、Pod 模板标签、挂载与启动参数 | Deployment 标签与 Pod 模板标签不同 |
| OTel SDK/Agent + Collector | receiver、processor、exporter、协议/端点/Token | 不等于自动获得全部 ARMS 特有功能 |

从 [按环境接入指南](https://www.alibabacloud.com/help/en/arms/application-monitoring/user-guide/application-access/)选择目标，不将 Java 的启动参数复制给 Go/Python。

## 2. Java Agent V4 配置

对核对过的 **ARMS Agent V4.0.0 及以上配置代际**，受限文件 `/etc/arms/arms-agent.properties` 可包含：

```properties
arms.licenseKey=REPLACE_WITH_SECRET_FROM_SECURE_PROVISIONING
arms.appName=learning-order-api
```

以下为 `[W]` 启动教学命令，路径指向已校验正式制品及应用；不会自动下载或安装：

```bash
java -javaagent:/opt/arms/AliyunJavaAgent/aliyun-java-agent.jar \
  -Dotel.javaagent.configuration-file=/etc/arms/arms-agent.properties \
  -jar /opt/app/order-api.jar
```

`-javaagent` 和 JVM 系统属性应放在 `-jar` 之前，否则后面的内容可能只成为应用参数。V4 可通过相应 OTel 配置文件选项指定文件；较早 Agent 使用 `arms-agent.config` 等方式，不能忽略版本差异。[当前手动接入文档](https://www.alibabacloud.com/help/en/arms/application-monitoring/user-guide/manually-install-arms-agent-for-java-applications)。

文件只允许运行身份读取，不将 License 写进镜像层、公开 YAML、命令历史或启动参数输出。旧文档中的 HTTP 下载与镜像 ENV 演示不能作为制品安全和秘密管理方案。

## 3. ACK 的 Pod 模板标签

在已安装且正确授权的 ack-onepilot 等目标组件支持下，Java 注入标签位于 `spec.template.metadata.labels`：

```yaml
spec:
  template:
    metadata:
      labels:
        armsPilotAutoEnable: "on"
        armsPilotCreateAppName: learning-order-api
        aliyun.com/app-language: java
```

这只是工作负载的**合并片段**，不是可独立 apply 的完整 Deployment。应用名标签的长度与字符还受 Kubernetes 标签规则约束。修改 Pod 模板会触发工作负载更新，涉及滚动资源、就绪和容量，应先评估。

标签本身不会追溯修改已经运行的旧 Pod；还要看 admission 是否命中、注入容器/卷与 JVM 参数是否存在。不要为了“重试注入”反复重建所有生产 Pod。[ACK/ACS 接入](https://www.alibabacloud.com/help/en/arms/application-monitoring/user-guide/install-arms-agent-for-java-applications-deployed-in-ack-and-acs)。

## 4. 用只读查询确认实际对象

```bash
# [R] 使用已授权的集群上下文，不打印 Secret 值
kubectl -n learning get pods -l app=order-api
kubectl -n learning get pod order-api-example \
  -o jsonpath='{.metadata.labels}'
kubectl -n learning get pod order-api-example \
  -o jsonpath='{.spec.initContainers[*].name}'
kubectl -n learning get pod order-api-example \
  -o jsonpath='{.spec.containers[*].env[*].name}'
```

Pod 名为占位，应替换为上一步实际对象。只看到环境变量名仍不能证明进程加载成功；应再检查限权的应用/Agent 启动日志、实际调用与上报状态。日志与命令行可能含秘密，查询后先脱敏再共享。

## 5. Collector 转发的标准结构

下列为 **支持 TLS 的 OTLP/gRPC 接入**的 Collector 结构教学，环境变量需由受控机制提供，目标控制台必须明确支持对应协议、端口和 `Authentication` 头；它不是通用于所有 ARMS 历史端点的即用配置：

```yaml
receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 127.0.0.1:4317
processors:
  memory_limiter:
    check_interval: 1s
    limit_mib: 256
    spike_limit_mib: 64
  batch:
    timeout: 5s
exporters:
  otlp/arms:
    endpoint: ${env:ARMS_OTLP_GRPC_ENDPOINT}
    headers:
      Authentication: ${env:ARMS_TOKEN}
    tls:
      insecure: false
    retry_on_failure:
      enabled: true
      max_elapsed_time: 120s
    sending_queue:
      enabled: true
      queue_size: 2000
service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [memory_limiter, batch]
      exporters: [otlp/arms]
```

接收端环回绑定仅适用于本机/同网络命名空间的来源；其他 Pod 不能直接连其 127.0.0.1。集群接收需要 Service、认证、TLS 和 NetworkPolicy，而不只是改成公网监听。

`ARMS_OTLP_GRPC_ENDPOINT` 应为目标接入明确提供的主机和端口；本地 receiver 的 4317 不代表云端也使用相同端口。身份头、地域及可信证书都应与该入口匹配。

部分官方旧接入样例仍展示 8090 明文链路。不能假装把端口改成 443 就得到受支持 TLS：应选择目标提供的安全端点或受支持的专网/安全传输方案，核对证书与接入文档。[OTel 接入关系](https://www.alibabacloud.com/help/en/arms/application-monitoring/user-guide/use-opentelemetry-to-import-trace-data-from-java-applications)。

## 6. 重试与缓冲不等于不会丢

上面队列没有配置持久化存储，进程重启可能丢失尚未发出的数据。`queue_size` 的单位也需按目标 Collector 版本和配置确认，不当作两千条业务请求的承诺。memory_limiter 可以拒绝数据；上游是否重试取决于其行为。

应在接入前规划峰值 Span 量、出口、缓冲、过载行为与丢弃指标。控制台能看到一个 Trace，只能证明一条链路曾经成功，不是峰值容量认证。

## 7. 自检与解答

**问：把注入标签加到 Deployment.metadata 就一定生效吗？**

答：不能。目标流程要求 Pod 模板标签，且需确认组件、admission 与新 Pod 的实际注入，不能只看 Deployment 顶层标签。

**问：把旧端点的 insecure 改为 false，是否完成 TLS 升级？**

答：没有。对方必须提供对应 TLS 协议、端口和证书；配置开关不能替服务端创造一个新接口。

**问：Agent 配置正确，原来正在运行的 JVM 会自动加载吗？**

答：不能默认会。按该启动方式通常要在受控重启后加载，应核对真实启动参数、日志和上报，而不是只看磁盘文件。

## 8. 参考资料

- [OpenTelemetry Collector 配置](https://opentelemetry.io/docs/collector/configuration/)
- [OpenTelemetry Collector Resiliency](https://opentelemetry.io/docs/collector/resiliency/)
