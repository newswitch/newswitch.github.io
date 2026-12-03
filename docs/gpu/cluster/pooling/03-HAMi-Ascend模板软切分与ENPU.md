---
title: "HAMi Ascend 模板切分、软切分与 ENPU"
sidebar_label: "03. HAMi Ascend 模板切分、软切分与 ENPU"
sidebar_position: 3
description: "比较 HAMi 的 template、hami-core、enpu 三种昇腾接入方式，解释驱动模板、运行时配额、A2/A3 配套、DIE 与策略约束、HBM 换出和分配回收。"
tags: [HAMi, Ascend, vNPU, ENPU, vCANN-RT, 910B]
---

# HAMi Ascend 模板切分、软切分与 ENPU

“HAMi 支持昇腾”并不是一个足够明确的部署条件。同一资源入口后面可能使用驱动模板，也可能使用不同运行时库控制 HBM 和计算份额。它们会改变实际分配对象、容器交付、支持矩阵与回收机制。

本文对应 2026-12-03 查阅的 HAMi `v2.11.0` 文档；主仓库已有 `v2.11.1` 正式补丁，但主 Chart、Ascend Device Plugin、DRA Driver 与运行时库分别发布，不能用主项目一个版本号代表所有组件。[昇腾共享指南](https://project-hami.io/docs/userguide/ascend-device/enable-ascend-sharing)、[正式补丁](https://github.com/Project-HAMi/HAMi/releases/tag/v2.11.1)。

## 1. 三种模式改变哪一层

| 模式 | 执行机制 | 分配与交付重点 |
| --- | --- | --- |
| template | 驱动支持的虚拟化模板 | 选择能满足需求的模板，交付对应实例 |
| hami-core | `libvnpu.so` 拦截运行时调用 | 将资源预算交给软切分控制库 |
| enpu | vCANN-RT 配额与策略控制 | 交付匹配的运行时、配置与设备访问 |

template 并不是“填写多少 MiB 就得到完全相同容量”的连续切分；若请求介于两个模板之间，可能按满足条件的最小模板分配，形成取整和碎片。软切分避免相同的模板取整，但仍受设备总量、运行时限制和模型峰值约束。

三者不能简单排列为“旧、中、新，后者全面替代前者”。先判断模型是否需要多设备、是否可信共享、是否需要更强硬件边界，再选实现。

## 2. 一次 ENPU 请求的控制与执行

```mermaid
flowchart TD
    A["Pod 请求：数量、HBM、计算配额"] --> B["HAMi 准入与模式选择"]
    B --> C["调度：节点、物理 DIE、已有策略"]
    C --> D["Ascend 插件：分配与注入配置"]
    D --> E["匹配的 vCANN-RT / CANN"]
    E --> F["应用实际分配 HBM 与执行算子"]
    F --> G["退出、回收与库存核对"]
```

调度层批准预算，执行层约束真实调用。批准不等于控制库已经正确加载；查询命令能列出设备，也不证明算子、图捕获和 HCCL 都走受支持路径。

主 Chart 中启用 Ascend 支持不等于自动部署好所有节点插件。必须分别检查管理控制器、设备插件、容器 RuntimeClass 与控制库的部署所有者，避免重复创建 DaemonSet 或覆盖不匹配的宿主运行时文件。

## 3. A2 与 A3 配套不能混用

以下仅是上述指南的 ENPU 配套行，不是整个 CANN 产品的完整兼容矩阵：

| 设备 | 任务镜像 CANN | 节点 HDK |
| --- | --- | --- |
| A2 / 910B | 8.5.0 或 9.1.0 | 25.5.0 或以上，仍需满足对应配套 |
| A3 / 910C | 8.5.0 或 9.1.0 | 26.0.0 或以上，仍需满足对应配套 |

该 hami-core 接入文档另外限定 ARM 与 HAMi Scheduler，要求匹配的 vNPU 控制库。ENPU 的运行时资产也有 CPU 架构条件：AMD64 镜像标签不能把 ARM64 二进制转换成 AMD64 可执行文件。

A3 ENPU 还要求对应独立 DIE 模式。不能在承载业务时为了试新功能随意改变模式，也不能从 A2 文档推断 A3/A5 的整卡、DIE、实例数量与通信能力相同。底层配套另见 [openEuler vCANN-RT](https://docs.openeuler.org/zh/docs/24.03_LTS_SP3/unifiedbus/unifiedbus/ubs-virt/ubs-virt-enpu/vcann-rt/README.html)。

## 4. 配额单位与策略

板卡数、DIE 数、共享槽位数、HBM 数量与计算份额是不同维度。`deviceSplitCount` 控制可发布的逻辑槽位，不是把 HBM 扩大若干倍。具体资源键与内存单位以选定插件的设备配置为准，不把 MindCluster 路径中的字段原样翻译成 HAMi 键。

同一容器请求多个资源，也不能直接推出它获得多个独立物理设备。文档中的 ENPU 路径限制每容器使用一个物理 DIE 的份额；因此，两个共享份额不自动等于可用于 `--tensor-parallel-size 2` 的两张卡。

| 策略 | 需要理解的行为 | 不能作出的承诺 |
| --- | --- | --- |
| fixed-share | 按固定资源份额工作 | 固定比例 tokens/s 或完全无干扰 |
| elastic | 空闲时弹性使用，竞争时受策略约束 | 持续获得空闲时峰值性能 |
| best-effort | 争用剩余机会 | 严格在线尾延迟保证 |

还需检查同一 DIE 上的策略一致性与模式兼容性，不能让调度器只看“总百分比未满”。准入时落在 Pod 上的策略也不应被后续全局默认值变化悄悄重定义。

## 5. HBM 换出不是普通切分的同义词

普通 ENPU 共享与 HBM 超额使用是不同能力。前者执行设备内存配额；后者还要有支持换出的运行时和额外管理组件，把部分设备数据放到 Host RAM。只添加一个注解不会实现数据迁移。

从容量角度看，换出不增加物理 HBM。设计算总量依然受 Host RAM、传输链路和访问局部性约束。若热数据频繁往返，应用可能在 HBM 占用下降的同时出现严重尾延迟。应分别计算设备预算、主机预算、传输量和业务性能。

这是特定方案的内存分层，不是把集群所有 NPU HBM 合成任意设备可本地访问的池，也不意味着上下文和 KV 可无损跨节点迁移。

## 6. 与 DRA 的关系

HAMi Scheduler 接入与 Ascend DRA 接入必须分别核对。DRA 负责声明与分配，`libvnpu.so` 或 vCANN-RT 仍负责相应执行控制；发布 Slice 不会自动替换这两类运行时。

社区已有 Ascend DRA 的专门驱动与实验链路，但不能从一个 310P 演示推导 910B 的全部模式已被认证。尤其不要把一篇限定 HAMi Scheduler 的 hami-core 指南改成“任何调度器都能用”。应核对具体驱动版本、设备类别、库、Kubernetes API 与实际验证设备。[HAMi-DRA 架构与接入范围](https://project-hami.io/blog/hami-dra-npu-sharing)。

## 7. 分层排障清单

| 层次 | 证据 |
| --- | --- |
| 产品与节点 | 整机、芯片/DIE、OS 架构、HDK、固件、共享模式 |
| 管理与调度 | Chart/插件版本、最终 Pod、资源单位、节点模式、分配目标和策略 |
| 交付 | RuntimeClass、设备节点、配置、实际加载的控制库与 CANN |
| 执行 | 框架枚举、算子/图/HCCL、HBM 峰值、配额失败与应用错误 |
| 回收 | 旧进程引用、实例或共享目录、插件库存、指标归属 |

不要因配额不足而把控制库禁用后继续“验证成功”。那只能证明绕开限制的路径能运行，不能证明原共享合同生效。

## 8. 练习与答案

**问题：HBM 请求为 20 GiB，为什么 template 可能分出更大的实例？**

答案：模板是合法离散规格，需要选择满足请求的模板，不一定与请求容量完全相等。

**问题：配置 enpu 后是否就不再需要核对 CANN 与 CPU 架构？**

答案：仍然需要。交付的是具体运行时二进制与库，既有设备软件配套，也有 Host/容器架构条件。

**问题：资源池还剩两个槽位，是否一定能容纳两个新模型？**

答案：不是。槽位只是数量约束，HBM、计算份额、DIE 策略、通信与模型峰值都可能阻止分配或运行。

## 9. 参考资料

- [HAMi Ascend 三种模式](https://project-hami.io/docs/userguide/ascend-device/enable-ascend-sharing)
- [vCANN-RT 配套与原理](https://docs.openeuler.org/zh/docs/24.03_LTS_SP3/unifiedbus/unifiedbus/ubs-virt/ubs-virt-enpu/vcann-rt/README.html)
- [HAMi-DRA 与 NPU](https://project-hami.io/blog/hami-dra-npu-sharing)
