---
title: "StatefulSet"
sidebar_label: "03. StatefulSet"
sidebar_position: 3
description: "StatefulSet 是 Kubernetes 中用于管理有状态应用的控制器，提供稳定的网络标识、持久化存储和有序部署等特性，适用于数据库、消息队列等需要状态保持的应用场景。"
tags: [Kubernetes, 控制器, 学习路线]
---

# StatefulSet

> StatefulSet 控制器为 Kubernetes 有状态应用提供了稳定标识、持久存储和有序部署，是数据库、消息队列等关键服务高可用的基础保障。

StatefulSet 是 Kubernetes 中专门用于管理有状态应用的控制器。与 Deployment 和 ReplicaSet 为无状态服务设计不同，StatefulSet 为 Pod 提供唯一标识，并保证部署和扩缩容的有序性。

## 1. 应用场景 {/* #应用场景 */}

StatefulSet 主要解决有状态服务的问题，其典型应用场景包括：

- **稳定的持久化存储**：Pod 重新调度后仍能访问相同的持久化数据，基于 PVC 实现
- **稳定的网络标识**：Pod 重新调度后 PodName 和 HostName 保持不变，基于 Headless Service 实现
- **有序部署和扩展**：默认 OrderedReady 按序数创建，先前副本满足运行和就绪条件才继续；Parallel 对扩缩容放宽等待。
- **有序收缩和删除**：按照从 N-1 到 0 的顺序进行
- **有序滚动更新**：支持分段更新和金丝雀发布

## 2. 核心组件 {/* #核心组件 */}

StatefulSet 由以下几个关键部分组成：

- **Headless Service**：用于定义网络标识的 DNS 域
- **volumeClaimTemplates**：用于创建 PersistentVolumes 的模板
- **StatefulSet 规约**：定义具体应用的配置

## 3. DNS 命名规则 {/* #dns-命名规则 */}

StatefulSet 中每个 Pod 的 DNS 格式如下，便于集群内服务发现和通信：

```text
<statefulSetName>-<ordinal>.<serviceName>.<namespace>.svc.cluster.local
```

其中：

- `statefulSetName`：StatefulSet 的名称
- `ordinal`：Pod 序号，默认从 0 开始，支持时可由 `spec.ordinals.start` 指定起点
- `serviceName`：Headless Service 的名称
- `namespace`：所在的命名空间
- `cluster.local`：集群域名

## 4. 适用条件 {/* #适用条件 */}

StatefulSet 适用于具有以下一个或多个需求的应用：

- 稳定且唯一的网络标识
- 稳定的持久化存储
- 有序的部署和扩缩容
- 有序的删除和终止
- 有序的自动滚动更新

如果应用不需要稳定的标识符或有序部署，建议使用 Deployment 或 ReplicaSet。

## 5. 使用限制 {/* #使用限制 */}

- 给定 Pod 的存储必须由 PersistentVolume Provisioner 根据 storage class 配置，或由管理员预先配置
- 默认保留由模板创建的 PVC；如果设置删除策略，缩容或删除控制器可能连带删除 PVC，底层卷的命运还要看 PV 回收策略。
- StatefulSet 需要 Headless Service 来管理 Pod 的网络身份
- 不建议将 `pod.Spec.TerminationGracePeriodSeconds` 设置为 0，这样做不安全

## 6. 基础示例 {/* #基础示例 */}

以下 YAML 示例展示了一个典型的 nginx StatefulSet 配置方式：

```yaml
apiVersion: v1
kind: Service
metadata:
  name: nginx
  labels:
    app: nginx
spec:
  ports:
  - port: 80
    name: web
  clusterIP: None
  selector:
    app: nginx
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: web
spec:
  serviceName: "nginx"
  replicas: 3
  selector:
    matchLabels:
      app: nginx
  template:
    metadata:
      labels:
        app: nginx
    spec:
      terminationGracePeriodSeconds: 10
      containers:
      - name: nginx
        image: nginx:1.20
        ports:
        - containerPort: 80
          name: web
        volumeMounts:
        - name: www
          mountPath: /usr/share/nginx/html
  volumeClaimTemplates:
  - metadata:
      name: www
    spec:
      accessModes: [ "ReadWriteOnce" ]
      storageClassName: "fast-ssd"
      resources:
        requests:
          storage: 1Gi
```

