---
title: "Pod Hook"
sidebar_label: "07. Pod Hook"
sidebar_position: 7
description: "详细介绍 Kubernetes Pod Hook（钩子）的工作原理、类型配置和调试方法，包括 postStart 和 preStop 生命周期事件的使用场景和最佳实践。"
tags: [Kubernetes, Pod, 学习路线]
---

# Pod Hook

Pod 中有两个容器，给其中一个配了 `preStop`，另一个会不会等它执行完再退出？先看字段在哪一层：名字叫 Pod Hook，配置实际属于每个容器的 `lifecycle`。普通容器之间没有靠这个字段建立的关停顺序。

## 1. Pod Hook 生命周期管理与最佳实践 {/* #pod-hook-生命周期管理与最佳实践 */}

Pod Hook（钩子，Lifecycle Hook）是 Kubernetes 容器生命周期管理的重要机制，由 kubelet 负责执行。
Hook 在容器启动后或终止前运行，为容器提供了在关键时刻执行自定义逻辑的能力。

## 2. Hook 类型 {/* #hook-类型 */}

先区分触发点和执行方式。`postStart`、`preStop` 是触发点，下面的 `exec`、`httpGet` 和 `sleep` 是不同的处理动作。一次回调只选一种动作。

### 2.1 Exec Hook {/* #exec-hook */}

Exec Hook 用于在容器内执行命令或脚本，常用于初始化或清理操作。

```yaml
lifecycle:
  postStart:
    exec:
      command: ["/bin/sh", "-c", "echo 'Container started' > /tmp/started"]
```

### 2.2 HTTP Hook {/* #http-hook */}

HTTP Hook 用于向指定端点发送 HTTP 请求，适合与外部服务集成或通知。

```yaml
lifecycle:
  preStop:
    httpGet:
      path: /shutdown
      port: 8080
      scheme: HTTP
```

发请求的是 kubelet，默认连接 Pod IP。程序若只绑定容器内的回环地址，容器内访问成功也不能证明这个回调可达。示例要求服务真的实现 `/shutdown`；不要将关停路径当作普通健康检查，更不能把它直接暴露到公共入口。

### 2.3 Sleep 处理器

若唯一需要的动作是等待，支持该字段的集群可直接让 kubelet 等待，不依赖镜像内的 shell 或 `sleep` 二进制。用 `kubectl explain pod.spec.containers.lifecycle.preStop.sleep` 核对服务端字段，混合版本还需核对节点支持。等待不会主动发出服务注销请求，也不知道连接是否已排空。

## 3. 生命周期事件 {/* #生命周期事件 */}

Pod Hook 包含两个关键事件，分别在容器启动和终止时触发。

### 3.1 PostStart Hook {/* #poststart-hook */}

- **触发时机**：容器创建后立即执行
- **执行方式**：不保证先于 ENTRYPOINT，主程序可能已经开始读文件
- **阻塞行为**：Kubernetes 会等待 postStart 完成后才将容器状态设置为 RUNNING
- **使用场景**：初始化配置、注册服务、预热缓存等

### 3.2 PreStop Hook {/* #prestop-hook */}

- **触发时机**：kubelet 正常终止仍在运行的容器时，例如删除 Pod 或因存活探针失败而停止容器
- **执行方式**：同步阻塞调用
- **时间预算**：与停止信号后的进程退出共用终止宽限期；默认的 30 秒不是回调独占的超时
- **使用场景**：优雅关闭、清理资源、保存状态等

## 4. 配置示例 {/* #配置示例 */}

下面用同一个容器演示两个时间点。启动回调只写一个标记，主进程不依赖它。关停回调等待 5 秒，主进程收到 TERM 后还要模拟 8 秒收尾。

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: lifecycle-demo
spec:
  restartPolicy: Never
  terminationGracePeriodSeconds: 20
  containers:
    - name: server
      image: busybox:1.37
      command: ["sh", "-c"]
      args:
        - |
          trap 'echo "TERM received"; sleep 8; echo "flushed"; exit 0' TERM
          echo "main entered"
          while true; do sleep 1; done
      lifecycle:
        postStart:
          exec:
            command: ["sh", "-c", "date -u > /tmp/started"]
        preStop:
          sleep:
            seconds: 5
