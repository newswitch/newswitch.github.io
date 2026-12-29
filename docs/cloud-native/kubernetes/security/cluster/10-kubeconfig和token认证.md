---
title: "kubeconfig 与 Token：凭据插件、无人值守登录和自动续期"
sidebar_label: "10. exec 插件与 Token 轮换"
sidebar_position: 10
description: "跟踪 client-go 调用凭据插件、缓存与刷新令牌的过程，对照 Pod 内投射令牌和集群外自动化身份。"
tags: [Kubernetes, kubeconfig, Token, client-go, ServiceAccount]
---

# kubeconfig 与 Token：凭据插件、无人值守登录和自动续期

把开发机上能用的 kubeconfig 原封不动交给流水线，它可能连一次 API 请求都发不出去。原因是文件里保存的可能只是**如何取得凭据**，而不是一张已经能用的通行证。

## 1. 先分清谁提供凭据，谁校验凭据

| 场景 | 客户端从哪里拿材料 | 服务端如何理解 |
| --- | --- | --- |
| 本机使用客户端证书 | 读取证书和私钥或由插件提供 | 校验客户端证书，映射用户名和组 |
| 构建任务使用短时令牌 | exec 插件向身份系统取凭据，或由可信系统交付令牌文件 | 按集群启用的令牌认证方式验证 |
| 集群内控制器 | 客户端库读取挂载的 ServiceAccount 投射文件 | 核对签发方、有效期、受众和关联对象等条件 |

`kubeconfig` 是客户端配置，`exec` 是获取机制，Bearer 是随请求发送令牌的方式，RBAC 则判断已识别的主体是否可以做这件事。它们可以出现在同一次调用中。具体条目如何选中，先看[配置文件的合并和上下文](../../operations/access/04-kubeconfig与跨集群访问.md)。

## 2. 从 kubectl 到插件再回到 API Server

### 2.1 参数正确，为什么插件还是读不到输入

以下只是示意的用户项。`example-login` 代表受控发行的程序，并非 Kubernetes 内置命令。不要凭文件中的名字自行下载程序，也不要把真实密钥写进参数或环境示例。

```yaml
users:
  - name: east-reader
    user:
      exec:
        apiVersion: client.authentication.k8s.io/v1
        command: example-login
        args: ["credential", "--profile", "ci-reader"]
        interactiveMode: Never
        provideClusterInfo: false
```

