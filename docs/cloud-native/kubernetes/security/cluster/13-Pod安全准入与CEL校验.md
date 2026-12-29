---
title: "有创建权限，为什么还是没有 Pod：从安全标准到 CEL 校验"
sidebar_label: "13. Pod 安全准入与 CEL 校验"
sidebar_position: 13
description: "区分 RBAC、Pod Security Admission 和声明式校验，沿 Deployment、ReplicaSet 和 Pod 的创建路径辨别拒绝位置，评估命名空间策略变更。"
tags: [Kubernetes, PSA, PSS, CEL]
---

# 有创建权限，为什么还是没有 Pod：从安全标准到 CEL 校验

`kubectl auth can-i create deployments -n demo` 显示 yes。提交 Deployment 后，副本数却一直是 0。检查权限的人说有权限，检查事件的人说被拒绝，两人可能都没看错。

## 1. 找到哪一次创建失败

```text
用户创建 Deployment              → 已存储
Deployment 控制器创建 ReplicaSet → 已存储
ReplicaSet 控制器创建 Pod        → 准入拒绝，未持久化
```

RBAC 回答某个主体能否对某类资源执行某动作。准入检查还会看请求内容。上面三次请求的主体、资源和内容不同。最终没有 Pod UID，自然找不到容器日志。

```bash
kubectl -n demo get deployment,rs,pods
kubectl -n demo describe rs atlas-chat-example
kubectl get namespace demo --show-labels
```

用第一条返回的实际 ReplicaSet 名替换示例。若事件是 `FailedCreate ... violates PodSecurity ...`，继续看标准级别、版本和违反的具体字段。若是 exceeded quota，回到[配额准入](../../scheduling/10-LimitRange默认值与ResourceQuota准入.md)。

### 1.1 旧版还在服务，新版为什么连 Pending 都没有

假设 demo 中原来有两个可用副本。升级时新模板加了一个直接读取节点目录的 `hostPath` 卷。命名空间执行 Baseline，其他授权、配额和策略都满足。下面的图以这次发布为例，不表示每次更新都要重新创建整个 Deployment。

```mermaid
flowchart TD
    A["发布者更新 Deployment"] --> B["模板已保存，可能伴随警告"]
    B --> C["控制器创建新 ReplicaSet"]
    C --> D["副本控制器请求创建 Pod"]
    D --> E{"最终 Pod 规约通过准入吗"}
    E -->|"否：出现 hostPath"| F["请求被拒，ReplicaSet 记录 FailedCreate"]
    E -->|"是"| G["Pod 持久化，获得可查询的 UID"]
    G --> H["调度与卷准备"]
    H --> I["节点校验身份，运行时创建容器"]
```

只读对照，示例名称和输出均为教学构造。先查新旧 ReplicaSet 和所属对象，不靠名字相似做关联。

```bash
kubectl -n demo get rs -o custom-columns='RS:.metadata.name,OWNER:.metadata.ownerReferences[0].name,WANT:.spec.replicas,HAVE:.status.replicas,READY:.status.readyReplicas'
kubectl -n demo get events --field-selector involvedObject.kind=ReplicaSet,involvedObject.name=atlas-chat-b72,reason=FailedCreate
kubectl -n demo get pods -o custom-columns='POD:.metadata.name,OWNER:.metadata.ownerReferences[0].name,NODE:.spec.nodeName,PHASE:.status.phase'
```

```text
RS               OWNER        WANT   HAVE   READY
atlas-chat-a31   atlas-chat   2      2      2
atlas-chat-b72   atlas-chat   1      0      <none>

事件摘要：FailedCreate ... violates PodSecurity "baseline:v1.36": hostPath volumes ...
现有 Pod 的控制者均为 atlas-chat-a31
```

`WANT=1` 表示控制器确实想建副本；`HAVE=0` 仅表明还没观察到对应实例。把它与新组的事件、失败时间和原因放在一起，才有证据定位准入。旧组仍可用，服务探针可能全绿。这里既没有“新 Pod 被调度器卡住”，也没有新容器可供 `logs --previous` 查询。

