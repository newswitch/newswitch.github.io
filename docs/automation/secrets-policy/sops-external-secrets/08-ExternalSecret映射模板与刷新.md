---
title: "ExternalSecret 映射、模板与刷新"
sidebar_label: "08. 映射、模板与刷新"
sidebar_position: 8
description: "掌握远端 Key/Property、批量选择、目标模板、刷新策略、创建删除策略和版本一致性。"
tags: [External Secrets Operator, ExternalSecret, Template, Refresh, Kubernetes]
---

# ExternalSecret 映射、模板与刷新

## 1. 精确映射优先

单字段映射明确远端 Key、版本和 Property，便于最小权限与审计；批量 `dataFrom` 适合受控前缀，但新增后端字段可能自动进入 Kubernetes Secret。生产敏感路径优先显式白名单。

## 2. 模板

目标模板可把多个远端值组合为配置文件、TLS 材料或连接串。模板是数据变换代码：需要单元样例、缺失字段处理、类型/编码验证和输出大小限制。

不要把 Secret 值写入注解、标签、Event 或状态消息；这些位置通常保护较弱。

## 3. 刷新语义

不同刷新策略/间隔决定何时重新读取。选择依据：后端轮换频率、允许陈旧时间、Provider 配额、集群规模和应用生效方式。过短会形成 API 风暴，过长会扩大撤销窗口。

加入抖动并关注控制器实际实现/版本能力，避免数万对象同一时刻刷新。

### 3.1 刷新、同步和应用生效是三件事

