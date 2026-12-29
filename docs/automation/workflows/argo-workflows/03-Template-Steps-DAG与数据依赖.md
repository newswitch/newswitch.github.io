---
title: "Argo Workflows Template、Steps、DAG 与数据依赖"
sidebar_label: "03. Template、Steps 与 DAG"
sidebar_position: 3
description: "用 Container、Script、Steps、DAG、Depends 和循环正确建模任务依赖与失败传播。"
tags: [Argo Workflows, Template, Steps, DAG, Depends]
---

# Argo Workflows Template、Steps、DAG 与数据依赖

## 1. Template 是节点定义

Template 可以运行 Container/Script，也能组合 Steps、DAG、Resource、Suspend 等行为。`entrypoint` 指向工作流入口；调用模板时通过 Arguments 传入参数。

## 2. Steps 与 DAG

| 形式 | 适用场景 | 特点 |
| --- | --- | --- |
| Steps | 顺序阶段、阶段内并行 | 直观表达流水线 |
| DAG | 复杂依赖和最大并行 | 可依据上游状态决定分支 |

```yaml
templates:
  - name: pipeline
    dag:
      tasks:
        - name: prepare
          template: prepare
        - name: infer
          dependencies: [prepare]
          template: infer
        - name: evaluate
          dependencies: [infer]
          template: evaluate
```

## 3. 控制依赖与数据依赖

“A 完成后 B 才能运行”是控制依赖；“B 读取 A 产生的数据”还需要参数或 Artifact。只画 DAG 不会自动把文件从一个 Pod 传给另一个 Pod。

小标量用 Output Parameter；大文件上传 Artifact Repository，再由下游按引用下载。共享 PVC 会引入并发、拓扑和清理问题，不能默认适合所有任务。

## 4. 失败传播

默认依赖通常要求上游成功。使用增强依赖表达式时，应明确 Succeeded、Failed、Errored、Skipped 等状态。不要把失败节点条件写成“总能继续”，导致错误被吞掉。

业务验证失败应返回非零退出码或明确状态，不能只打印 `failed` 后以 0 退出。

### 4.1 上游没有运行，为什么下游仍可能启动

Argo 的增强 `depends` 里，只写任务名 `extract`，兼容语义是 `extract.Succeeded || extract.Skipped || extract.Daemoned`。严格要求提取成功才可发布，就写 `extract.Succeeded`。同一 DAG 的任务不要混用 `dependencies` 和 `depends`。

| 事件 | 节点结果 | 对下游的含义 |
|---|---|---|
| 提取的 `when` 判断为假 | Skipped | 节点没执行，不能假设文件存在 |
| 发布的 `depends` 不成立 | Omitted | 依赖决定它无需执行，不是等待调度 |
| 主容器按业务约定以非零码退出 | Failed | 先查主容器、输入，再决定是否重试 |
| 执行器处理输出时发生错误 | 可能是 Error | 依赖里使用 `.Errored`，要查输出与执行器 |

默认 DAG 遇到失败会停止安排新的任务，已经运行的任务可以继续结束。若要求独立分支仍然完成，再评估 `failFast: false`；它不把失败改成成功，也不生成缺失文件。对照[增强依赖语义](https://argo-workflows.readthedocs.io/en/latest/enhanced-depends-logic/)。

## 5. 循环和动态扇出

循环可按列表/参数创建多个节点。对输入数量设上限，结合 Workflow Parallelism，防止一次输入生成数万个 Pod。输出汇总要处理部分失败、顺序不确定和重复运行。

### 5.1 让一个节点决定后面有多少份工作

下面是完整的 Workflow 结构示例。`plan` 把 JSON 数组写到标准输出；`map` 每次收到一个值；`summarize` 接收整组小结果。这里有意让进程只输出数据，诊断文字应走标准错误，避免污染 JSON。

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  generateName: report-
  namespace: batch
spec:
  serviceAccountName: report-runner
  entrypoint: pipeline
  parallelism: 2
  templates:
    - name: pipeline
      dag:
        tasks:
          - name: plan
            template: list-shards
          - name: map
            depends: "plan.Succeeded"
            template: compute
            withParam: "{{tasks.plan.outputs.result}}"
            arguments:
              parameters:
                - name: shard
                  value: "{{item}}"
          - name: summarize
            depends: "map.Succeeded"
            template: check
            arguments:
              parameters:
                - name: results
                  value: "{{tasks.map.outputs.result}}"
    - name: list-shards
      container:
        image: python:3.13-slim
        command: ["python", "-c"]
        args: ['print("[0,1,2]")']
    - name: compute
      inputs:
        parameters:
          - name: shard
      container:
        image: python:3.13-slim
        command: ["python", "-c"]
        args: ["import sys; print(int(sys.argv[1]))", "{{inputs.parameters.shard}}"]
    - name: check
      inputs:
        parameters:
          - name: results
      container:
        image: python:3.13-slim
        command: ["python", "-c"]
        args:
          - |
            import json, sys
            ids = sorted(map(int, json.loads(sys.argv[1])))
            if ids != [0, 1, 2]:
                sys.exit("unexpected shard list")
            print("verified:", ids)
          - "{{inputs.parameters.results}}"
```

预期汇总输出 `verified: [0, 1, 2]`。这里假设 `batch` 已有具备执行器所需权限的 `report-runner`。把第三项换成 1，三个计算节点仍可能都成功，但汇总应拒绝 `[0, 1, 1]`。检查的是预期集合与重复项，不是三个进程的退出码。实际清单可由独立输入快照提供。

### 5.2 一千个大文件，应该传文件还是传路径

若每片 100 MiB，汇总输入约 97.7 GiB，不能直接塞进参数。上游只返回对象键、版本和摘要，内容放在制品仓库。每组至多合并 10 份，则第一层 100 个输出，第二层 10 个，最后 1 个。限制每个节点同时打开的文件数，换来多轮读写；若不压缩且每轮都完整重写，三层总读取量约为原数据的三倍，还要计写入。

逐级合并要求运算可分解。求平均值要传各组的总和和条数；两组分别有 1 条值 100 和 9 条值 0，直接平均两组均值得 50，正确结果是 10。如果只是让下游按清单并行读取，发布索引文件可能比物理合并更合适。

对照 [ACK 动态扇出与汇总](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-argo-workflows-to-orchestrate-dynamic-dag-fan-in-and-fan-out-tasks)、[批量数据处理](https://help.aliyun.com/zh/ack/ack-managed-and-ack-dedicated/user-guide/use-argo-workflows-for-batch-data-processing) 和[并行容量](./07-资源调度GPU与并行容量.md)。

## 6. 设计检查

- 每个节点输入、输出、超时和副作用明确；
- 依赖只表达必要约束，避免全串行；
- 失败、跳过和取消路径可预测；
- 节点可单独测试和重复执行；
- 任务图规模在 API 与 Controller 容量范围内。