上面只为简化输出取了第一个 ownerReference。真实对象可能有多条，应核对 `controller: true` 的那条和 UID；事件也会过期。若同名对象曾重建，按 UID 与时间查[审计记录](./14-API审计与请求追溯.md)。若连新 ReplicaSet 都没有，先查 Deployment 条件、暂停状态和控制器创建 ReplicaSet 的结果。

### 1.2 为什么检查过模板，最后仍会被拒

PSA 对支持的工作负载模板做预警，但最终检查的是提交给 API 的 Pod。创建时还可能注入日志边车、初始化容器或卷，使最终请求不同于仓库里的 YAML。若消息指出 `container "collector"`，先核对它来自模板还是注入器；请求被拒时，不能假设能通过 `get pod` 找到注入结果。

把三份证据分开：提交前模板说明作者写了什么，已保存的工作负载说明控制器以什么为输入，Pod 创建响应或授权可见的审计记录说明这次检查了什么。**如果只能拿到前两份，就把“由谁注入”保留为待验证假设。**

## 2. 一套标准，可以有三种结果

PSS 定义 Privileged、Baseline、Restricted 三档约束；PSA 是执行这些标准的内置准入机制。下面只展示 Namespace 的标签片段，版本固定为教学基线。

```yaml
metadata:
  labels:
    pod-security.kubernetes.io/enforce: baseline
    pod-security.kubernetes.io/enforce-version: v1.36
    pod-security.kubernetes.io/warn: restricted
    pod-security.kubernetes.io/warn-version: v1.36
    pod-security.kubernetes.io/audit: restricted
    pod-security.kubernetes.io/audit-version: v1.36
```

仅违反 Restricted 时，可能得到客户端提示和审计注解，却仍通过 Baseline；审计记录还取决于审计配置。若模板要求特权容器，Baseline 会拒绝生成的 Pod。PSA 对工作负载模板可以提前警告或审计，但不在 Deployment 上直接执行同样的 enforce 拒绝。其他策略仍可能直接拒绝 Deployment。

### 2.1 先看标准级别，再看违反后的动作

