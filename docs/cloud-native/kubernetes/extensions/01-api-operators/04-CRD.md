---
title: "自定义资源定义（CustomResourceDefinition, CRD）"
sidebar_label: "04. 自定义资源定义（CustomResourceDefinition, CRD）"
sidebar_position: 4
description: "CRD 是 Kubernetes 最常用的扩展机制。通过定义自定义资源类型（Custom Resource），用户无需修改核心代码即可扩展 Kubernetes 的 API，实现领域特定的控制逻辑。"
tags: [Kubernetes, 扩展, PartII, 学习路线]
---

# 自定义资源定义（CustomResourceDefinition, CRD）

假设平台允许提交一份 `Database` 清单来申请数据库。你在 API 里能查到 `user-db`，但集群里一台数据库也没有。这件事可能完全符合 Kubernetes 的工作方式：**注册类型、保存一条记录、让数据库真正可用，是三件事。**

## 1. 概述 {/* #概述 */}

| 你看到的东西 | 实际作用 | 生命周期 |
|---|---|---|
| `CustomResourceDefinition`，简称 CRD | 注册 `Database` 的名称、访问路径、字段和版本 | 定义本身是集群级对象 |
| `Database`，一种自定义资源，实例常简称 CR | 记录用户期望的引擎、版本和副本数 | 本例每个命名空间可以各有一个 `user-db` |
| 控制器 | 观察实例，创建或调整实际资源，报告结果 | 独立部署、独立升级，可以暂时不可用 |

如果只是要查询外部系统实时生成的数据，先比较[聚合 API 与 CRD](./02-API扩展机制.md)，不一定要创建一份持久化副本。

## 2. CRD 的工作原理 {/* #crd-的工作原理 */}

先注册定义，等 API Server 建立资源端点。客户端通过 API 发现获知组、版本、复数资源名及作用域；发现一条路径不等于有权操作它。下面的路径都属于同一个集群：

```text
定义本身    /apis/apiextensions.k8s.io/v1/customresourcedefinitions/databases.example.com
版本发现    /apis/example.com/v1
实例集合    /apis/example.com/v1/namespaces/data/databases
单个实例    /apis/example.com/v1/namespaces/data/databases/user-db
```

以已经建立端点、单版本、没有额外 Webhook 为例。客户端提交实例后，API Server 完成身份与权限检查，对字段应用相应的解码、默认值、校验及准入规则，通过后写入存储。控制器通过 List/Watch 观察已保存的状态。**写请求不用等待数据库启动。** 多版本时还可能调用转换服务，第 7 节再拆开看。

## 3. CRD 的定义结构 {/* #crd-的定义结构 */}

下面是一份贯穿全文的教学定义。`replicas` 指受管理的数据库成员总数；`readyReplicas` 是其中通过业务就绪检查的数量。这里定义接口，不提供真正的数据库运维程序。

```yaml
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: databases.example.com
spec:
  group: example.com
  scope: Namespaced
  names:
    kind: Database
    plural: databases
    singular: database
  versions:
    - name: v1
      served: true
      storage: true
      subresources:
        status: {}
        scale:
          specReplicasPath: .spec.replicas
          statusReplicasPath: .status.replicas
          labelSelectorPath: .status.selector
      schema:
        openAPIV3Schema:
          type: object
          required: [spec]
          properties:
            spec:
              type: object
              required: [engine, version]
              properties:
                engine:
                  type: string
                  enum: [mysql, postgres]
                version:
                  type: string
                  minLength: 1
                replicas:
                  type: integer
                  format: int32
                  minimum: 1
                  maximum: 5
                  default: 1
              x-kubernetes-validations:
                - rule: "self.engine == oldSelf.engine"
                  message: "engine cannot be changed in place"
            status:
              type: object
              properties:
                observedGeneration:
                  type: integer
                  format: int64
                replicas:
                  type: integer
                  format: int32
                readyReplicas:
                  type: integer
                  format: int32
                selector:
                  type: string
                phase:
                  type: string
```

