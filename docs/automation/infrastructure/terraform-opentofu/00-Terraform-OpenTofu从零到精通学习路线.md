---
title: "Terraform/OpenTofu 从零到精通学习路线"
sidebar_label: "00. Terraform/OpenTofu 学习路线"
sidebar_position: 0
description: "从 IaC、HCL、Provider 和依赖图开始，逐步掌握 Plan/Apply、State、Backend、Module、重构、测试、安全与联合交付。"
tags: [Terraform, OpenTofu, IaC, HCL, 自动化, 学习路线]
---

# Terraform/OpenTofu 从零到精通学习路线

Terraform 和 OpenTofu 用声明式配置描述资源期望状态，通过 Provider 读取真实状态、计算差异并调用外部 API。精通的核心不是会写 Resource，而是能安全管理 State、升级 Provider、重构地址、处理漂移和并发变更。

## 1. 学习顺序

| 阶段 | 文章 | 能力 |
| --- | --- | --- |
| 1 | [IaC 定位、架构与工具边界](./01-IaC定位架构与工具边界.md) | 区分 IaC、配置管理和 GitOps |
| 2 | [安装、CLI、Provider 与 Init](./02-安装CLI-Provider与Init.md) | 建立锁定版本和可信 Provider 环境 |
| 3 | [HCL、类型、变量、Local 与 Output](./03-HCL类型变量Local与Output.md) | 编写可验证、接口明确的配置 |
| 4 | [Resource、Data、依赖图与生命周期](./04-Resource-Data依赖图与生命周期.md) | 解释资源地址、图执行和替换传播 |
| 5 | [Plan、Apply、Refresh 与 Destroy](./05-Plan-Apply-Refresh与Destroy.md) | 建立审查、保存 Plan 和销毁门禁 |
| 6 | [State、Backend、锁与恢复](./06-State-Backend锁与恢复.md) | 治理共享 State、并发、备份和恢复 |
| 7 | [Module、环境、版本与复用](./07-Module环境版本与复用.md) | 设计小接口 Module 和环境边界 |
| 8 | [Import、Moved、Removed、重构与漂移](./08-Import-Moved重构与漂移.md) | 安全接管资源、迁移地址并交接所有权 |
| 9 | [测试、CI、Policy 与安全](./09-测试CI-Policy与安全.md) | 建立自动检查、权限和变更门禁 |
| 10 | [性能、升级与故障排查](./10-性能升级与故障排查.md) | 定位锁、Provider、API 和图瓶颈 |
| 11 | [Terraform、Ansible 与 Kubernetes 综合项目](./11-Terraform-Ansible-Kubernetes综合项目.md) | 串联资源创建、配置和应用交付 |

## 2. 核心路径

```mermaid
flowchart LR
    C["HCL Config"] --> G["Dependency Graph"]
    S["Prior State"] --> P["Plan"]
    R["Remote APIs"] --> P
    G --> P
    P --> A["Apply"]
    A --> PR["Provider RPC"]
    PR --> R
    PR --> NS["New State"]
```

## 3. 工具选择

团队选择 Terraform 或 OpenTofu 后，应固定 CLI、Provider、Module、Backend 和流水线版本。两者存在共同历史但会独立演进，不应假设任意版本可无风险交替操作同一 State。

示例默认使用 `terraform`，OpenTofu 对应命令通常为 `tofu`；具体参数以所选版本官方文档为准。

### 3.1 正式版本不等于能力完全相同

2026-12-03 核对的正式补丁为 Terraform 1.17.3 和 OpenTofu 1.13.11。
它们不是可比较大小的同一版本序列，不能因为命令相似，就让两套 CLI 轮流写同一份生产 State。
[Terraform 发行](https://github.com/hashicorp/terraform/releases/tag/v1.17.3)、
[OpenTofu 发行](https://github.com/opentofu/opentofu/releases/tag/v1.13.11)。

OpenTofu 1.13 已移除 Provisioner 的 WinRM 支持，Windows ARM64 的 CLI 发行也不代表所有 Provider 都有对应二进制。
该系列的内置 Lint 与 Symbol Libraries 仍属实验能力，不作为本路线的稳定配置基线。
详见 [1.13 行为变化](https://opentofu.org/blog/opentofu-1-13-0/)。

## 4. 掌握标准

- [ ] 能从资源地址解释 State 与远端对象映射。
- [ ] Provider 和 Module 版本锁定且来源可信。
- [ ] Plan 与 Apply 使用同一源码、变量和锁文件。
- [ ] State 远程存储、访问最小化、加密、锁、版本和恢复演练明确。
- [ ] 能解释 Terraform 与 OpenTofu 在加密、测试和临时值等能力上的版本边界。
- [ ] `sensitive` 不被误解为 State 加密。
- [ ] 重构使用 Moved/Import 等受控机制，不靠手工改 State。
- [ ] 漂移、部分 Apply、锁遗留和 Provider 升级都有 Runbook。
- [ ] 高风险 Replace/Destroy 经过审批和业务验收。

## 5. 官方资料

- [Terraform Documentation](https://developer.hashicorp.com/terraform/docs)
- [OpenTofu Documentation](https://opentofu.org/docs/)
