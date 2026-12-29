---
title: "使用 Helm 管理 Kubernetes 应用"
sidebar_label: "02. 使用 Helm 管理 Kubernetes 应用"
sidebar_position: 2
description: "Helm 是 Kubernetes 的包管理工具，简化了应用的部署和管理过程。"
tags: [Kubernetes, 部署应用, PartII, 学习路线]
---

# 使用 Helm 管理 Kubernetes 应用

> 真正掌握 Helm，意味着你能用工程化思维驾驭 Kubernetes 应用的全生命周期，让复杂部署变得优雅可控。

[Helm](https://helm.sh/) 作为 Kubernetes 生态中最主流的包管理工具，极大简化了应用部署、升级与回滚流程。通过 Chart 模板化机制，开发者能够高效复用和分享可配置的应用包，实现声明式、自动化的集群管理。

## 1. Helm 的历史与定位 {/* #helm-的历史与定位 */}

Helm 最初由 Deis 公司于 2015 年发布，后捐赠给 CNCF，成为 Kubernetes 生态系统中最早孵化的项目之一。Helm 的出现主要解决了以下痛点：

- Kubernetes YAML 文件繁杂冗长，应用通常包含多个对象（如 Deployment、Service、Ingress 等）。
- 不同环境（dev/staging/prod）参数差异大，配置管理复杂。
- 缺乏统一的打包与版本管理机制，应用升级与回滚难度较高。

Helm 提供了如下核心能力：

- Chart 打包机制：将一组 Kubernetes 资源定义封装为 Chart。
- 模板渲染系统：支持参数化配置，灵活适配不同环境。
- Release 生命周期管理：记录发布历史，在资源与数据兼容的前提下可回退版本。

> Helm 3 版本移除了 Tiller（集群端服务），实现完全客户端化，提升了安全性与易用性。

## 2. Helm 的架构与工作原理 {/* #helm-的架构与工作原理 */}

Helm 主要由三部分组成：Helm CLI、Chart Repository 和 Kubernetes API Server。下图展示了 Helm 的工作流程：

```mermaid
flowchart LR
    A[Helm CLI] --> B[Chart Repository]
    A --> C[Template Rendering]
    C --> D[Kubernetes API Server]
    D --> E[Cluster]
    E --> F[Pods / Services / Ingress]

    B -->|Helm repo add / update| A
    A -->|helm install / upgrade / rollback| D
```

安装时，CLI 可以从仓库取包或读取本地目录，将参数与模板渲染成清单，通过 Kubernetes API 创建资源。后续副本如何补齐由对应控制器负责，Helm 本身不在集群里持续监听。

## 3. Helm 的基本概念 {/* #helm-的基本概念 */}

下表简要说明 Helm 的核心概念及其作用。

| 概念           | 说明                                 |
| -------------- | ------------------------------------ |
| Chart          | 应用包，包含模板、配置和元数据        |
| Release        | Chart 的一次部署实例                  |
| Values.yaml    | 用户配置文件，覆盖默认值              |
| Templates/     | 存放 Kubernetes YAML 模板             |
| Chart.yaml     | Chart 元信息（名称、版本、依赖等）    |
| Repository     | 存储和分发 Chart 的仓库               |

## 4. Helm 基本命令示例 {/* #helm-基本命令示例 */}

假设已有一个本地包 `./db-operator`，并且在 `db-system` 有一个名为 `db-controller` 的 Helm Release。先分清“手里的包”和“已经发布的记录”。

```bash
helm show chart ./db-operator
helm show crds ./db-operator
helm history db-controller -n db-system
helm status db-controller -n db-system
```

前两条读本地包，后两条依赖当前集群上下文和权限。若包里显示 2.0 而发布记录仍是 1.8，可能只是下载了新版。即使版本相同，也还需比较实际参数、渲染清单与运行中的镜像。完整命令见[Helm 命令详解](../../commands/07-helm命令详解.md)。

## 5. Helm Chart 结构示例 {/* #helm-chart-结构示例 */}

下方展示了一个典型 Helm Chart 的目录结构。建议每个 Chart 独立维护，便于版本管理与复用。

```text
mychart/
├── Chart.yaml
├── values.yaml
├── crds/
│   └── databases.yaml
├── templates/
│   ├── deployment.yaml
│   ├── service.yaml
│   └── _helpers.tpl
└── charts/
```

其中 `_helpers.tpl` 用于复用模板逻辑。`crds/` 则不同：[此目录中的 CRD](https://helm.sh/docs/chart_best_practices/custom_resource_definitions/)不经过普通模板渲染，安装时先处理，遇到已有定义会跳过。常规升级与卸载不替你升级或删除这里的 CRD。一个定义可能服务多个命名空间的多个实例，不能让其中一次发布隐式重置所有实例的接口。

这条规则不能直接套给 `templates/` 中渲染的 CRD、Operator 自行安装的对象或由独立工具管理的定义。先找实际安装路径，再确定升级责任。

## 6. Helm 模板渲染机制 {/* #helm-模板渲染机制 */}

Helm 使用 Go Template 语法，通过 `{{ }}` 表达式实现动态变量替换。如下示例展示了 ConfigMap 的模板写法：

```text
apiVersion: v1
kind: ConfigMap
metadata:
  name: {{ .Release.Name }}-config
data:
  app_env: {{ .Values.env | quote }}
```

你可以使用如下命令在本地渲染并查看结果：

```bash
helm template demo ./mychart --set-string env=dev
```

> `.Values` 代表来自 values.yaml 的配置，`.Release` 则是 Helm 内部的上下文对象。

## 7. Helm 的最佳实践 {/* #helm-的最佳实践 */}

在实际项目中，建议遵循以下 Helm 使用规范：

### 7.1 目录规范化 {/* #目录规范化 */}

- 使用语义化版本号（如 1.0.0）。
- 每个 Chart 独立维护 Chart.yaml 和 values.yaml。

### 7.2 参数管理 {/* #参数管理 */}

- 避免在模板中硬编码参数。
- 通过 values.yaml 管理环境变量。
- 使用 `--set` 或 `--values` 覆盖默认配置。

### 7.3 安全与权限 {/* #安全与权限 */}

- 避免使用 Helm 2 中的 Tiller。
- 使用 RBAC 控制 Helm 操作权限。
- 不在 Chart 中包含敏感数据（如密码、Token）。

### 7.4 自动化集成 {/* #自动化集成 */}

- 使用 CI/CD（如 GitHub Actions、Argo CD）自动化发布。
- 与 GitOps 工作流结合，确保部署过程可追溯。

### 7.5 版本与依赖管理 {/* #版本与依赖管理 */}

- 使用 `helm dependency update` 管理子 Chart。
- 在 Chart.yaml 中声明依赖项。

## 8. Helm 与 GitOps 的结合 {/* #helm-与-gitops-的结合 */}

Helm 常被集成到 GitOps 工具链（如 Argo CD、FluxCD）中，实现声明式部署。下图展示了 Helm 与 GitOps 的协作流程：

```mermaid
flowchart TD
    A[Git 中的 Chart 和参数] --> B[GitOps 控制器]
    B --> C[Kubernetes Cluster]
    C --> D[Deployed Application]
    D -->|状态反馈| B
```

若工具仅调用 Helm 渲染清单，再自己负责同步，集群里就不一定有对应的 Helm Release。这时应追踪 Git 修订和同步状态。若工具实际执行了 Helm 安装，还要核查发行历史。只改集群里的对象而没改期望来源，下一次同步可能重新覆盖它。

## 9. 总结 {/* #总结 */}

Helm 是 Kubernetes 生态中不可或缺的应用管理工具，具备如下优势：

- 模板化与参数化能力，提升部署灵活性；
- 应用版本管理与回滚，保障集群稳定性；
- 丰富的 Chart 仓库体系，便于复用与分享；
- 与 GitOps 深度集成，实现声明式交付。

对开发者而言，熟练掌握 Helm 是从「会部署 YAML」到「懂得应用管理与发布」的重要跃迁。
