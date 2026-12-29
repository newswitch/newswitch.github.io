---
title: "ValidatingWebhook 扩展：实例验证请求的动态策略控制"
sidebar_label: "09. ValidatingWebhook 扩展：实例验证请求的动态策略控制"
sidebar_position: 9
description: "ValidatingWebhook 扩展用于在资源创建、更新、删除等操作发生前对请求进行验证，以动态地实现策略控制、安全防护和合规审计。"
tags: [Kubernetes, 扩展, PartII, 学习路线]
---

# ValidatingWebhook 扩展：实例验证请求的动态策略控制

> ValidatingWebhook 是 Kubernetes 动态准入控制的核心机制，支持在 API 请求路径中灵活注入自定义校验逻辑，实现安全、合规与智能化的集群治理。

## 1. 概述 {/* #概述 */}

在 Kubernetes 中，**ValidatingWebhook**（验证型 Webhook）属于 *动态准入控制（Dynamic Admission Control）* 的一部分。它能在资源写入 etcd 之前介入 API Server 的请求处理流程，对对象内容进行**校验（Validation）**，并可以**拒绝不符合策略的请求**。

ValidatingWebhook 常见应用包括：

- 资源合规性校验（如命名规范、标签策略）
- 安全约束（如防止运行特权容器）
- 审计和风控（如禁止删除关键命名空间）
- 自定义策略扩展（如企业内部的 DevSecOps 检查）

## 2. 工作原理 {/* #工作原理 */}

1. 用户通过 `kubectl` 发起请求。
2. API Server 首先进行身份认证（Authentication）。
3. 完成鉴权（Authorization）流程。
4. 进入 Admission 控制器阶段，先执行 MutatingWebhook（可对对象进行修改）。
5. 再执行 ValidatingWebhook（对请求进行校验）。
6. 只有通过所有校验后，资源才会被写入 etcd。

ValidatingWebhook 作为最终的校验层，在 MutatingWebhook 之后执行。一旦 Webhook 返回拒绝响应，API Server 将直接中止该请求并向用户返回错误信息。

## 3. 配置结构 {/* #配置结构 */}

通过定义 ValidatingWebhookConfiguration 对象，可以注册自定义的验证逻辑。以下为典型配置示例：

```yaml
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingWebhookConfiguration
metadata:
  name: pod-policy-webhook
webhooks:
  - name: validate-pods.example.com
    clientConfig:
      service:
        name: pod-policy-webhook
        namespace: policy-system
        path: /validate
      caBundle: <CA_BUNDLE>
    rules:
      - apiGroups: [""]
        apiVersions: ["v1"]
        operations: ["CREATE", "UPDATE"]
        resources: ["pods"]
    admissionReviewVersions: ["v1"]
    sideEffects: None
    namespaceSelector:
      matchLabels:
        example.com/pod-check: "enabled"
    failurePolicy: Fail
    timeoutSeconds: 5
```

下表对关键字段进行说明：

| 字段                        | 含义                                |
| ------------------------- | --------------------------------- |
| `clientConfig`            | 指定 Webhook 的服务端点，可为 Service 或 URL |
| `rules`                   | 定义匹配哪些资源及操作（CREATE/UPDATE/DELETE） |
| `admissionReviewVersions` | 支持的 AdmissionReview API 版本        |
| `failurePolicy`           | Webhook 超时或出错时的处理策略（Ignore/Fail）  |
| `sideEffects`             | 指明 Webhook 是否有副作用                 |
| `timeoutSeconds`          | 请求超时设置                            |

## 4. Webhook 服务实现 {/* #webhook-服务实现 */}

以下 Go 处理函数只演示普通 Pod 的 CREATE、UPDATE 请求。使用匹配的 `k8s.io/api` 与 `k8s.io/apimachinery` 模块；HTTPS 服务将 `/validate` 路由到此函数。它展示对象解码、规则检查和响应封装，不是完整安全基线或可直接对外部署的服务器。

