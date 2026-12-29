---
title: "外部凭据 CSI 挂载与 Secret 同步"
sidebar_label: "12. 外部凭据 CSI 挂载与 Secret 同步"
sidebar_position: 12
description: "沿一次 Pod 启动追踪外部凭据的身份、节点挂载、可选同步和轮换，解释缩容到零、重新调度与应用重载的不同结果。"
tags: [Kubernetes, CSI, Secret, KMS, 凭据轮换]
---

# 外部凭据 CSI 挂载与 Secret 同步

同一个数据库，订单服务能读到密码，夜间对账任务却报 `secret "orders-db-copy" not found`。白天重试又正常。如果这份 Secret 由订单 Pod 的 CSI 挂载顺带生成，问题可能与数据库本身无关：**最后一个挂载者在晚上缩容到了零。**

## 1. 先找出负责取值的进程

这里的外部凭据指保存在集群外的密码、令牌或证书。Secrets Store CSI Driver 是额外安装的驱动，借用 Kubernetes 的卷接口交付文件。它既不是给 etcd 加密的 KMS 插件，也不是分配云盘的 StorageClass。

| 交付路径 | 谁访问外部服务 | 没有业务 Pod 时 | 代价 |
|---|---|---|---|
| 应用调用 SDK | 业务进程 | 没有该进程发起的请求 | 应用要处理身份、缓存和重试 |
| ESO 等独立同步控制器 | 控制器按配置使用授权身份 | 可独立维护目标 Secret | 多一份 API 对象和相应读写权限 |
| 仅 CSI 内联挂载 | 节点驱动调用对应的 Provider | 没有该 Pod 的挂载 | 依赖目标节点上的驱动、提供者与取值路径 |
| CSI 挂载并同步 | 同上，另将挂载内容映射为 Secret | 同步副本依赖挂载者生命周期 | 兼容旧应用，但又增加一份敏感数据 |

普通 Secret 卷的源头是 Kubernetes API 对象，见 [原生 Secret 卷](./04-Secret.md)。直接挂载时没有对应 Secret 也可能完全正常。反过来，仅给 etcd 开启[静态加密](./02-配置与密文管理.md)，不会替应用从外部服务下载密码。

## 2. 从 Pod 分配节点到第一次打开文件

```mermaid
flowchart TD
    A["Pod 被分配到节点"] --> B["kubelet 请求 NodePublishVolume"]
    B --> C["节点上的 Secrets Store CSI Driver"]
    C --> D["同命名空间的 SecretProviderClass"]
    D --> E["Provider 根据配置取得授权身份"]
    E --> F["外部凭据服务返回选定版本"]
    F --> G["驱动发布只读挂载"]
    G --> H["容器启动后按路径读取"]
    G -. "可选同步" .-> J["Kubernetes Secret"]
    J --> K["其他工作负载引用"]
```

1. kubelet 根据 `driver` 找到注册在本机的 CSI 服务。内联卷随 Pod 描述，不需要预先申请 PVC；集群里有 `CSIDriver` 对象，不等于这台节点注册成功。
2. 驱动按 `volumeAttributes.secretProviderClass` 查找同命名空间的声明，经 gRPC 调用 Provider（提供者插件）。声明描述“取哪个对象”，不会自动授予读取权限。
3. 提供者按实际配置使用工作负载身份、组件身份或其他受支持的身份。若走工作负载联邦，先检查令牌受众和信任主体，再查得到的角色有没有目标资源读权限。应用能访问 Kubernetes API，不能证明插件能访问外部服务。
4. 驱动准备文件和挂载，容器才能使用对应路径。上游在 Linux 上通常使用 tmpfs。文件没有成为 API Secret，不等于节点特权进程读不到，也不能忽略交换空间、日志与应用自行复制的副本。