1. 客户端需要认证材料时，在**运行 kubectl 的机器**启动插件。插件不会由 API Server 远程运行。
2. 客户端通过 `KUBERNETES_EXEC_INFO` 传入期望的 API 版本和可交互状态等信息。是否附加集群信息由 `provideClusterInfo` 控制。不要把整个变量写进日志。
3. 插件使用当前环境下允许的身份来源，在标准输出返回一份 [ExecCredential](https://kubernetes.io/docs/reference/config-api/client-authentication.v1/)。返回版本必须匹配约定；`status` 提供令牌或成对的客户端证书与私钥，可同时声明到期时间。诊断信息应脱敏并走标准错误流。
4. 客户端解析返回值，建立连接并使用凭据。API Server 收到的是认证材料，不是插件的名称和参数。

在 [v1 配置](https://kubernetes.io/docs/reference/config-api/kubeconfig.v1/)里 `interactiveMode` 是必填项。`Always` 表示插件必须拿到标准输入，没有时客户端不能正常启动它；`IfAvailable` 表示有则可用；`Never` 表示不向插件提供标准输入。**Never 不会把浏览器登录自动变成机器身份**，插件仍需要适合无人值守场景的可信凭据来源。

### 2.2 同一个错误应该交给谁检查

| 现象（示意） | 请求到哪一步 | 优先检查 |
| --- | --- | --- |
| `executable ... not found` | 本地启动失败 | 构建镜像、可执行路径、运行用户；不要只检查宿主机 |
| `interactive mode ... stdin` | 输入条件不满足 | 是否依赖人工登录；不要给后台任务伪造交互终端 |
| `decoding stdout` 或返回版本不匹配 | 插件输出不可用 | 插件和客户端版本、是否把欢迎语写入标准输出 |
| 插件报告上游会话过期 | 取凭据的上游拒绝 | 核对插件使用的身份源和会话，而不是给集群加 Role |
| API 返回 401 | 对端拒绝了本次认证材料 | 确认响应来自 API Server，再查期限、受众、签发者 |
| 服务端识别为 `ci-bot`，命名对象 get 返回 403 | 已经得到一个可识别主体 | 查实际组、命名空间、资源名和授权策略 |

## 3. 第一次成功，运行一段时间后才失败

### 3.1 两个有效期，至少两层缓存

假定上游登录会话能维持一小时，插件每次返回有效十五分钟的访问令牌。客户端 10:00 启动，10:16 和 11:02 分别发起新请求。

| 时间 | 长期运行的 client-go 进程 | 需要查的证据 |
| --- | --- | --- |
| 10:00 | 插件取到凭据并返回到期时间 10:15 | 记录时间、插件版本与身份，不记录返回体 |
| 10:16 | 需要凭据时发现缓存过期，可再次调用插件 | 检查是否实际发生刷新、身份是否改变 |
| 11:02 | 短令牌已过期，上游会话也已结束 | 即便能执行插件，仍可能无法重新取得令牌 |

按[客户端认证插件的缓存约定](https://kubernetes.io/docs/reference/access-authn-authz/authentication/)，返回 `expirationTimestamp` 时，过期、服务端 401 或进程退出都会影响复用；未返回时，不要指望客户端从令牌内容自行推算到期时间。进程内缓存与插件自己维护的登录会话不是同一份。连续执行两次 kubectl 会产生两个进程，也不证明上游登录了两次。

401 可促使客户端刷新材料，不能据此保证那次失败的业务请求已重放并成功。尤其是提交变更后响应不明，应先核对服务端对象和审计记录。403 也不是靠刷新令牌就能解决的通用信号。

### 3.2 Pod 里文件已经更新，进程为什么还在用旧令牌

在典型的[集群内访问](https://kubernetes.io/docs/tasks/run-application/access-api-from-pod/)路径上，kubelet 申请并更新投射卷里的文件。客户端要支持重新读取；启动时读一次并把字符串永久固定到请求头的程序，不会随文件更新而改变。

按以下顺序判断：Pod 模板是否选择预期 ServiceAccount → 是否挂载默认或显式投射卷 → 受众是否匹配目标服务 → 文件是否更新 → 客户端是否重新打开并读取 → 新请求是否被接受。用 `subPath` 挂载单文件不能依赖投射卷的自动更新。重启恰好重新读取了文件，不能证明轮换逻辑已修复。

### 3.3 想理解 TokenRequest，不需要先取一枚令牌

```bash
kubectl create token --help
kubectl -n shop auth can-i create serviceaccounts --subresource=token
kubectl -n shop get deployment atlas-chat -o jsonpath='{.spec.template.spec.serviceAccountName}{"\n"}'
```

第一条只读帮助；第二条自查一般的子资源创建权限，不展示令牌，也不能替代对某个特定账号的精确授权核对；第三条只看模板，空值还要检查实际 Pod 使用的默认账号。

[create token 参数](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_create/kubectl_create_token/)里的 `--duration` 是请求期限，实际期限由服务端决定；`--audience` 指定预期接收方，不授予该方的业务权限；对象绑定还会把有效性与指定对象关联。真正的签发操作会产生可用的敏感值。不要依赖默认账号的第一个 Secret，也不要为了查看界面创建长期集群管理员凭据。

## 4. 选择凭据时先问失效后怎么办

- 人员访问：优先使用可追溯到个人且允许重新登录的方式；本机工具和 Web 界面分别核对支持的登录流程。旧教程里的 [Dashboard](https://kubernetes.io/docs/tasks/access-application-cluster/web-ui-dashboard/) 不代表所有界面都采用同一流程，见[界面访问的权限边界](../../operations/access/10-Kubernetes-Dashboard.md)。
- 集群外自动化：任务有独立身份，明确插件从哪里取得短期材料、谁能更新它、会话到期如何停止和恢复。避免把个人登录目录当成 CI 缓存。
- 集群内程序：只为需要访问 API 的程序提供对应令牌；访问另一个服务时，按接收方分开设置受众。见[ServiceAccount 的投射、绑定与验证](../identity/02-ServiceAccount.md)。

**自检**：插件正常结束，API 却收到另一个账号的请求，应该先看什么？先确认最终选中的是哪个用户项，再检查插件实际使用的账号来源、共享登录缓存和服务端身份映射；最后用[身份及权限自查](../../commands/06-kubectl权限指标等待与原始API.md)验证。插件返回成功不代表取到了预期身份。