## 7. Pod 身份管理 {/* #pod-身份管理 */}

StatefulSet 通过序数和 DNS 规则为每个 Pod 提供唯一身份，便于服务发现和数据隔离。

### 7.1 序数标识 {/* #序数标识 */}

默认从 0 开始时，N 个副本对应 0 到 N−1。若指定起点为 5，三个副本就是 5、6、7；按主机名生成同伴列表的程序也要认识这个起点。

### 7.2 稳定的网络标识 {/* #稳定的网络标识 */}

每个 Pod 的主机名遵循 `$(statefulset 名称)-$(序数)` 的模式。上述示例将创建名为 `web-0`、`web-1`、`web-2` 的 Pod。

DNS 解析示例：

| 集群域 | Service | StatefulSet | Pod DNS | Pod 主机名 |
|--------|---------|-------------|---------|-----------|
| cluster.local | default/nginx | default/web | `web-{0..N-1}.nginx.default.svc.cluster.local` | `web-{0..N-1}` |

#### 7.2.1 为什么第一台在等同伴，第二台却一直不出现

假设 StatefulSet `db` 期望启动三个副本，`spec.serviceName: db-peer` 指向同一命名空间的无头 Service。程序必须发现至少两位成员才能通过就绪检查。下面三种“找不到同伴”发生的位置不同：

| 当前看到的对象 | 原因候选 | 改 DNS 能否解决 |
|---|---|---|
| 只有 db-0，且未就绪 | 默认 OrderedReady 要等第一个就绪才创建后续副本；进程却在等还不存在的成员 | 不能。尚未创建的 Pod 没有地址可以发布 |
| 三个 Pod 都有地址，却都未就绪 | 成员发现依赖就绪地址，就绪又依赖成员发现 | 检查专用发现服务能否在就绪前发布地址 |
| Pod 和对应端点都有，某个解析器仍返回不存在 | 提前查询造成的负缓存，或该副本的视图尚未同步 | 比较不同层的应答与时间，再决定是否调整客户端重试 |

```bash
kubectl -n data get sts db -o custom-columns='POLICY:.spec.podManagementPolicy,DOMAIN:.spec.serviceName,WANT:.spec.replicas,READY:.status.readyReplicas'
kubectl -n data get pods -o wide
kubectl -n data get svc db-peer -o jsonpath='{.spec.clusterIP}{" "}{.spec.publishNotReadyAddresses}'
kubectl -n data get endpointslice -l kubernetes.io/service-name=db-peer -o yaml
```

若协议允许并发引导，可在设计时采用 Parallel，并用单独的发现 Service 暴露同伴地址。若协议要求先初始化种子成员，就要调整首个成员的引导条件，不能用并行创建代替协议。`publishNotReadyAddresses: true` 只处理已有端点的发布；不要把这个发现入口直接给业务读写，客户端入口应按实际就绪和角色选后端。

**稳定名字意味着什么？** [StatefulSet](https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/) 给副本稳定的身份，例如 `db-1.db-peer.data.svc.cluster.local`，并不承诺重建后 IP 不变。需要快速发现成员变化时，可评估使用 API 监听并处理重连和权限，或为 DNS 查询设计有上限的退避。参见[无头服务与 SRV](../../../networking/kubernetes/service-routing/02-Service.md)和[负缓存时间线](../../../networking/kubernetes/service-routing/11-CoreDNS与节点本地缓存.md)。

### 7.3 稳定存储 {/* #稳定存储 */}

假设卷模板名为 www，控制器名为 web，第 2 号 Pod 的声明名为 `www-web-2`。控制器按序号创建 PVC，再由卷绑定与供给机制匹配或创建 PV。替换 web-2 时 Pod UID 会变；原 PVC 仍在且新节点满足卷拓扑、挂载条件时才能接回原数据。