```

### 4.1 退出预算只有 20 秒时，两段清理来得及吗

假设进程已经安装好信号处理器，正常删除，运行时使用 TERM。下面是相对时间示意，不是固定的秒表：

```text
T+0s    kubelet 开始终止，先执行 preStop
T+5s    等待结束，向容器进程发停止信号
T+6s    shell 处理完短暂的 sleep，打印 TERM received
T+14s   打印 flushed，主进程退出
```

若把等待改成 15 秒，留给进程的时间不足 8 秒，就可能只有第一行退出日志。宽限期结束时仍未完成的 preStop 可能获得一次很短的额外宽限，不应拿它做正常预算。若进程早已自行退出，回调也不能补救。对照[终止和摘流](./10-Pod终止与EndpointSlice摘流.md)，重新计算入口仍可能送来新请求的重叠时间。

**能不能让程序依赖 `/tmp/started`？** 不能依赖这个回调先完成。把必需文件的准备放入[普通 Init](./03-Init容器.md)并使用共享卷，或让入口程序自己完成准备后再启动服务。

## 5. 重要注意事项 {/* #重要注意事项 */}

在使用 Pod Hook 时，需关注以下细节以确保稳定性和可维护性。

- **失败处理**：如果 postStart 或 preStop Hook 失败，容器将被终止
- **执行顺序**：postStart Hook 不保证在容器入口点之前执行
- **资源限制**：exec 在容器中运行，受容器资源约束；HTTP 和 Sleep 由 kubelet 处理
- **网络访问**：HTTP Hook 需要确保网络连通性

## 6. 调试 Hook {/* #调试-hook */}

Hook 的执行日志不会直接暴露在 Pod 事件中，调试时可参考以下方法。

### 6.1 查看 Pod 事件 {/* #查看-pod-事件 */}

建议首先通过 `kubectl describe pod` 命令查看 Pod 的事件（Events）信息。
虽然 Hook 的详细输出不会直接显示在事件中，但可以通过事件了解 Hook 是否被触发以及是否有失败记录。

```bash
kubectl describe pod <pod-name>
```

### 6.2 常见错误事件 {/* #常见错误事件 */}

- `FailedPostStartHook`：postStart Hook 执行失败
- `FailedPreStopHook`：preStop Hook 执行失败

### 6.3 调试技巧 {/* #调试技巧 */}

- 在 Hook 中添加日志输出到文件
- 使用简单的测试命令验证 Hook 逻辑
- 检查容器的网络和权限配置

## 7. 最佳实践 {/* #最佳实践 */}

为了提升 Pod Hook 的可靠性和可维护性，建议遵循以下最佳实践：

- 保持 Hook 逻辑简单可靠，避免复杂操作
- 确保 Hook 可以安全地重复执行（幂等性）
- 为清理请求设置应用层超时，预留停止信号后的退出时间
- 在 Hook 中添加适当的错误处理逻辑
- 充分测试 Hook 在各种场景下的行为

## 8. 总结 {/* #总结 */}

Pod Hook 是 Kubernetes 容器生命周期管理的关键机制，
通过 postStart 和 preStop 事件，开发者可实现容器的优雅启动与终止，提升系统的自动化和稳定性。
合理配置和调试 Hook，有助于构建高可用、易维护的云原生应用。

## 9. 参考资料 {/* #参考文献 */}

- [Attach Handlers to Container Lifecycle Events - kubernetes.io](https://kubernetes.io/docs/tasks/configure-pod-container/attach-handler-lifecycle-event/)
- [Container Lifecycle Hooks - kubernetes.io](https://kubernetes.io/docs/concepts/containers/container-lifecycle-hooks/)
- [Pod Lifecycle - kubernetes.io](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/)