注意两层 `required`：根要求存在 `spec`，内部要求存在 `engine` 和 `version`。只写内层不会让缺失的父对象自动出现。`metadata.name` 使用“复数名.组名”，并不是任意选的展示名。具体字段见[定义参考](https://kubernetes.io/docs/reference/kubernetes-api/apiextensions/custom-resource-definition-v1/)。

假定定义已经由管理员安装，下面是读取现场的命令：

```bash
kubectl get crd databases.example.com -o json |
  jq '.status | {acceptedNames,conditions:[.conditions[] | {type,status,reason}]}'
kubectl get --raw /apis/example.com/v1 | jq '.resources[] | {name,namespaced,verbs}'
kubectl explain databases.spec --api-version=example.com/v1
```

若 `NamesAccepted=False`，先看命名冲突；若 `Established=True` 而特定版本没有端点，核实该版本是否对外服务、发现是否已更新。返回 403 则优先核对请求身份和权限，不要当成类型没安装。

## 4. 自定义资源对象（Custom Resource） {/* #自定义资源对象custom-resource */}

下面是 `user-db.yaml`，假设命名空间 `data` 已存在。`example.com/v1` 是平台 API 的版本，`"8.0"` 是数据库引擎版本，两者独立。

```yaml
apiVersion: example.com/v1
kind: Database
metadata:
  name: user-db
  namespace: data
spec:
  engine: mysql
  version: "8.0"
```

用[服务端试算](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_apply/)理解字段变化。它要求相应写权限，可能经过准入服务；只在获准的测试环境使用。假设该实例还不存在：

```bash
kubectl apply --server-side --dry-run=server --validate=strict -f user-db.yaml -o json |
  jq '.spec'
```

```json
{"engine":"mysql","version":"8.0","replicas":1}
```

这是预期输出，不会保存实例，也不会触发控制器去建库。若试算的是已存在的对象，得到的可能是与现有字段合并后的结果，不能直接把每个未填写字段都解释成默认值。

## 5. CRD 与控制器（Controller） {/* #crd-与控制器controller */}

下面换成已经实际提交的情形。箭头表示依赖关系，响应和控制器观察到事件的先后不作保证。

```mermaid
flowchart TD
    U["用户提交 Database"] --> A["API Server：验证并保存"]
    A -->|返回对象| U
    A -->|List 与 Watch| Q["控制器缓存与队列"]
    Q --> R["比较 user-db 的期望和实况"]
    R -->|创建或调整| DB["数据库成员"]
    DB -->|检查实际就绪数| R
    R -->|写入 status 子资源| A
```

如果 CR 可读而 `status` 一直不存在，可能没有安装控制器，也可能控制器只监听另一个命名空间、不能更新子资源，或业务检查还没有完成。下钻见[控制器的工作队列与重试](./05-控制器与Operator模式.md)。

## 6. Schema 与验证 {/* #schema-与验证 */}

### 6.1 拼错 replicas，为什么有时被拒绝，有时只有一个副本

结构化 Schema 给 API Server 一份不依赖控制器代码的字段说明。把第 4 节清单作为首次创建，假设没有其他准入修改，分别推演：

| 用户输入 | 处理结果 | 原因 |
|---|---|---|
| 省略 `replicas` | 取 1 | 有显式默认值 |
| `replicas: null` | 取 1 | 此字段不可空，空值在默认处理前移除；若允许空值，显式 null 可保留 |
| `replicas: 0` | 拒绝 | 0 是明确给出的数值，不是缺省；低于最小值 |
| `replicas: "3"` | 拒绝 | 字符串不是整数 |
| 只写 `repilcas: 3`，严格校验 | 拒绝 | 未知字段 |
| 同样拼错，服务端以 Warn 处理且客户端未先拒绝 | 警告，错误字段被裁剪，正确字段取 1 | 识别不了用户意图，不能自动改正拼写 |

[字段校验模式](https://kubernetes.io/docs/reference/using-api/api-concepts/#field-validation)决定如何报告未知或重复字段；它不等于关闭 Schema 类型、取值范围或准入检查。即便忽略未知字段，用户也不能靠它把 0 变成合法副本数。

某些插件需要透传任意配置，可在专门的子树使用 `x-kubernetes-preserve-unknown-fields: true`。这会减少早期发现拼写错误的机会；进入显式定义的子字段后，裁剪规则还可能重新生效。不要把整个 `spec` 都变成无约束的配置袋。

还有一种更隐蔽的情况：老对象写入时没有这个默认值，后来 Schema 加了默认值。API Server 从存储读取时也可能补值，**返回值里有 1，不代表已经把 1 写回历史对象**。变更默认值之前，要检查旧对象再次读出后的行为。

### 6.2 两个引擎都在白名单里，为什么切换仍被拒绝

`enum` 只能判断新值是否在集合内。上面的 [CEL](https://kubernetes.io/docs/reference/using-api/cel/) 规则挂在 `spec`，所以 `self.engine` 指新引擎，`oldSelf.engine` 指原引擎。首次创建没有旧值，不执行这条变更规则。已是 mysql 的实例再提交 postgres，两者单看都合法，但前后不相等，更新被拒绝。

这样设计能阻止把更换引擎误当作普通配置更新，却无法判断远端数据库是否存在、备份是否完成。对象内可判定的约束适合写入 Schema；需要持续观察外部结果的工作交给控制器。若约束依赖外部准入服务，还要承担它不可达时的请求风险。

## 7. 版本管理与转换（Versioning & Conversion） {/* #版本管理与转换versioning--conversion */}

第 3 节只定义 v1。假设将来要把 `spec.version` 改名为 `spec.engineVersion`，客户端请求 v2、存储仍是 v1。`served` 决定能否访问相应版本，`storage` 选择新写入的编码；二者都不会自动翻译字段名。默认 `None` 转换也不会推断两者等价。

这时需要设计双向转换、验证旧客户端回写，并单独迁移存量。参见[CRD 版本转换与存储迁移](../../architecture/08-CRD版本转换与存储迁移.md)。下节继续用原 v1，不依赖转换服务。

## 8. 子资源（Subresources） {/* #子资源subresources */}

### 8.1 能修改数据库，为什么不能报告状态

启用 `status: {}` 后，主资源的普通创建和更新忽略 `status` 变化；向 `/status` 更新时忽略 `spec` 变化。这使用户负责期望、控制器负责观察结果，权限也可以分开授予。

```bash
kubectl auth can-i update databases.example.com -n data
kubectl auth can-i update databases.example.com --subresource=status -n data
kubectl auth can-i patch databases.example.com --subresource=status -n data
```

这三条查当前身份。排查控制器要核对其实际 ServiceAccount 和使用的动词，不能拿自己的管理员结果代替。状态更新本身不推进这个 CR 的 `generation`，却可能产生新的 `resourceVersion` 和 Watch 事件。

### 8.2 扩到三个，为什么只有一个可用

`/scale` 把自定义字段映射成标准的 `autoscaling/v1` Scale 视图。假定实例已存在，管理员在测试环境发出以下[扩缩请求](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_scale/)。第一条会改变期望，第二条只读。

```bash
kubectl scale databases.example.com/user-db -n data --current-replicas=1 --replicas=3
kubectl get --raw /apis/example.com/v1/namespaces/data/databases/user-db/scale |
  jq '{want:.spec.replicas,actual:.status.replicas,selector:.status.selector}'
```

```json
{"want":3,"actual":2,"selector":"db.example.com/instance=user-db"}
```

前置条件比较原**期望值**，不是原就绪数。示意输出中控制器已报告两个成员；若主对象 `status.readyReplicas=1`，则仅一个就绪。查询扩缩视图看不出数据库是否选主成功，还要结合主对象及业务探测。

- `specReplicasPath` 指向期望数量。若对象上没有该值，读取 Scale 会出错；缺少 `statusReplicasPath` 对应的值时，实际数量按 0 返回。
- `labelSelectorPath` 指向**字符串形式**的 Pod 选择器，需控制器写入并与实际成员标签一致。开放接口并不自动部署 HPA，更不意味着数据库可以安全地任意缩容。

## 9. 最佳实践 {/* #最佳实践 */}

设计 CRD 时先分别写出一份合法输入、几份应当拒绝的输入、一个处理中状态和一个失败状态。再问：旧控制器遇到新字段怎么办？删除时谁清理外部资源？只在测试中验证创建成功，无法回答这些问题。

## 10. 适用场景 {/* #适用场景 */}

数据库实例、证书申请、推理任务等对象，通常有清晰的身份、可声明的期望和需要持续维护的结果。高频采样、原始日志或大型模型文件则更适合独立的数据系统，CR 里保存引用及必要状态，避免每次变化都扩大 API 存储和监听压力。

## 11. 总结 {/* #总结 */}

**自检：** `kubectl get` 能看到三个期望副本，业务却只有一个可用。是否需要重新注册 CRD？

**答案：** 先确认实际保存的字段、控制器观察到的代次、实际成员和就绪数。若数据已正确保存，重点在调谐与成员健康。删除 CRD 会删除该类型的实例，不能把删后重建当作刷新配置的方法。

## 12. 参考资料 {/* #参考文献 */}

- [自定义资源定义、裁剪、默认值与子资源](https://kubernetes.io/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definitions/)
- [自定义资源与控制器的分工](https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/custom-resources/)
