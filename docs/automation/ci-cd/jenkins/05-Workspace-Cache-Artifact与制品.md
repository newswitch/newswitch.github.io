---
title: "Jenkins Workspace、Cache、Artifact 与制品"
sidebar_label: "05. Workspace、Cache 与制品"
sidebar_position: 5
description: "区分 Workspace、Stash、Cache、构建归档和外部制品仓库，建立不可变交付和保留策略。"
tags: [Jenkins, Workspace, Cache, Artifact, Harbor]
---

# Jenkins Workspace、Cache、Artifact 与制品

## 1. 区别

| 对象 | 生命周期 | 用途 |
| --- | --- | --- |
| Workspace | 单个 Agent/任务附近 | 源码和临时构建文件 |
| Stash | Pipeline 内短期 | Stage 间少量文件传递 |
| Cache | 可复用、可丢失 | 依赖和编译加速 |
| Artifact Archive | 构建记录 | 测试报告和小型证据 |
| 制品仓库 | 跨环境长期 | 包、镜像、SBOM 和签名 |

## 2. Workspace

任务不能依赖上次残留。构建前使用干净目录，结束清理但先上传所需证据。并行构建不共享可写 Workspace。

## 3. Cache

Cache Key 包含依赖锁、平台和工具链。Cache Miss 只影响速度，不能改变产物语义；不缓存 Secret 和未验证执行结果。

## 4. 制品

一次构建，多环境晋级。使用版本和 Digest，不在生产重新构建。制品关联 Commit、构建号、测试、SBOM 和签名。

## 5. 保留

构建日志、测试报告、制品和缓存使用不同保留策略。清理前保护当前生产和回滚版本。

## 6. 换一个Agent就暴露出的隐含依赖

假设Build在Agent A生成`dist/release.json`，Deploy在Agent B开始。B不会自动拥有A的Workspace；需要明确传输，而不是依赖两台机器恰巧挂了同一目录。

```groovy
// 位于已经分配Workspace的构建上下文
stash name: 'candidate-metadata', includes: 'dist/release.json'

// 位于后续Agent的Workspace上下文
unstash 'candidate-metadata'
```

这是Pipeline内部少量文件传递示例，不是完整发布脚本。大镜像和长期发布物进入外部制品库，元数据记录不可变Digest与来源。Stash/Archive实际存储位置还受Artifact Manager等插件配置影响，不能假定全部都在Controller本地磁盘。[Stash语义](https://www.jenkins.io/doc/pipeline/steps/workflow-basic-steps/#stash-stash-some-files-to-be-used-later-in-the-build)。

Cache可以缺失或被淘汰，Workspace可以重建，发布物却必须在承诺的保留期内可重新取得。用相同提交分别在干净与热缓存环境构建，比较输入和产物身份，能发现未声明依赖；结果不一致时先修构建模型，而不是永远不清缓存。

## 7. 理解检查与答案

**问题：下一阶段找不到文件，是否应该给所有Agent共享一个可写目录？**

答案：不应直接这样解决。先定义产物传递契约；共享可写目录会引入竞争、旧文件污染和权限泄露。

**问题：成功归档构建报告，是否已经备份生产镜像？**

答案：不是。报告、镜像与恢复材料是不同对象，需要分别核对存储、引用、权限和保留策略。
