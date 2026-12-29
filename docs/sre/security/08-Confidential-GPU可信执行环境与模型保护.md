---
title: "Confidential GPU 可信执行环境与模型保护"
sidebar_label: "08. Confidential GPU"
sidebar_position: 8
description: "理解 CPU TEE、GPU 受保护模式、Attestation、密钥发布和 DMA 边界，评估机密计算的能力与限制。"
tags: [Confidential Computing, GPU, TEE, Attestation, 模型保护]
---

# Confidential GPU 可信执行环境与模型保护

## 1. 要保护什么

机密计算主要保护“使用中的数据”，与静态存储加密和传输加密组成三种状态：

```text
At Rest：对象/磁盘加密
In Transit：TLS/IPsec
In Use：CPU/GPU可信执行与受保护内存
```

目标通常是降低宿主管理员、Hypervisor 或物理总线观察模型权重和输入数据的能力。

## 2. 信任链

```text
Hardware Root of Trust
→ Firmware/Boot Measurement
→ CPU TEE Guest
→ GPU Device/Firmware受保护状态
→ Attestation Evidence
→ Verifier验证Policy
→ KMS只向合格实例释放模型密钥
```

没有 Attestation 验证和条件密钥发布，仅打开某个“Confidential Mode”不能建立端到端保护。

## 3. CPU 与 GPU 边界

CPU TEE 保护 VM 内存，GPU 通过 PCIe/DMA 与 Guest 交互。需要防止未受保护 Bounce Buffer、错误 IOMMU 映射或 Host Driver 看到明文。具体方案可能使用加密链路、受保护 BAR/显存和可信 Driver/Firmware，能力随硬件代际变化。

## 4. Attestation

Verifier 检查证据签名、芯片身份、Firmware/TCB 版本、Debug 状态和测量值，并应用 Policy。证据有有效期和防重放要求；Verifier/KMS 自身也是高价值控制面。

### 4.1 证明材料有效，不等于执行环境一定符合你的要求

例如 Evidence 签名通过，只说明材料来自相应可信签发链，Verifier 还需判断是否是本次挑战、允许的设备/TCB、非调试模式，以及 CPU Guest 与 GPU 是否按目标方案正确绑定。直接接受任意合法设备报告，会把“真实硬件”误当成“被允许的工作负载”。

密钥释放应绑定被验证的实例与受保护会话，避免拿合格实例的报告为另一实例请求密钥。模型/应用制品身份、允许的操作与退出清理也需纳入方案；硬件证明本身不自动审查模型代码。具体报告字段、CPU/GPU 组合与传输保护由目标硬件/固件实现决定，不能用一张通用信任链替代支持矩阵。

## 5. 模型加载

实际部署类型与平台矩阵见 [NVIDIA Confidential Computing 文档](https://docs.nvidia.com/confidential-computing/)。CPU TEE Guest 是其中一类参考边界，不代表机密裸金属、机密虚拟机与机密容器使用完全相同的信任模型。

```text
加密模型对象
→ 受保护实例启动
→ 完成CPU/GPU Attestation
→ KMS发放短期解密密钥
→ 在受保护内存中解密/加载
→ 禁止明文写入普通Cache和日志
```

Tokenizer、自定义代码、Checkpoint 和输出同样需要定义保护边界。

## 6. 性能与功能限制

机密模式可能影响 P2P、RDMA、Profiler、Debug、MIG、Live Migration 或性能。目标版本的支持矩阵必须逐项验证。无法使用详细 Profiler 会改变故障排查方法，需要更多 Guest 内可观测性。

## 7. 不解决的问题

机密计算不保证模型代码无漏洞、不阻止授权用户滥用输出、不替代身份、配额、供应链签名和应用安全。Guest 内部被攻破后，TEE 仍可能保护攻击者控制的工作负载。

### 7.1 迁移到自建集群：为什么拿到令牌却解不开模型

把同一份加密权重挂到两个 Pod。两者都通过工作负载身份从对象存储读到了密文，都使用指定的 RuntimeClass，但只有一个实例能解密。区分三个判断：

1. 身份服务回答“哪个应用可以读哪个对象”。拿到密文不代表节点满足可信策略。
2. 运行时按 handler 创建隔离环境。普通沙箱可以缩小宿主机暴露面，但名字里写着 confidential 不是证明。
3. 在[采用 Trustee 的实现](https://confidentialcontainers.org/docs/attestation/)中，验证方核验带新鲜度约束的证据，对照参考值和策略；密钥服务再按资源策略决定是否向通过证明的环境释放秘密。需要保护显存时，另查设备证明及设备与受信环境的绑定，不能凭 CPU 证明推断。

**问题：** 更新节点固件后，新实例仍能读取密文，但全部在取密钥时失败，旧实例却正常。能直接把新度量值加入白名单吗？

**答案：** 不能。先区分没有取得证据、证据校验失败和资源策略拒绝，再对照固件来源、受支持的可信计算基版本、参考值发布及策略生效时间。旧实例可能一直在用已经释放的密钥。用新会话验证合规版本可以重新取钥、不合规版本仍被拒绝；记录决策编号和失败阶段，不在日志里保留密钥。

## 8. 验收

- 错误 TCB/Debug/过期证据无法获取密钥；
- Host 侧看不到明文模型文件；
- 重启和扩容重新完成 Attestation；
- 密钥撤销和轮换有效；
- 性能、P2P、网络和故障恢复符合 SLO；
- 日志、Core Dump、Cache 不泄露明文。

参考：[Confidential Computing Consortium](https://confidentialcomputing.io/)、[NVIDIA Confidential Computing](https://www.nvidia.com/en-us/data-center/solutions/confidential-computing/)。
