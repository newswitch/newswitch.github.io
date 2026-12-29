---
title: "Volume"
sidebar_label: "06. Volume"
sidebar_position: 6
description: "本文详细介绍 Kubernetes Volume 的概念、类型和使用方法，包括各种存储卷类型的配置示例、挂载传播、subPath 等高级特性，以及最佳实践和使用场景。"
tags: [Kubernetes, 存储, 学习路线]
---

# Volume

> Kubernetes Volume（卷）为容器提供持久化和共享存储能力，是实现数据持久化、配置注入和多容器协作的核心机制。合理选择和使用卷类型，是保障应用高可用与数据安全的关键。

## 1. 概述 {/* #概述 */}

在容器化环境下，文件默认存储于临时磁盘，这会带来如下挑战：

1. **容器崩溃时文件丢失**：当容器崩溃并被 kubelet 重启时，容器内的文件会丢失，因为容器会以全新状态启动。
2. **Pod 内多容器文件共享**：同一 Pod 内的多个容器需要共享文件时，临时存储无法满足需求。

为了解决这些问题，Kubernetes 引入了 Volume（卷）的概念。虽然 Docker 也有 [volume](https://docs.docker.com/storage/volumes/)（卷），但其管理和生命周期与 Kubernetes 有所不同。`emptyDir` 等临时卷通常与 Pod 生命周期关联；通过 PVC 使用的持久存储可以超出 Pod 生命周期，是否保留还取决于 PVC/PV、回收策略和存储后端。

卷本质上是一个目录，可能包含数据，Pod 内的容器可以访问。卷的实现方式、底层介质和内容取决于具体类型。要在 Pod 中使用卷，需要在 `spec.volumes` 字段声明卷，并在 `spec.containers[].volumeMounts` 字段指定挂载路径。

容器进程看到的文件系统由镜像和挂载的卷组成。每个容器需独立声明自己使用的挂载；Pod 声明了卷，不表示所有容器自动都能访问。挂载还可能遮住镜像路径原有内容，`subPath` 与嵌套目录关系需要单独设计。

## 2. 卷的类型 {/* #卷的类型 */}

应把 Kubernetes API 中的卷入口与实际存储产品分开理解：

- **临时数据与配置**：`emptyDir`、`configMap`、`downwardAPI`、`secret`、`projected`，用途和更新语义不同。
- **持久存储引用**：Pod 的 `persistentVolumeClaim` 引用 PVC，PVC 绑定 PV；底层可由 CSI 驱动动态供给，也可静态配置。
- **节点或协议入口**：如 `hostPath`、NFS；`local` 通过 PV 表达节点本地存储约束，不能把所有 PV 字段直接当作 Pod inline 字段。
- **CSI**：持久卷通常走 PVC/PV；Pod inline `csi` 只适用于支持相应临时卷能力的驱动，不是任意持久盘的通用写法。

**版本边界**：in-tree `glusterfs` 在 Kubernetes 1.26 移除，in-tree `cephfs/rbd` 在 1.31 移除；这些旧 YAML 不能在新集群直接使用。Ceph 通常通过 Ceph CSI 接入。旧云盘驱动也已陆续移除或转向对应 CSI 迁移路径，不能把旧名称列成当前原生支持清单。存量 GlusterFS 的接入和迁移需核对实际维护中的适配方案，不能假设有同等自动迁移。详情见[官方卷类型与移除列表](https://kubernetes.io/docs/reference/storage/volume-types/)。

## 3. 常用卷类型详解 {/* #常用卷类型详解 */}

在实际应用中，以下几类卷最为常见。下面分别介绍其原理、适用场景及配置示例。

### 3.1 emptyDir {/* #emptydir */}

`emptyDir` 卷在 Pod 分配到节点时创建，Pod 运行期间一直存在。最初为空。只有在 `volumeMounts` 中挂入该卷的容器，才能从相应路径访问；能否写入还由只读标志、文件权限等决定。Pod 从节点移除后，不能依赖这个卷恢复数据。

**应用场景**：

- 临时缓存空间（如磁盘排序）
- 崩溃恢复检查点
- 多容器间数据共享

**注意**：同一 Pod 内容器崩溃重启，卷通常仍在，但进程缓冲中尚未写出的数据仍可能丢失。同名新 Pod 换了 UID，就会得到新的卷。

**示例配置**：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: test-pd
spec:
  containers:
  - image: nginx:1.20
    name: test-container
    volumeMounts:
    - mountPath: /cache
      name: cache-volume
  volumes:
  - name: cache-volume
    emptyDir: {}
```

### 3.2 configMap {/* #configmap */}

`configMap` 卷用于将配置信息注入 Pod。ConfigMap 中的数据可作为文件挂载到容器，便于应用读取。

**示例配置**：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: configmap-pod
spec:
  containers:
  - name: test-container
    image: nginx:1.20
    volumeMounts:
    - name: config-volume
      mountPath: /etc/config
  volumes:
  - name: config-volume
    configMap:
      name: my-config
```

### 3.3 secret {/* #secret */}

`secret` 卷用于传递敏感信息（如密码、密钥）。Secret 数据以文件形式挂载，底层由 tmpfs（内存文件系统）支持，避免写入磁盘。

**重要提示**：需先在 Kubernetes API 创建 Secret 资源。

**示例配置**：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: secret-pod
spec:
  containers:
  - name: test-container
    image: nginx:1.20
    volumeMounts:
    - name: secret-volume
      mountPath: /etc/secrets
      readOnly: true
  volumes:
  - name: secret-volume
    secret:
      secretName: my-secret
```

### 3.4 persistentVolumeClaim {/* #persistentvolumeclaim */}

`persistentVolumeClaim`（PVC）卷用于将 [PersistentVolume](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) 挂载到容器，实现数据持久化。PVC 屏蔽了底层存储细节，便于跨平台迁移。

**示例配置**：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: pvc-pod
spec:
  containers:
  - name: test-container
    image: nginx:1.20
    volumeMounts:
    - mountPath: /data
      name: storage-volume
  volumes:
  - name: storage-volume
    persistentVolumeClaim:
      claimName: my-pvc
```

### 3.5 hostPath {/* #hostpath */}

`hostPath` 卷将主机节点的文件或目录挂载到 Pod。适用于需要直接访问主机资源的场景，但存在安全风险。

**常见用途**：

- 访问主机 Docker 目录（如 `/var/lib/docker`）
- 运行 cAdvisor 监控（如挂载 `/sys`）

在 `hostPath` 卷中，可通过 `type` 字段指定挂载路径类型。下表对各类型进行说明：

| 值                   | 行为说明                                                                 |
|----------------------|--------------------------------------------------------------------------|
| 空字符串（默认）     | 不做检查，直接挂载                                                      |
| DirectoryOrCreate    | 路径不存在则创建空目录，权限 0755                                       |
| Directory            | 路径必须为已存在目录                                                    |
| FileOrCreate         | 路径不存在则创建空文件，权限 0644                                       |
| File                 | 路径必须为已存在文件                                                    |
| Socket               | 路径必须为已存在 UNIX 套接字                                            |
| CharDevice           | 路径必须为已存在字符设备                                                |
| BlockDevice          | 路径必须为已存在块设备                                                  |

**注意事项**：

- 不同节点的主机文件不同，Pod 行为可能不一致
- 主机文件通常需 root 权限写入
- 建议仅在特权容器或必要场景下使用

**示例配置**：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: hostpath-pod
spec:
  containers:
  - image: nginx:1.20
    name: test-container
    volumeMounts:
    - mountPath: /test-pd
      name: test-volume
  volumes:
  - name: test-volume
    hostPath:
      path: /data
      type: Directory
```

### 3.6 nfs {/* #nfs */}

`nfs` 卷支持将 NFS（网络文件系统）共享挂载到 Pod，实现多 Pod 共享数据。NFS 卷内容不会因 Pod 删除而丢失。

**前提**：需先搭建 NFS 服务器。

**示例配置**：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: nfs-pod
spec:
  containers:
  - name: test-container
    image: nginx:1.20
    volumeMounts:
    - mountPath: /data
      name: nfs-volume
  volumes:
  - name: nfs-volume
    nfs:
      server: nfs-server.example.com
      path: /path/to/share
```

### 3.7 csi {/* #csi */}

CSI（Container Storage Interface）是容器存储接口标准。驱动支持的持久卷、临时卷、访问模式、快照和扩容能力不同，不能仅凭“实现了 CSI”就认为所有功能都可用。

下面是 inline 临时 CSI 卷的结构示意，`my-csi-driver` 和属性是占位值，不可直接部署。前提是驱动已安装并声明支持相应临时卷模式；持久卷应使用 PVC，而非照抄此例。

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: csi-pod
spec:
  containers:
  - name: test-container
    image: nginx:1.20
    volumeMounts:
    - mountPath: /data
      name: csi-volume
  volumes:
  - name: csi-volume
    csi:
      driver: my-csi-driver
      volumeAttributes:
        example-attribute: example-value
```

## 4. 使用 subPath {/* #使用-subpath */}

有时需在同一卷中为不同用途分配子目录。`volumeMounts.subPath` 属性可指定挂载卷的子路径。

以下为 LAMP 堆栈（Linux Apache MySQL PHP）示例，分别将 html 和 mysql 目录挂载到不同容器：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: my-lamp-site
spec:
  containers:
  - name: mysql
    image: mysql:8.0
    env:
    - name: MYSQL_ROOT_PASSWORD
      value: "rootpasswd"
    volumeMounts:
    - mountPath: /var/lib/mysql
      name: site-data
      subPath: mysql
  - name: php
    image: php:8.0-apache
    volumeMounts:
    - mountPath: /var/www/html
      name: site-data
      subPath: html
  volumes:
  - name: site-data
    persistentVolumeClaim:
      claimName: my-lamp-site-data
```

### 4.1 subPath 选的是目录，还是某一代文件

同一 PVC 给两个容器分别挂载 `mysql` 和 `html` 时，子目录里正常的文件写入仍能被访问；`subPath` 并不会给整块盘拍快照。特殊的是 ConfigMap、Secret 和 projected 卷：它们会替换投射版本，原来绑定的子路径不会自动改绑到新文件。

**问题：** 要把一个可轮换的凭证放进已有配置目录，又不想覆盖镜像内其他文件，应该怎么做？

**答案：** 把需要的键投射到单独目录，配置应用从新路径反复打开；若程序只能读固定路径，可在构建镜像时把该路径做成指向独立挂载目录中文件的链接，并确认程序支持跟随链接和重读。不能改程序时采用受控的副本替换。参见[卷与子路径](https://kubernetes.io/docs/concepts/storage/volumes/#using-subpath)和[配置发布的原子性](./05-ConfigMap热更新.md)。

## 5. 动态子路径 {/* #动态子路径 */}

Kubernetes 支持通过 `subPathExpr` 字段结合环境变量动态生成子路径，适用于按 Pod 名称等属性区分目录的场景。

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: pod-with-dynamic-subpath
spec:
  containers:
  - name: test-container
    image: nginx:1.20
    env:
    - name: POD_NAME
      valueFrom:
        fieldRef:
          fieldPath: metadata.name
    volumeMounts:
    - mountPath: /data
      name: storage-volume
      subPathExpr: $(POD_NAME)
  volumes:
  - name: storage-volume
    persistentVolumeClaim:
      claimName: my-storage
```

## 6. projected 卷 {/* #projected-卷 */}

`projected` 卷可将多种卷源（如 `secret`、`downwardAPI`、`configMap`、`serviceAccountToken`）合并挂载到同一目录，便于统一管理。

**示例配置**：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: projected-pod
spec:
  containers:
  - name: test-container
    image: busybox:1.35
    volumeMounts:
    - name: all-in-one
      mountPath: "/projected-volume"
      readOnly: true
  volumes:
  - name: all-in-one
    projected:
      sources:
      - secret:
          name: mysecret
          items:
          - key: username
            path: my-group/my-username
      - downwardAPI:
          items:
          - path: "labels"
            fieldRef:
              fieldPath: metadata.labels
      - configMap:
          name: myconfigmap
          items:
          - key: config
            path: my-group/my-config
```

### 6.1 同一目录不等于同一份快照

上例将三个来源放在不同相对路径：应用只需理解目录布局，不必自己连接 API。对应代价是配置、标签和凭证仍然各有生命周期。不要让两个来源争写同一路径，也不要把整个目录打进诊断日志。某个非可选键缺失时，要先从挂载事件查，容器可能还没开始执行。

假设应用把配置版本写在普通 ConfigMap 文件里，启动时还把同一值读入环境变量。发布新配置后会有三个时点：

1. API 上的 ConfigMap 已经变化；
2. kubelet 观察变化并更新投射内容，受同步周期和缓存方式影响；
3. 应用重新打开文件、解析成功并切换内存里的配置。

使用 `subPath` 只挂载其中一个文件，不会接收投射源的后续更新。环境变量也不会随文件一起改变。若长期持有旧文件描述符，即使路径下已经是新文件，进程仍可能读取旧内容。核对版本时用非敏感版本号，不要打印令牌。

**问题：** 容器 CPU 限额从 1 核原地改成 2 核，程序据此算出的线程数为什么没变？

**答案：** 先核对[运行中的容器资源](../../../cloud-native/kubernetes/pods-workloads/12-原地调整资源与生效验证.md)，再区分注入方式。通过 Downward API 卷暴露的相应资源字段可以更新，启动时注入的环境变量不变；即便文件更新，程序也要主动重算线程池。

[投射卷](https://kubernetes.io/docs/concepts/storage/projected-volumes/) · [Downward API](https://kubernetes.io/docs/concepts/workloads/pods/downward-api/) · [ConfigMap 更新](https://kubernetes.io/docs/concepts/configuration/configmap/)

### 6.2 为什么不能依赖两个来源的覆盖顺序

两个 ConfigMap 都有 `app.yaml`，一个是公共配置，另一个是环境差异。若都投射到 `app.yaml`，即使某个版本能创建卷，也不能认为两个 YAML 会自动合并。看 [v1.38.0 的 projected 卷实现](https://github.com/kubernetes/kubernetes/blob/v1.38.0/pkg/volume/projected/projected.go)，在通过校验后，kubelet 把不同来源的结果写进以相对路径为键的集合；同一个键再次赋值不会进行内容层合并。部分冲突还可能在准入或写入阶段就失败。

应让文件各有独立路径，再由读取方显式定义合并规则。以下为 Pod 的卷定义片段：

```yaml
volumes:
  - name: settings
    projected:
      sources:
        - configMap:
            name: common
            items:
              - {key: app.yaml, path: base/app.yaml}
        - configMap:
            name: production
            items:
              - {key: app.yaml, path: override/app.yaml}
```

**问题：** 两份文件现在都有了，怎么防止只更新一半时加载错误配置？

**答案：** 若必须同版，可将一套配置打成一个带版本的不可变对象，发布时连同 Pod 模板引用一起切换。必须分开维护时，由应用读取并校验兼容版本，再一次性替换进程内配置；若校验失败，按约定保留上一份有效配置并告警。凭证过期或被撤销时不能无限沿用旧凭证。

## 7. 挂载传播 {/* #挂载传播 */}

挂载传播（mount propagation）允许容器间或 Pod 间共享挂载的卷。通过 `volumeMounts.mountPropagation` 字段配置：

- `None`：不接收后续挂载（默认）
- `HostToContainer`：接收主机到容器的挂载
- `Bidirectional`：双向传播，需特权容器

**注意**：双向传播有安全风险，仅限特权容器。

**示例配置**：

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: mount-propagation-pod
spec:
  containers:
  - name: test-container
    image: busybox:1.35
    volumeMounts:
    - mountPath: /mnt
      name: host-volume
      mountPropagation: HostToContainer
  volumes:
  - name: host-volume
    hostPath:
      path: /mnt/shared
```

## 8. 资源限制 {/* #资源限制 */}

对于磁盘型 `emptyDir`，`sizeLimit` 给出该卷的用量上限，不预留容量，也不能保证写到边界的那一刻就同步返回“空间不足”。

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: emptydir-with-limit
spec:
  containers:
  - name: test-container
    image: nginx:1.20
    volumeMounts:
    - mountPath: /cache
      name: cache-volume
  volumes:
  - name: cache-volume
    emptyDir:
      sizeLimit: 1Gi
```

### 8.1 两个容器都挂了 1 GiB，能写 2 GiB 吗

看 `volumes[].name`，不要按路径个数算。假设在上例中再加一个处理容器：

```yaml
# 第二个容器中的挂载片段，引用原来的卷
volumeMounts:
  - name: cache-volume
    mountPath: /input
    readOnly: true
```

主容器写入 `/cache/a.bin` 后，处理容器在 `/input/a.bin` 读的是同一份文件。这个文件占用 700 MiB，卷里另有 200 MiB 临时文件，那么相对 1 GiB 上限只剩 `1024 - 700 - 200 = 124 MiB`。第二次挂载不会复制数据，也不会增加预算。若节点此刻只剩 40 MiB，可用空间会更早成为瓶颈。

把卷改成 `medium: Memory` 会用 tmpfs，写入的数据按内存计量，关注写入方容器与 Pod 的内存约束。只读消费者不因挂载而再分配同样大小的内存。两种介质都不能替代跨 Pod 恢复的持久卷。参见 [emptyDir 语义](https://kubernetes.io/docs/concepts/storage/volumes/#emptydir)及[容器、共享卷和 Pod 的三种限额](./13-节点临时存储计量与磁盘空间追查.md)。

## 9. 最佳实践 {/* #最佳实践 */}

在实际生产环境中，建议遵循以下最佳实践：

| 最佳实践类别           | 建议与说明                                 | 具体举例                |
|------------------------|--------------------------------------------|-------------------------|
| 选择合适的卷类型       | 临时数据                                   | `emptyDir`              |
|                        | 持久化数据                                 | `persistentVolumeClaim` |
|                        | 配置数据                                   | `configMap`             |
|                        | 敏感数据                                   | `secret`                |
| 安全考虑               | 避免不必要的 `hostPath` 挂载               | —                       |
|                        | 使用 `readOnly` 防止误修改                 | —                       |
|                        | 对敏感数据设置访问控制                     | —                       |
| 性能优化               | 选择合适的存储介质（SSD/HDD）              | —                       |
|                        | 考虑数据本地性与网络延迟                   | —                       |
|                        | 选用合适的文件系统类型                     | —                       |
| 备份与恢复             | 制定数据备份策略                           | —                       |
|                        | 定期测试恢复流程                           | —                       |
|                        | 利用快照功能（如支持）                     | —                       |

## 10. 总结 {/* #总结 */}

Kubernetes Volume 提供了丰富的存储类型和灵活的挂载方式，满足了容器化应用对数据持久化、配置管理和多容器协作的多样需求。合理选择卷类型、规范配置和关注安全性能，是保障云原生应用高可用和数据安全的基础。建议结合实际业务场景，充分利用 Kubernetes 的存储能力，提升系统的可靠性与可维护性。

## 11. 参考资料 {/* #参考文献 */}

- [Volumes - kubernetes.io](https://kubernetes.io/docs/concepts/storage/volumes/)
- [Persistent Volumes - kubernetes.io](https://kubernetes.io/docs/concepts/storage/persistent-volumes/)
- [Configure a Pod to Use a PersistentVolume for Storage - kubernetes.io](https://kubernetes.io/docs/tasks/configure-pod-container/configure-persistent-volume-storage/)