### 7.4 缩容后再扩回，原来的数据还在吗

沿两次独立的决定来看：StatefulSet 控制器决定是否为 PVC 设置相应的所有者引用以便回收，PVC 真被删除后才轮到 PV 的回收策略。

```bash
kubectl get sts web -o jsonpath='{.spec.persistentVolumeClaimRetentionPolicy}{"\n"}'
kubectl get pvc www-web-2 -o jsonpath='{.metadata.uid}{" "}{.spec.volumeName}{"\n"}'
kubectl get pv -o custom-columns='NAME:.metadata.name,CLAIM:.spec.claimRef.name,NS:.spec.claimRef.namespace,RECLAIM:.spec.persistentVolumeReclaimPolicy'
```

| 对 web-2 的动作 | 看哪个条件 | 可能的结果 |
|---|---|---|
| 同序号 Pod 因故障重建 | 原 PVC 是否完整、旧挂载是否释放 | 不因普通重建触发缩容删除 |
| 3 缩到 2 | `whenScaled`，默认 Retain | 若为 Delete，该序号的模板 PVC 会进入回收流程 |
| 删除整个 StatefulSet | `whenDeleted`，默认 Retain | 若为 Delete，检查关联 PVC 与级联删除行为 |

**问题：** 当 `whenScaled=Delete`、PV 策略为 Retain，重新扩到 3 会自动读回旧数据吗？