[Pod 安全标准（PSS）](https://kubernetes.io/docs/concepts/security/pod-security-standards/)是字段约束的集合，**级别**决定检查哪些字段，**模式**决定不符合时怎么处理。Privileged 级别表示这套标准不额外限制，不会自动给容器授予特权。Baseline 主要挡住容易越过隔离边界的声明；Restricted 继承 Baseline，再要求应用显式收紧进程权限。

下表以 v1.36 策略、普通 Linux Pod、未启用 Pod 用户命名空间为例。只比较所列差异，其他字段都假设合规。

| 只改一个条件 | Baseline | Restricted | 原因 |
| --- | --- | --- | --- |
| 日志目录使用 `hostPath`，即使只读 | 拒绝 | 拒绝 | 检查的是卷类型，不是容器是否写它 |
| 显式设置 `hostNetwork: true` 或请求非零 `hostPort` | 拒绝 | 拒绝 | 内置 PSA 不支持为单个主机端口设置放行列表 |
| 只声明 `runAsUser: 10001`，没声明 `runAsNonRoot` | 允许 | 拒绝 | 数字 UID 和“必须非 root”是两项检查 |
| 所有容器和 Pod 都省略 seccomp | 允许 | 拒绝 | 节点可能有默认配置，但不等于规约显式满足标准 |
| 初始化容器未声明 `allowPrivilegeEscalation: false` | 允许 | 拒绝 | 只检查业务容器会漏项 |
| 容器丢弃 `ALL` 后又加回 `CHOWN` | 允许 | 拒绝 | 这一版 Restricted 仅允许加回 `NET_BIND_SERVICE` |
| 根文件系统可写，工作目录用 `emptyDir` | 允许 | 允许 | 只读根文件系统是可额外要求的加固项，不是 Restricted 必选项 |

表中“允许”只表示该项通过 PSA。比如集群仍可用其他准入规则要求只读根文件系统。卷类型、探针、AppArmor、SELinux、sysctl、procMount 等还有版本化限制；例如从 v1.34 起还会限制探针和生命周期钩子中的特定 host 字段。不要用一份固定表替代目标版本的完整规则。

**版本和系统边界**：从 v1.25 策略起，Windows Pod 的提权、seccomp 和 Linux capabilities 检查与 Linux 不同。启用 [Pod 用户命名空间](https://kubernetes.io/docs/concepts/workloads/pods/user-namespaces/) 时，支持该语义的版本会针对 `runAsUser`、`runAsNonRoot` 等检查作调整，原因是容器内 UID 和宿主 UID 有映射。先看 `spec.os.name`、`hostUsers` 和实际版本，再套用上表。

以支持用户命名空间的 Linux Pod 为例，`hostUsers: false` 时，Restricted 对运行 UID 和非 root 声明的检查可以放宽，但不因此允许特权容器。还有一处容易误判：在此条件下 Baseline 放宽了 `procMount` 检查，Restricted 仍要求该项未设置或为 Default。再加上自己写的 CEL 策略可能始终要求某个 UID，原生校验放宽不保证请求会被接受。至于明确配置 `runAsNonRoot: true` 却实际以内部 UID 0 启动，是另一个[运行时身份检查](./17-用户命名空间与容器身份映射.md)问题。

### 2.2 怎样读六个命名空间标签

把上例想成三个彼此独立的判断：enforce 用 Baseline 决定 Pod 能不能进入；warn 用 Restricted 提醒客户端；audit 用 Restricted 标记审计事件。版本标签只修饰对应模式，`warn-version` 不会修改 `enforce-version`。

- 若只缺 `drop: ["ALL"]`，本例可以看到警告，Pod 仍可能创建成功。不能据此断言“策略没生效”。
- 若违规的是 `hostPath`，用户更新 Deployment 时可能只看到警告；控制器再创建 Pod 时，Baseline 会拒绝。若另有校验直接匹配 Deployment，它也可能在第一步就失败。
- 若使用 `latest`，升级 API Server 后可随支持的标准演进；固定 `v1.36` 是固定 PSA 规则的解释版本，不会固定节点内核、容器运行时或其他策略插件版本。

命名空间没有相应标签时，需要核对[集群默认配置](https://kubernetes.io/docs/tasks/configure-pod-container/enforce-standards-admission-controller/)及例外，不能只看标签缺失就宣称没有安全约束。示例固定 v1.36 是为了比较行为，实际应选择目标控制面支持的版本。具体进程权限见[安全上下文与容器进程权限](./15-安全上下文与容器进程权限.md)。

### 2.3 提前评估收紧策略，先问模拟的对象是谁

假设要把 demo 从 Baseline 收紧到 Restricted。**先看现状，再评估影响**。这里的服务端 dry-run 仅作语法说明，不建议在未获授权的集群试跑。

```bash
# 只读：列出命名空间当前显式标签
kubectl get namespace demo --show-labels

# 服务端模拟修改一个命名空间；需要相应写权限，不持久化这次修改
kubectl label namespace demo --overwrite --dry-run=server \
  pod-security.kubernetes.io/enforce=restricted \
  pod-security.kubernetes.io/enforce-version=v1.36
```

[命名空间标签预检](https://kubernetes.io/docs/tasks/configure-pod-container/enforce-standards-namespace-labels/)会在适用的策略收紧检查中给出现存 Pod 的违规提示。下面是整理过的提示，不代表固定输出格式：

```text
demo / atlas-chat-a31-01：init container "prepare" 未丢弃 ALL
demo / atlas-chat-a31-02：init container "prepare" 未丢弃 ALL
```

这不是两次失败发布，而可能是一个模板复制了两次。按所属控制器归并，再检查缩到零的 Deployment、下次才运行的 CronJob，以及下一版会新增的组件。没有现存 Pod 就没有这类样本，预检也有扫描范围和时间限制。

| 预检对象 | 能说明 | 还不能说明 |
| --- | --- | --- |
| 修改 Namespace 的 enforce 标签 | 当前可检查的 Pod 与拟议规则是否存在冲突 | 尚未创建的工作负载是否合规 |
| 向服务端 dry-run 一个 Deployment | 这次工作负载请求是否获准，模板有无提示 | 控制器不会因此创建真实 ReplicaSet 或 Pod |
| 向服务端 dry-run 一份等效 Pod | 当前提交者、当前标签与此次变更链下，Pod 请求是否可通过 | 真实控制器身份、动态注入结果、节点能否启动进程 |

[服务端 dry-run](https://kubernetes.io/docs/reference/using-api/api-concepts/)仍要认证、授权、经过适用的准入和校验。若某个 Webhook 不支持无副作用模拟，请求可能因此失败。**两次独立的 dry-run 不共享状态**：模拟改标签后，再模拟创建 Pod，看见的仍是持久化的旧标签。评估新组合需要在已有目标策略的受控环境分别验证，不能把两次成功拼成结论。

### 2.4 收紧以后，为什么隔天扩容才出故障

沿用上面的两个副本。假设真实变更已经生效，旧 Pod 不会因为命名空间被重新标记而自动驱逐。夜间扩到三个时，第三个是新建请求，会被新的 Restricted 拒绝。若这时再下线一台旧节点，补建的替代副本也可能失败。回滚到旧镜像甚至旧模板，仍然要经过**现在**的准入规则。

正确的检查顺序是：先找违规字段的真正来源，修复模板或注入配置；按[命名空间级策略](https://kubernetes.io/docs/tutorials/security/ns-level-pss/)核对新副本创建，再检查可用数和新旧组分布。若还需要节点代理访问宿主，不应为了一个代理放宽整个业务命名空间。

### 2.5 为什么只给发布人做例外，控制器仍被拒绝

[集群级规则](https://kubernetes.io/docs/tutorials/security/cluster-level-pss/)可以有默认值和明确的豁免项。内置 PSA 的豁免维度包括请求用户名、RuntimeClass 名称和命名空间。命中豁免后，PSA 的 enforce、warn 和 audit 都跳过，但其他准入机制和 API 审计并不因此关闭。

假设直接创建 Pod 的人和提交 Deployment 的人是同一位。后者最终由控制器创建 Pod，API 看到的是控制器的请求身份。把发布人加入例外，不会把例外传递给后续请求；反过来，豁免通用控制器可能同时影响许多不相关的工作负载。应先缩小有特殊需要的对象范围，再核对谁能在其中创建工作负载、使用该运行时或修改策略标签。

### 2.6 监控里有十次违规，等于十个副本失败吗

控制面暴露相关指标时，可沿 [PSA 指标](https://kubernetes.io/docs/reference/instrumentation/metrics/)区分评估、豁免和评估错误。以下 PromQL 假设数据来自同一集群、已去除重复采集，且版本提供这些标签。

```promql
sum by (mode, decision, resource, policy_level, policy_version) (
  increase(pod_security_evaluations_total[10m])
)
```

先区分 `mode`：告警或审计模式下的违规判断不等于 enforce 拒绝；再区分 `resource`，模板评估也不是 Pod 创建。即使只看被强制拒绝的 Pod 创建评估，一份错误模板反复重试也能产生多次记录。`increase` 是按采样外推的增量，不能当作唯一对象清单。

若评估量突然减少，再核对 `pod_security_exemptions_total`、`pod_security_errors_total` 以及指标采集本身。确认是哪一条业务时回到[请求审计](./14-API审计与请求追溯.md)和控制器事件，不用集群计数代替对象证据。

## 3. 自定义规则怎样生效

假设新建的 Deployment 必须标注负责团队。以下是 ValidatingAdmissionPolicy 中的**表达式片段**，不是可以单独提交的对象：

```yaml
validations:
  - expression: "has(object.metadata.labels) && 'team' in object.metadata.labels && object.metadata.labels['team'] != ''"
    message: "Deployment 必须提供非空的 team 标签"
```

还需要策略的 `matchConstraints` 匹配目标操作和资源，以及指向这条策略的 ValidatingAdmissionPolicyBinding。Binding 可再收窄命名空间并指定 `validationActions`。先使用 Warn、Audit 观察不符合的对象；Deny 表示拒绝，不能与 Warn 同时使用。规则看的是对象标签，不是 Pod 模板标签。CEL 在 API Server 内求值，无需另起 HTTP 服务；依赖外部系统的判断不能直接搬到表达式里。

**问题：** 策略对象已存在，缺标签的 Deployment 仍能创建，先查什么？

**答案：** 先确认是否有对应 Binding、请求是否命中两层范围、动作是否包含 Deny，以及变更后的对象是否已获默认标签。不要把策略存在、规则命中和拒绝生效合成一个判断。

### 3.1 规则表达式为 false 与表达式无法求值

下面是一对配套对象，用于观察带有 `policy-scope: demo` 标签的命名空间中新建或更新的 Deployment。只对对象本身执行检查，不检查 `deployments/status` 或 `deployments/scale`。示例不需要外部 Webhook。

```yaml
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicy
metadata:
  name: require-team.example.com
spec:
  failurePolicy: Fail
  matchConstraints:
    resourceRules:
    - apiGroups: ["apps"]
      apiVersions: ["v1"]
      operations: ["CREATE", "UPDATE"]
      resources: ["deployments"]
  validations:
  - expression: "has(object.metadata.labels) && 'team' in object.metadata.labels && object.metadata.labels['team'] != ''"
    message: "请填写 Deployment 的 team 标签"
---
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata:
  name: observe-team
spec:
  policyName: require-team.example.com
  validationActions: [Warn, Audit]
  matchResources:
    namespaceSelector:
      matchLabels:
        policy-scope: demo
```

| 请求 | 匹配与计算 | 本绑定产生的效果 |
|---|---|---|
| 命名空间没有指定标签 | 未命中 | 不参与判断 |
| 命中，只有 Pod 模板上有 team | 表达式正常算出 false | 告警与审计注解，并不阻止此次写入 |
| 命中，Deployment 标签为 `team=orders` | 表达式为 true | 此规则通过，不保证其他验证器也通过 |

`failurePolicy` 处理求值等错误，不能代替绑定的 `validationActions`。上例先检查字段存在再索引，避免将“缺标签”误当成表达式错误。若需要拒绝违规对象，绑定要包含 `Deny`；不能把 `Deny` 和 `Warn` 同时使用。若另有含 `Deny` 的匹配绑定，本绑定只警告也不保证写入成功。

### 3.2 参数对象消失了，规则还检查吗

另一种策略用 `params.maxReplicas` 限制副本数。策略的 `paramKind` 声明参数资源种类，绑定的 `paramRef` 指向实际对象。假设命名空间刚创建，参数资源还没同步：

- `parameterNotFoundAction: Allow` 表示没有匹配参数时该绑定通过。它不是沿用上一次的上限。
- `parameterNotFoundAction: Deny` 走策略的失败处理路径。若策略为 `Fail` 且绑定启用 `Deny`，缺参数就可能阻断发布。
- 若按标签同时选中两份参数，检查要分别成立。假设上限分别是 5 和 10，申请 8 个副本不能只挑宽松的那一份。

**自检：** 要限制 HPA 写入的副本数，照抄上面只匹配 Deployment 本体的范围够吗？

不够。HPA 写 `scale` 子资源。要另核对匹配资源、操作和实际对象结构，也要检查伸缩配置里的上下限。不能假定写入对象一定含有 Deployment 模板。参见[准入处理阶段](https://kubernetes.io/docs/reference/access-authn-authz/admission-controllers/)与[访问审计](./14-API审计与请求追溯.md)。

[安全标准](https://kubernetes.io/docs/concepts/security/pod-security-standards/) · [PSA](https://kubernetes.io/docs/concepts/security/pod-security-admission/) · [声明式校验](https://kubernetes.io/docs/reference/access-authn-authz/validating-admission-policy/)
