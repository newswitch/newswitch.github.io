---
title: "ACK OSS CSI 与 ossfs：卷绑定以后怎样读到对象"
sidebar_label: "03. OSS CSI 与 ossfs"
sidebar_position: 3
description: "拆解 OSS 静态卷、FUSE 挂载、对象前缀、缓存和多副本的文件访问语义。"
tags: [ACK, OSS, CSI, ossfs, FUSE]
---

# ACK OSS CSI 与 ossfs：卷绑定以后怎样读到对象

容器里只有一个 `/models` 目录，PVC 显示 Bound、容量 500 Gi，StorageClass 列表中只有云盘。模型究竟从哪里读？决定这次读取的关键信息是**这个路径实际挂载的卷及其绑定 PV**，不是集群里可供选择的 StorageClass 清单。

## 1. 从进程看到的目录往回走

假设 main 容器把 `weights` 挂到 `/models`，它引用 `demo/weights-v2`。根据第一条结果再替换后面的名字。这里只提取相关字段，不导出认证配置。

```bash
kubectl -n demo get pod infer-a -o json | jq '
  (.spec.containers[] | select(.name=="main") | .volumeMounts),
  [.spec.volumes[] | {name,pvc:.persistentVolumeClaim.claimName}]'
kubectl -n demo get pvc weights-v2 -o json |
  jq '{pv:.spec.volumeName,phase:.status.phase,class:.spec.storageClassName}'
kubectl get pv weights-pv -o json |
  jq '.spec.csi | {driver,fuseType:.volumeAttributes.fuseType}'
```

示例中的静态 PV 摘要：

```text
pv=weights-pv    phase=Bound   class=""
driver=ossplugin.csi.alibabacloud.com    fuseType=ossfs2
```

这里明确选择 ossfs 2.0。旧版清单、其他挂载方式或缺失字段不能一律读成 2.0。静态卷可预先指向已有对象；此类 PV 标注容量用于绑定匹配，不代表创建了等大云盘，更不等于实际对象总字节数。

## 2. 挂载控制路径与每次读数据的路径

```mermaid
flowchart TD
  K["kubelet 请求发布卷"] --> D["CSI 节点插件准备挂载"]
  D --> M["容器可见的挂载点"]
  P["模型进程 open / read"] --> M
  M --> V["Linux VFS 与 FUSE"]
  V --> F["用户态 ossfs 客户端"]
  F -->|"缓存未满足读取"| O["OSS 对象与范围读取"]
```

CSI 解决挂载生命周期。挂载成功后，应用不会每读一块权重都经过 API Server。上图展示需要客户端处理的访问；内核页缓存等命中可能提前返回。FUSE 进程的运行位置取决于驱动与挂载模式。主机上能看见挂载，也要确认业务容器的挂载命名空间。

假设 PV 映射桶内前缀 `releases/v2/`，没有 `subPath` 或嵌套覆盖。那么 `/models/shards/part-1` 对应的对象键是 `releases/v2/shards/part-1`。若增加 `subPath: shards`，容器内改为访问 `/models/part-1`。多个 PVC 可以引用同一后端，故障域要按实际桶、前缀、访问身份与网络路径核对。

## 3. 按最早失败的操作排查

| 现象 | 首先核对 | 尚不能判定 |
|---|---|---|
| PVC Pending | PV 匹配、容量、类、访问模式 | OSS 网络是否可达 |
| Bound 但 FailedMount | 节点插件事件、客户端启动、访问身份和端点 | 权重损坏 |
| 目录存在但找不到分片 | 实际挂载、前缀、子路径、索引中的文件名 | 桶里没有任何数据 |
| 第一次慢，第二次快 | 两次读取字节数、缓存层、并发和节点 | 已经证明一定是本地盘缓存 |

**问题：** 能否覆盖同一个目录里的分片，再逐个滚动重启？
**答案：** 可能让不同读者看到不同批次的索引与分片。优先发布到独立版本前缀，核验清单与全部对象后再切换模型引用，保留可回退版本。不要把对象挂载直接当作支持任意文件锁和原子目录切换的本地文件系统。

[ACK OSS 卷说明](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/oss-volume-overview/) · [ossfs 2.0 静态卷字段](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/mount-oss-volumes-through-ossfs-2-0) · [常见问题](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/ossfs2-0-storage-volume-faqs)

[回到集群学习路线](../../../../projects/ai-cluster-internals/00-统一学习路线.md) · [回到案例：从模型卷到设备内存](../../../../projects/ai-cluster-internals/08-从模型卷到设备内存.md)