**答案：** 不保证。旧 PVC 已删时，同名新 PVC 的 UID 不同。旧 PV 即使保有数据，也可能仍是 Released 并保留旧绑定信息。先确认卷与数据身份，再决定恢复方式；若 PV 策略也是 Delete，后端盘还有被删除的风险。[PVC 保留策略](https://kubernetes.io/docs/reference/kubernetes-api/apps/stateful-set-v1/)只管模板创建的声明，不会为应用创建备份。

## 8. 部署和扩缩容保证 {/* #部署和扩缩容保证 */}

下面以默认的 OrderedReady 策略、从 0 开始的序号和正常扩缩容为例。直接删除控制器不保证所有 Pod 都按缩容顺序终止。

- **有序创建**：Pod 按 `{0..N-1}` 顺序创建和部署
- **有序删除**：Pod 按 `{N-1..0}` 逆序终止
- **扩容前提**：执行扩容前，所有前序 Pod 必须处于 Running 和 Ready 状态
- **缩容前提**：终止 Pod 前，所有后续 Pod 必须完全关闭

## 9. Pod 管理策略 {/* #pod-管理策略 */}

StatefulSet 支持两种 Pod 管理策略，适应不同业务场景。

### 9.1 OrderedReady（默认） {/* #orderedready默认 */}

按序启动和终止 Pod，确保前一个 Pod 就绪后再启动下一个。

### 9.2 Parallel {/* #parallel */}

Parallel 放宽扩缩容时对其他 Pod 就绪或终止的等待。它不会取消每个 Pod 的身份和卷，也不等同于把更新策略改成全量同时替换。

```yaml
spec:
  podManagementPolicy: "Parallel"
```

## 10. 更新策略 {/* #更新策略 */}

StatefulSet 支持多种更新策略，满足不同的升级需求。

### 10.1 OnDelete {/* #ondelete */}

手动删除 Pod 后才会重新创建新版本的 Pod。

```yaml
spec:
  updateStrategy:
    type: OnDelete
```

### 10.2 RollingUpdate（推荐） {/* #rollingupdate推荐 */}

自动滚动更新，按序数从大到小更新 Pod。

```yaml
spec:
  updateStrategy:
    type: RollingUpdate
    rollingUpdate:
      partition: 0
```

#### 10.2.1 分区更新 {/* #分区更新 */}

通过设置 `partition` 参数可以实现分段更新：

```yaml
spec:
  updateStrategy:
    type: RollingUpdate
    rollingUpdate:
      partition: 2  # 只更新序数 >= 2 的 Pod
```

### 10.3 三个副本都就绪，为什么只有一个使用新模板

沿用上例：序号 0、1、2 都运行旧模板，先将 partition 设为 2，再提交新模板。更新范围只有 web-2。检查控制器与每个 Pod 的修订标签：

```bash
kubectl get sts web -o custom-columns='CURRENT:.status.currentRevision,TARGET:.status.updateRevision,READY:.status.readyReplicas,UPDATED:.status.updatedReplicas'
kubectl get pod web-0 web-1 web-2 -L controller-revision-hash
```

```text
CURRENT  TARGET  READY  UPDATED
web-a    web-b   3      1
web-0 → web-a    web-1 → web-a    web-2 → web-b
```

修订号为示意。`READY=3` 与 `UPDATED=1` 同时成立，正是此次灰度目标。此时 web-1 即使被替换，控制器仍按分区保留旧模板。确认 web-2 能加入复制组、读写兼容且延迟正常后，才考虑把边界降到 1。

若新模板无法就绪，OrderedReady 可能一直等待出错副本。恢复旧模板后还要核查卡住的 Pod 是否实际被替换；需要人工介入时先确认仲裁、旧进程和卷状态，不能强删整组。见[分区更新教程](https://kubernetes.io/docs/tutorials/stateful-application/basic-stateful-set/)与[有序滚动更新的回退限制](https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/#forced-rollback)。

## 11. 实际操作示例 {/* #实际操作示例 */}

以下命令展示了 StatefulSet 的常用运维操作。

### 11.1 部署 StatefulSet {/* #部署-statefulset */}

```bash
# 创建 StatefulSet
kubectl apply -f web.yaml

# 查看 Service 和 StatefulSet
kubectl get service nginx
kubectl get statefulset web

# 查看自动创建的 PVC
kubectl get pvc

# 查看 Pod 状态
kubectl get pods -l app=nginx
```

### 11.2 基本运维操作 {/* #基本运维操作 */}

```bash
# 扩容到 5 个副本
kubectl scale statefulset web --replicas=5

# 缩容到 3 个副本
kubectl patch statefulset web -p '{"spec":{"replicas":3}}'

# 更新镜像
kubectl patch statefulset web --type='json' \
  -p='[{"op": "replace", "path": "/spec/template/spec/containers/0/image", "value":"nginx:1.21"}]'

# 对照第 7.4 节核对缩容影响，不把删卷当作常规运维步骤
kubectl get pvc www-web-0 www-web-1 www-web-2
```

### 11.3 DNS 验证 {/* #dns-验证 */}

在已有、获准诊断且带 DNS 工具的容器里，对比发现入口和单个成员；示例假定命名空间与域名如下。

```bash
dig nginx.default.svc.cluster.local. A
dig web-0.nginx.default.svc.cluster.local. A
```

第一条查询整个服务，第二条依赖稳定主机名与子域。两者都没有答案时，先核对实际的 `serviceName`、域名后缀和切片条件。

## 12. 高级示例：ZooKeeper 集群 {/* #高级示例zookeeper-集群 */}

以下 YAML 示例展示了生产级 ZooKeeper StatefulSet 的配置方式：

```yaml
apiVersion: v1
kind: Service
metadata:
  name: zk-headless
  labels:
    app: zookeeper
spec:
  ports:
  - port: 2888
    name: server
  - port: 3888
    name: leader-election
  clusterIP: None
  selector:
    app: zookeeper
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: zk
spec:
  serviceName: zk-headless
  replicas: 3
  selector:
    matchLabels:
      app: zookeeper
  template:
    metadata:
      labels:
        app: zookeeper
    spec:
      affinity:
        podAntiAffinity:
          requiredDuringSchedulingIgnoredDuringExecution:
          - labelSelector:
              matchExpressions:
              - key: app
                operator: In
                values:
                - zookeeper
            topologyKey: kubernetes.io/hostname
      containers:
      - name: zookeeper
        image: zookeeper:3.7
        ports:
        - containerPort: 2181
          name: client
        - containerPort: 2888
          name: server
        - containerPort: 3888
          name: leader-election
        env:
        - name: ZK_REPLICAS
          value: "3"
        - name: ZK_HEAP_SIZE
          value: "1G"
        - name: ZK_CLIENT_PORT
          value: "2181"
        - name: ZK_SERVER_PORT
          value: "2888"
        - name: ZK_ELECTION_PORT
          value: "3888"
        readinessProbe:
          exec:
            command:
            - sh
            - -c
            - "echo ruok | nc localhost 2181 | grep imok"
          initialDelaySeconds: 10
          timeoutSeconds: 5
        livenessProbe:
          exec:
            command:
            - sh
            - -c
            - "echo ruok | nc localhost 2181 | grep imok"
          initialDelaySeconds: 10
          timeoutSeconds: 5
        volumeMounts:
        - name: datadir
          mountPath: /data
      securityContext:
        runAsUser: 1000
        fsGroup: 1000
  volumeClaimTemplates:
  - metadata:
      name: datadir
    spec:
      accessModes: [ "ReadWriteOnce" ]
      storageClassName: "fast-ssd"
      resources:
        requests:
          storage: 10Gi
```

## 13. 外部访问 {/* #外部访问 */}

对于需要从集群外部访问 StatefulSet 中特定 Pod 的场景，可以通过以下方式实现。

### 13.1 方法一：NodePort Service {/* #方法一nodeport-service */}

```bash
# 为特定 Pod 添加标签
kubectl label pod zk-0 instance=zk-0
kubectl label pod zk-1 instance=zk-1

# 暴露为 NodePort 服务
kubectl expose pod zk-0 --port=2181 --target-port=2181 \
  --name=zk-0-external --selector=instance=zk-0 --type=NodePort

kubectl expose pod zk-1 --port=2181 --target-port=2181 \
  --name=zk-1-external --selector=instance=zk-1 --type=NodePort
```

### 13.2 方法二：LoadBalancer Service {/* #方法二loadbalancer-service */}

```yaml
apiVersion: v1
kind: Service
metadata:
  name: zk-0-lb
spec:
  type: LoadBalancer
  ports:
  - port: 2181
    targetPort: 2181
  selector:
    statefulset.kubernetes.io/pod-name: zk-0
```

## 14. 最佳实践 {/* #最佳实践 */}

在生产环境中，建议遵循以下最佳实践以提升有状态服务的可靠性和可维护性。

- **资源配置**：合理设置 CPU 和内存资源限制
- **存储选择**：根据性能需求选择合适的 StorageClass
- **健康检查**：配置适当的 readiness 和 liveness 探针
- **反亲和性**：使用 Pod 反亲和性确保高可用性
- **监控告警**：配置完善的监控和告警机制
- **备份策略**：制定数据备份和恢复策略

## 15. 故障排查 {/* #故障排查 */}

常见问题及解决方案如下：

- **Pod 启动失败**：检查存储配置和资源限制
- **DNS 解析问题**：验证 Headless Service 配置
- **数据丢失**：确认 PVC 配置和存储类设置
- **更新卡住**：检查 Pod 反亲和性和资源可用性

## 16. 总结 {/* #总结 */}

StatefulSet 是 Kubernetes 管理有状态应用的核心控制器，提供稳定标识、持久存储和有序部署等能力。通过合理配置 Headless Service、PVC、Pod 管理策略和更新策略，可以高效支撑数据库、消息队列等关键业务场景。建议结合最佳实践和监控体系，持续优化有状态服务的高可用性和可维护性。

## 17. 参考资料 {/* #参考文献 */}

- [Kubernetes 官方文档 - StatefulSet](./03-StatefulSet.md)
- [有状态应用部署教程 - kubernetes.io](https://kubernetes.io/docs/tutorials/stateful-application/)