```go
package validator

import (
    "encoding/json"
    "net/http"

    admissionv1 "k8s.io/api/admission/v1"
    corev1 "k8s.io/api/core/v1"
    metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

func ValidatePods(w http.ResponseWriter, r *http.Request) {
    var in admissionv1.AdmissionReview
    if err := json.NewDecoder(r.Body).Decode(&in); err != nil ||
        in.Request == nil || in.Request.UID == "" ||
        in.APIVersion != "admission.k8s.io/v1" || in.Kind != "AdmissionReview" {
        http.Error(w, "invalid review", http.StatusBadRequest)
        return
    }
    req := in.Request
    var pod corev1.Pod
    if req.Resource.Group != "" || req.Resource.Resource != "pods" ||
        req.SubResource != "" ||
        (req.Operation != admissionv1.Create && req.Operation != admissionv1.Update) ||
        json.Unmarshal(req.Object.Raw, &pod) != nil || len(pod.Spec.Containers) == 0 {
        http.Error(w, "unexpected object", http.StatusBadRequest)
        return
    }
    out := &admissionv1.AdmissionResponse{UID: req.UID, Allowed: true}
    for _, group := range [][]corev1.Container{pod.Spec.Containers, pod.Spec.InitContainers} {
        for _, c := range group {
            sc := c.SecurityContext
            if sc != nil && sc.Privileged != nil && *sc.Privileged {
                out.Allowed = false
                out.Result = &metav1.Status{Code: 403, Message: "privileged container: " + c.Name}
            }
        }
    }
    w.Header().Set("Content-Type", "application/json")
    json.NewEncoder(w).Encode(admissionv1.AdmissionReview{
        TypeMeta: in.TypeMeta, Response: out,
    })
}
```

请求体无法解码时，HTTP 400 表示调用失败；合法请求不符合规则时返回 HTTP 200 和 `allowed:false`。返回新的 AdmissionReview，沿用协议版本与 UID，不把整个输入对象写进响应或日志。这个例子没有覆盖临时容器子资源；若目标是整体 Pod 安全边界，先评估[Pod 安全准入](../../security/cluster/13-Pod安全准入与CEL校验.md)。

## 5. 部署步骤 {/* #部署步骤 */}

先准备独立的 `policy-system` 命名空间、受信任的签发链和 Secret。服务证书 DNS SAN 要包含 `pod-policy-webhook.policy-system.svc`，只写 CN 不够。以下是端口关系示例；需替换示意镜像，确保程序确实监听 HTTPS 8443 并从挂载路径读取证书与私钥。

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: pod-policy-webhook
  namespace: policy-system
spec:
  replicas: 2
  selector:
    matchLabels:
      app: pod-policy-webhook
  template:
    metadata:
      labels:
        app: pod-policy-webhook
    spec:
      automountServiceAccountToken: false
      containers:
        - name: webhook
          image: example.com/pod-policy-webhook:v1
          ports:
            - name: https
              containerPort: 8443
          volumeMounts:
            - name: webhook-certs
              mountPath: /tls
              readOnly: true
      volumes:
        - name: webhook-certs
          secret:
            secretName: pod-policy-webhook-tls
---
apiVersion: v1
kind: Service
metadata:
  name: pod-policy-webhook
  namespace: policy-system
spec:
  selector:
    app: pod-policy-webhook
  ports:
    - port: 443
      targetPort: https