升级 ESO 时，刷新行为以所选版本的 CRD Schema 和控制器实现为准，不把文档里的 `latest` 当成已安装能力。
先确认该对象支持的 `refreshPolicy` 与 `refreshInterval`，再区分周期读取、仅对象变更时读取和创建后不再周期更新等策略。
[ExternalSecret 资源定义](https://external-secrets.io/latest/api/externalsecret/)。

一次远端值轮换的证据链是：后端版本变化 → 控制器成功读取 → 目标 Secret 更新 → 应用重新加载。
环境变量通常在进程创建时注入，不会因 Secret 已更新而自动改值；卷文件更新也不等于进程已经重新打开它。
因此“Ready=True”不能单独证明业务正在使用新凭据，见 [工作负载轮换](./09-Kubernetes工作负载轮换与一致性.md)。

### 3.2 远端刚刚从 V41 变为 V42，谁来触发下一次读取

假设下面第 8 节的对象刚在 10:00 同步成功，远端在 10:01 修改。对象本身和目标 Secret 都没有其他变化。按 [ESO 刷新策略](https://external-secrets.io/latest/api/externalsecret/)，分别推演：

| 声明 | 10:02 还看到 V41 是否异常 | 如何继续判断 |
|---|---|---|
| `Periodic`，间隔 `1h` | 正常，可能尚未到下一周期 | 比较实际刷新时间、队列等待和失败重试；11:00 是估计，不是承诺 |
| `Periodic`，间隔 `0s` | 不能期待周期更新 | 零表示只作初次创建，不是连续拉取 |
| `OnChange` | 远端变更本身不触发 | 检查 ExternalSecret 的 metadata 或 spec 是否有变更，缩短间隔无效 |
| `CreatedOnce` | 初次同步后不会因源数据变化定时刷新 | 目标被修改或删除可能触发修复，删除重建声明也可能再次同步；不是不可变性保证 |

先确认安装的 CRD 与控制器版本。以下命令只展示第 8 节声明的策略、时间与条件，不读取数据库密码：

```bash
kubectl explain externalsecret.spec.refreshPolicy --api-version=external-secrets.io/v1
kubectl -n team-a get externalsecrets.external-secrets.io app-db -o jsonpath='{.spec.refreshPolicy}{" "}{.spec.refreshInterval}{"\n"}{.status.refreshTime}{"\n"}{range .status.conditions[*]}{.type}{"="}{.status}{" "}{.reason}{"\n"}{end}'
```

若 `refreshTime` 向前走但业务一直使用 V41，先核对 `remoteRef.version` 是否固定旧版本，再核对模板是否引用变化字段，最后对照[进程加载和连接池代次](./09-Kubernetes工作负载轮换与一致性.md)。取值成功也可能得到完全相同的内容。

## 4. 目标生命周期

明确目标 Secret 由 ESO 创建、合并还是接管；ExternalSecret 删除、Store 不可用或远端 Key 删除时，目标应保留、删除还是报错。目标消失可能使下一批容器无法启动；已经运行的容器并不会因为一个 Secret 被删除就统一重启。

### 4.1 三种“拿不到值”，结果并不一样

以第 8 节的 `Owner + Retain` 为例。假设目标 Secret 已存在，Provider 支持相应的[删除语义](https://external-secrets.io/latest/guides/ownership-deletion-policy/)：

| 发生的事 | 控制器能确定什么 | 对旧副本的影响 |
|---|---|---|
| 删除的是 ExternalSecret | Kubernetes 所有者不再存在 | 目标可能被垃圾回收；`Retain` 不会阻止它 |
| 外部对象被确认删除 | 同步源明确不存在 | `Retain` 保留旧目标并报同步错误；保留不代表旧值仍被数据库接受 |
| 身份过期、权限被拒绝或请求超时 | 无法完成本次读取 | 不应把读取失败解释成确认删除；检查错误类别、最后成功时间和目标是否仍在 |

若 `creationPolicy: Merge`，目标必须预先存在，控制器只合并字段。`deletionPolicy: Merge` 则是在源删除时移除对应字段，保留对象；`deletionPolicy: Delete` 针对所有受管来源都删除时删除目标。两个位置的 `Merge` 含义不同，并非任意组合都有效。不要让多个声明争写同一个键，也不要为了“立即撤销访问”就删除同步声明，数据库会话和已发出的令牌需要在各自的系统里处置。

## 5. 版本一致性

多个字段来自不同远端 Key 时，逐个读取可能跨越轮换瞬间，得到不一致组合。对用户名/密码、证书/私钥等强一致组合，优先作为同一版本化对象发布，或使用后端事务/版本标识并在模板中校验。

## 6. Ready 与条件

监控 Ready Condition、Refresh Time、Provider Error、目标 Secret Version/ResourceVersion。错误消息必须脱敏；不应把远端值或完整响应写进 Status。

## 7. 测试

覆盖字段缺失、版本不存在、解码失败、模板错误、目标冲突、后端限流、删除/恢复和值轮换。验证旧 Secret 在每种失败下是否保留以及应用如何响应。

## 8. 从声明推演一次字段映射

下面是资源结构示例，要求集群已安装支持 `external-secrets.io/v1` 的 CRD，`team-a-store` 已配置且只允许对应测试路径；它不会创建后端身份或数据库账号。

```yaml
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: app-db
  namespace: team-a
spec:
  refreshPolicy: Periodic
  refreshInterval: 1h
  secretStoreRef:
    name: team-a-store
    kind: SecretStore
  target:
    name: app-db
    creationPolicy: Owner
    deletionPolicy: Retain
  data:
    - secretKey: password
      remoteRef:
        key: /prod/team-a/db
        property: password
```

`key` 定位后端对象，`property` 从中选字段，`secretKey` 是生成的 Kubernetes Secret 键名。假设后端还有 `admin_password`，本例不会仅因它存在就自动复制它；这是显式映射相对批量提取的取舍。

`Periodic` 用于周期同步；`OnChange` 主要响应声明对象变化；`CreatedOnce` 不做普通周期更新，其修复删除/目标变化的细节应核对安装版本。刷新并不保证精确每小时生效，后端限流、控制器队列和失败重试都会延迟。[刷新策略](https://external-secrets.io/latest/api/externalsecret/)

本例的 `Owner` 让目标与 ExternalSecret 建立所有者关系，删除 ExternalSecret 可能经垃圾回收删除目标；`Retain` 针对远端值删除时的处理，不是“任何情况下永远保留 Secret”。二者不要混淆。[目标生命周期](https://external-secrets.io/latest/guides/ownership-deletion-policy/)

## 9. 理解检查与答案

**问题：后端密码已更新，但环境变量还是旧的，是否一定是 ESO 失败？**

答案：不是。先看目标 Secret 是否已同步；环境变量通常在进程启动时注入，即使 Secret 已更新也需要协调进程重建或改变应用取值方式。

**问题：`deletionPolicy: Retain` 能阻止删除 ExternalSecret 后目标被回收吗？**

答案：不能据此保证。要区分远端数据删除策略与 Kubernetes OwnerReference/垃圾回收，后者还受 `creationPolicy` 等配置影响。
