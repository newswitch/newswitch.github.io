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

## 4. 目标生命周期

明确目标 Secret 由 ESO 创建、合并还是接管；ExternalSecret 删除、Store 不可用或远端 Key 删除时，目标应保留、删除还是报错。错误的删除策略可能导致大面积 Pod 重启或继续使用过期值。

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