```

先确认程序能加载证书并处理验证请求，再核对 Service 后端，最后才考虑注册第 3 节配置。用可信 CA 的 PEM 字节做 Base64 编码填入占位符，不填私钥。该示例仅选择带指定标签的命名空间，策略服务本身不应落入这条规则；业务侧不能自行随意修改受控标签。生产还需就绪检查、跨故障域部署和证书轮换。

## 6. 实战示例：阻止特权容器运行 {/* #实战示例阻止特权容器运行 */}

假设业务命名空间已匹配第 3 节的选择器，控制器尝试创建的 Pod 中有一个不合规的初始化容器 `setup`，预期会看到类似事件：

```text
FailedCreate  admission webhook "validate-pods.example.com" denied the request: privileged container: setup
```

这个消息说明验证服务已经处理了请求。此时改大超时时间或修复 Service 端口都不能解决对象本身的问题。应检查生成该 Pod 的模板、注入结果和相关权限需求。

## 7. 高级特性 {/* #高级特性 */}

匹配同一请求的多个验证 Webhook 可以并行调用，不能设计成“验证器 B 等 A 写完字段”。验证阶段不会修改对象；依赖默认字段的检查要以修改阶段结束后的实际对象为准。修改配置也要给各 API Server 的观察与缓存留时间。

## 8. 调试与测试 {/* #调试与测试 */}

```bash
kubectl get validatingwebhookconfiguration pod-policy-webhook -o json |
  jq '.webhooks[] | {name,service:.clientConfig.service,rules,namespaceSelector,failurePolicy,timeoutSeconds}'
kubectl -n policy-system get svc pod-policy-webhook -o yaml
kubectl -n policy-system get endpointslice -l kubernetes.io/service-name=pod-policy-webhook
kubectl -n policy-system logs -l app=pod-policy-webhook --since=10m --prefix
```

### 8.1 明明进程在监听，为什么 API Server 仍然调用失败

按路径定位。没有可用端点时检查 selector、容器就绪和命名端口；连接拒绝时比较 EndpointSlice 的端口与程序实际监听端口；TLS 报主机名错误时核对服务引用对应的 SAN；返回 404 时核对 `/validate`。从运维机访问成功不能证明控制面网络可达，证书可信也不意味着路径正确。

如果所有副本都退出，而修复该服务所需的 Pod 创建也被同一个 `Fail` 规则拦截，就会形成自依赖。检查命中范围和恢复路径，避免通过放宽全群安全策略来掩盖这个问题。参见[避免准入死锁](https://kubernetes.io/docs/concepts/cluster-administration/admission-webhooks-good-practices/)。

证书续签后仍失败，继续核对[注入来源、过渡信任包和各副本的实际证书](../01-api-operators/08-Admission-Webhook扩展.md)。这里要验证的是 `pod-policy-webhook.policy-system.svc`，不是节点 IP，也不是示例中另一套修改型 Webhook 的服务名。

## 9. 最佳实践 {/* #最佳实践 */}

- 为每个 Webhook 指定明确的 `rules` 范围，避免拦截过多请求。
- 设置合理的 `timeoutSeconds`（推荐 5s 以内）。
- 对强制规则明确评估漏检风险与不可用影响；先隔离作用域和保障验证服务可用性，再决定调用异常时的策略。
- 配置 readiness/liveness 探针，防止 API Server 卡死。
- 保证幂等性：Webhook 逻辑应可重复执行。

## 10. 总结 {/* #总结 */}

ValidatingWebhook 是 Kubernetes 动态策略控制的重要组成部分。通过它，开发者无需修改核心代码即可在 API 请求路径中注入自定义验证逻辑，实现安全、合规和智能化的集群管理。

它代表了云原生系统的一个关键趋势：**策略即代码（Policy as Code）**。

## 11. 参考资料 {/* #参考文献 */}

1. [Kubernetes 官方文档：Validating Admission Webhooks - kubernetes.io](https://kubernetes.io/docs/reference/access-authn-authz/extensible-admission-controllers/)
2. [Gatekeeper Policy Controller - github.com](https://github.com/open-policy-agent/gatekeeper)
3. [CNCF Policy Working Group - github.com](https://github.com/cncf/tag-security/tree/main/policy)
4. [Kyverno - Kubernetes Policy Engine - kyverno.io](https://kyverno.io/)