可对照[节点组件分工](https://secrets-store-csi-driver.sigs.k8s.io/concepts)和 [CSI 控制器与节点接口](../interfaces/04-容器存储接口-CSI.md)。排查首次挂载失败时优先看目标节点，盲目重建 PVC 不在这条路径上。

## 3. 从四个名字读懂映射

以 [ACK 提供者示例](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/security-and-compliance/use-csi-secrets-store-provider-alibabacloud-to-import-alibaba-cloud-kms-service-credentials)为例。假设 `demo` 命名空间、`orders-reader` 身份、驱动和提供者均已配置，远端的 `orders-db` 是一个完整的 JSON 文档。下例不含凭据，也不替你创建授权。只要文件时，删去整个 `secretObjects` 段即可。

```yaml
apiVersion: secrets-store.csi.x-k8s.io/v1
kind: SecretProviderClass
metadata:
  name: orders-files
  namespace: demo
spec:
  provider: alibabacloud
  parameters:
    objects: |
      - objectName: orders-db
        objectType: kms
        objectAlias: credentials.json
  secretObjects:
    - secretName: orders-db-copy
      type: Opaque
      data:
        - objectName: credentials.json
          key: db.json
```

对应 Pod 的 `spec` 片段：

```yaml
spec:
  serviceAccountName: orders-reader
  containers:
    - name: orders
      image: registry.example.com/orders:1.0
      volumeMounts:
        - name: credentials
          mountPath: /run/orders/db
          readOnly: true
  volumes:
    - name: credentials
      csi:
        driver: secrets-store.csi.k8s.io
        readOnly: true
        volumeAttributes:
          secretProviderClass: orders-files
```

| 检查位置 | 本例对应的名字 | 写错后先看哪里 |
|---|---|---|
| Pod 引用的声明 | `orders-files` | Pod 所在命名空间能否找到该资源 |
| 提供者查询的对象 | `orders-db` | 实际调用身份、地域与对象选择 |
| 容器读取的文件 | `/run/orders/db/credentials.json` | 应用打开的是否为别名对应路径 |
| 可选同步目标 | Secret `orders-db-copy` 的键 `db.json` | `data[].objectName` 应匹配挂载内容的名字，此处是别名 |

同名的 `objectName` 在两个位置指代不同东西。例子里复制的是整份 JSON，不会因为目标键改名而自动提取密码字段。`parameters.objects` 里的语法由提供者定义，迁移时不能只换 `provider` 字符串。

## 4. 为什么定时任务到晚上才失败

[上游同步说明](https://secrets-store-csi-driver.sigs.k8s.io/topics/sync-as-kubernetes-secret)给出了一个重要前提：启用同步功能并授权后，还得有实际挂载者。只创建 `SecretProviderClass` 不会提前生成目标。

| 时间（推演） | 发生的事 | 能观察到什么 |
|---|---|---|
| 09:00 | 订单 Pod 首次成功挂载 | 完成同步后出现 `orders-db-copy` |
| 20:00 | 订单服务缩到零，最后一个挂载 Pod 被删除 | 关联的同步 Secret 随后被清理，远端对象仍在 |
| 23:00 | 对账 Job 只用 `secretKeyRef` 引用了副本 | 必需的 Secret 不存在，业务进程尚未启动 |
| 次日 09:00 | 订单 Pod 重新挂载 | 副本可能重新出现，不能据此否认昨夜故障 |

依赖方向应当反过来设计：对账任务自己挂载所需外部卷，或让[独立同步控制器](../../../automation/secrets-policy/sops-external-secrets/08-ExternalSecret映射模板与刷新.md)维护它依赖的 Secret。若两者并用，分别指定目标名和所有者，不让两个控制器同时写同一份数据。也不要让驱动自身启动所需的凭据依赖它首次成功挂载后才生成的副本。

## 5. 新建 Pod 可以读到新值，老 Pod 为什么没变

挂载时取一次和运行中自动刷新是两项能力。按[上游轮换说明](https://secrets-store-csi-driver.sigs.k8s.io/topics/secret-auto-rotation)，从驱动 v1.6.0 起使用 CSI 的重新发布机制。该版本号指 **Secrets Store CSI Driver**，不是 Kubernetes 或云提供者的版本。

- `CSIDriver.spec.requiresRepublish: true` 让 kubelet 周期性再次调用 `NodePublishVolume`。这不等于启用轮换，驱动还要打开 `--enable-secret-rotation=true`，提供者也必须支持相应行为。上游将此能力标为 Alpha，发行包可能有不同默认值。
- `--rotation-poll-interval` 在这条路径上控制两次轮换之间的最短缓存时间。假设设为两分钟，第一次发布后第 100 秒收到重发布请求，可能仍未到期；下次请求到第 155 秒才来，检查就不会恰好发生在第 120 秒。外部限流、失败重试还会推迟成功时间。
- 如果声明固定指向一个历史版本，反复获取也可能始终得到同一个值。确认提供者究竟跟踪当前版本还是指定版本。轮换成功后，文件使用方仍要重新打开；环境变量使用方仍需替换进程。

### 5.1 按节点和 Pod 对照证据

以下命令只查询集群状态。示例假定有对应的资源读取权限。命名空间里对象多时，先缩小到故障工作负载和时间段，事件及对象标识也应在受控环境查看。

```bash
kubectl -n demo get pods -o wide
kubectl get csidriver secrets-store.csi.k8s.io -o jsonpath='{.spec.requiresRepublish}{"\n"}'
kubectl get csinode worker-a -o jsonpath='{.spec.drivers[*].name}{"\n"}'
kubectl -n demo get secretproviderclass orders-files -o jsonpath='{.spec.provider}{"\n"}'
kubectl -n demo get secretproviderclasspodstatuses -o custom-columns='POD:.status.podName,CLASS:.status.secretProviderClassName,MOUNTED:.status.mounted,VERSIONS:.status.objects[*].version'
kubectl -n demo get events --field-selector involvedObject.name=orders-0 --sort-by=.metadata.creationTimestamp
```

将 `worker-a` 和 `orders-0` 换成实际节点和 Pod。示意输出把提供者版本简写为 V41、V42，真实标识可能不具备大小顺序：

```text
POD        CLASS          MOUNTED   VERSIONS
orders-0   orders-files   true      V41
orders-1   orders-files   true      V42
```

这张表仅说明驱动报告了什么。多个外部对象要按对象 ID 对应版本，不能单凭列表位置比较。没有状态对象时先看资源是否安装、有无查询权限、首次发布是否成功，不能直接判成远端对象被删。

| 观察结果 | 下一步验证 |
|---|---|
| 故障集中在新节点，事件提示未注册 | 节点上驱动 Pod 是否调度成功、注册套接字和 `CSINode` 是否正常，再看提供者进程 |
| 已找到驱动，但取值返回拒绝 | 对齐请求 ID 与实际调用主体，区分身份交换失败和外部对象未授权 |
| 新 Pod 为 V42，旧 Pod 为 V41 | 核对驱动版本、轮换开关、重发布时刻和版本选择，不先怀疑应用缓存 |
| 都为 V42，只有同步目标缺失 | 查同步功能、别名、目标写权限、所有者冲突和挂载者生命周期 |
| 都为 V42，业务仍使用旧账号 | 看应用是否重新解析、是否用了 `subPath` 或环境变量，以及新物理连接来自哪一代池 |

## 6. 理解检查与答案

**问：只挂载文件，是否还要控制谁能创建 Pod？** 要。能在命名空间创建 Pod 并选择高权限身份或引用高权限声明的人，可能间接读取外部数据。限制声明的修改、Pod 可使用的身份和提供者的远端授权范围；只限制读取 Kubernetes Secret 不够。

**问：撤销外部读取权限，能保证现有进程立即失去数据库访问吗？** 不能。后续取值可能失败，已经交付的文件、进程缓存、同步副本和已认证会话仍要分别处理。接着读[数据库连接池的轮换与撤销](../../../automation/secrets-policy/sops-external-secrets/09-Kubernetes工作负载轮换与一致性.md)。
