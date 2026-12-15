---
title: "GitLab CI YAML、Stage、Rule 与变量"
sidebar_label: "02. YAML、Stage、Rule 与变量"
sidebar_position: 2
description: "掌握 .gitlab-ci.yml、default、extends、workflow/rules、变量优先级和输入校验。"
tags: [GitLab CI, YAML, Rules, Variables, Pipeline]
---

# GitLab CI YAML、Stage、Rule 与变量

## 1. 最小示例

```yaml
stages: [test, build]

default:
  image: "$CI_EXECUTION_IMAGE"

test:
  stage: test
  script:
    - ./scripts/test.sh
```

`CI_EXECUTION_IMAGE` 应由受控配置提供完整的已批准镜像Digest引用；没有该值时不能直接运行。脚本进入仓库并单独测试，不能把省略号当成可拉取的Digest。

## 2. Workflow 与 Job Rules

`workflow:rules` 决定是否创建 Pipeline，Job `rules` 决定 Job 是否进入该 Pipeline。混用旧式条件和 Rules 容易产生重复 Push/MR Pipeline。

## 3. 变量

变量可能来自 YAML、项目/组、Schedule、Trigger 和手工输入。优先级和扩展行为以当前 GitLab 版本为准，关键配置在 Job 开始时输出来源摘要但不输出 Secret。

## 4. 输入校验

环境、区域、操作类型使用白名单。不能把变量直接拼接为 Shell 命令或文件路径。

## 5. Reuse

`extends`、Anchor 和 Include 可以复用，但多层继承会让最终 Job 难以解释。使用 CI Lint/合并后的配置视图验证实际结果。

## 6. allow_failure

仅对明确非阻断检查使用，并在 UI/指标中保持可见。不要把核心安全扫描和部署验证设为无条件允许失败。

## 7. 配置有三个不同的求值阶段

先解析 Include/继承与输入，形成有效配置；再由 `workflow:rules` 决定是否创建流水线；最后由Job规则决定任务是否加入。Runner执行脚本时才生成的文件和dotenv值，不能回到过去决定当前流水线的创建规则。

以下示例选择“有MR时运行MR流水线，否则运行分支Push流水线”，避免同一个Push同时进入两条路径：

```yaml
workflow:
  rules:
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event"'
    - if: '$CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS && $CI_PIPELINE_SOURCE == "push"'
      when: never
    - if: '$CI_PIPELINE_SOURCE == "push" && $CI_COMMIT_BRANCH'
    - when: never
```

规则按顺序匹配。该例刻意不接收Tag、Schedule和API来源；需要它们时应增加明确分支，而不是把最后一条改成无条件允许。条件必须按GitLab支持的预定义变量与求值阶段解释。[Workflow规则](https://docs.gitlab.com/ci/yaml/workflow/)、[变量可用阶段](https://docs.gitlab.com/ci/variables/predefined_variables/)。

| 输入情形 | 预期创建结果 |
| --- | --- |
| 分支Push，没有开放MR | 分支流水线 |
| 分支Push，已有开放MR | 阻止这条Push流水线，MR事件走第一条 |
| Schedule或Tag | 此示例不创建 |

表是规则推演，不是一次真实GitLab运行日志。验证时在配置编辑器检查合并结果，再用目标来源的测试流水线核对Job是否存在。只检查YAML合法，无法证明规则语义满足需求。

## 8. 理解检查与答案

**问题：在脚本里写入DEPLOY=true，能否让同一条流水线补建一个已被rules排除的Job？**

答案：不能。创建任务图发生在脚本运行之前；运行结果需要通过后续任务数据或另一条受控流水线消费。

**问题：最终Job配置与局部YAML不同，先看哪里？**

答案：先看合并配置，检查Include、extends、默认值和变量来源；不能只凭当前文件里的一小段断定实际行为。
