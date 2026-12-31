---
title: "vLLM-Ascend 绑核源码：Worker 怎样找到自己的 NPU 和 CPU"
sidebar_label: "15. vLLM-Ascend 绑核源码与设备映射"
sidebar_position: 15
description: "对照 v0.18.0 与 v0.30.0 的入口，手算 A2 拓扑池、A3 全局切片与角色分配，从日志和线程掩码识别部分生效。"
tags: [vLLM-Ascend, CPU Binding, NUMA, NPU, 源码]
---

# vLLM-Ascend 绑核源码：Worker 怎样找到自己的 NPU 和 CPU

同一个容器里，kubelet 没开静态绑核，进程却有几个线程只允许跑在一颗 CPU 上。这并不矛盾：**容器给出可选的外层范围，框架可以在里面继续按线程分工。** 本文以 vLLM-Ascend 与 vLLM 配套的 v0.30.0 为阅读基线，选 v0.18.0 做历史对照。下文编号为源码推演，不是某台机器的实测输出。

## 1. 开关打开后，什么时候才会绑

先核对实际安装包，不要从上游引擎版本猜插件代码：

```bash
python -c "from importlib.metadata import version; print([(p, version(p)) for p in ('vllm','vllm-ascend','torch','torch-npu')])"
```

若为自行打包的镜像，还要保存镜像摘要、构建提交和本地补丁。同一个版本字符串不能排除二次修改。

| 正式版本 | 从 Worker 找入口 | 当前设备怎么选 |
|---|---|---|
| [v0.18.0 Worker](https://github.com/vllm-project/vllm-ascend/blob/v0.18.0/vllm_ascend/worker/worker.py) | `_init_device` 中调用 `bind_cpus` | [旧分配器](https://github.com/vllm-project/vllm-ascend/blob/v0.18.0/vllm_ascend/cpu_binding.py)按 Rank 索引排序后的运行设备列表 |
| [v0.30.0 Worker](https://github.com/vllm-project/vllm-ascend/blob/v0.30.0/vllm_ascend/worker/worker.py#L879) | `NPUWorker.compile_or_warm_up_model` 接近返回处调用，前面已处理该路径的预热和捕获 | Worker 先通过平台解析本地 Rank 对应的设备 ID，再显式传给分配器 |

这不是在断言哪一版首次引入变化。只要故障发生在 v0.30.0 此次调用之前，例如在 `profile_run` 就退出，就不能把此次尚未执行的绑核当成直接原因。启动脚本、父进程亲和性和 kubelet 限制仍可能更早生效。

[配置定义](https://github.com/vllm-project/vllm-ascend/blob/v0.30.0/vllm_ascend/ascend_config.py)中 `enable_cpu_binding` 默认开启；[同版使用指南](https://docs.vllm.ai/projects/ascend/en/v0.30.0/user_guide/feature_guide/cpu_binding.html)说明适用 ARM 主机。要比较禁用组，合并到已有的 `--additional-config`，保留其他键。例如其中只设置这一个开关时：

```json
{"enable_cpu_binding": false}
```

[Ascend 平台适配](https://github.com/vllm-project/vllm-ascend/blob/v0.30.0/vllm_ascend/platform.py#L889)会把上游 `--numa-bind` 转成原生配置，使用 `setdefault`，已有的显式值不会被这个默认赋值覆盖。`--numa-bind-nodes`、`--numa-bind-cpus` 在该路径被忽略。把 CUDA 启动参数搬过来，并不能指定这里的 CPU 列表。

## 2. Rank 0 是设备 3 还是设备 2

下面假定没有额外的分配表和容器二次重映射，设备映射已通过 `npu-smi info -m` 交叉确认，芯片全局逻辑 ID 恰为 2、3。两个 Worker 使用同一个有序可见列表 `ASCEND_RT_VISIBLE_DEVICES=3,2`。

| 问题 | Rank 0 | Rank 1 |
|---|---:|---:|
| 本地 Rank | 0 | 1 |
| 按有序列表解析的设备 | 3 | 2 |
| 对运行集合去重、排序得到 `[2,3]`，再按 Rank 取值 | 2 | 3 |

集合回答“哪些设备在运行”，有序映射回答“哪个进程负责哪一张”。集合里两个 ID 都对，顺序丢失仍可把两个 Worker 的 CPU 池对调。表中最后一行展示的是旧路径在这些假设下的风险，不能仅凭两个设备号就认定现场有缺陷。

v0.30.0 的 [upstream 平台接口](https://github.com/vllm-project/vllm/blob/v0.30.0/vllm/platforms/interface.py)里，`device_id_to_physical_device_id` 优先考虑已分配的设备映射，再考虑非空的设备控制环境变量，缺少这些信息时才回到输入 ID。不要和 `visible_device_id_to_physical_device_id` 混用：后者接收运行时的可见序号。多板多芯片、容器内重排或多个引擎时，必须把[卡、芯片、逻辑 ID 与用卡 PID](./06-Ascend-Device-Plugin资源发现与Pod设备注入.md)逐项对上。

## 3. A2：两张卡都靠近域 0，为什么一个 Worker 去了域 1

打开 [cpu_binding.py](https://github.com/vllm-project/vllm-ascend/blob/v0.30.0/vllm_ascend/cpu_binding.py)，从底部的 `bind_cpus` 反向读。ARM 检查通过后，`CpuAlloc` 保存当前设备 ID，`DeviceInfo` 读取允许 CPU、芯片映射、运行集合和设备亲和性。这里读的是 `/proc/self/status` 中的 `Cpus_allowed_list`，不是 `cpu.cfs_quota_us`，已有的线程亲和性可能让它比容器 cpuset 更窄。

```mermaid
flowchart TD
  A["Worker：已解析设备 ID"] --> B["build_cpu_pools"]
  B --> C["A2：拓扑交集与分组"]
  B --> D["A3：全局逻辑编号切片"]
  C --> E["allocate：按角色划分"]
  D --> E
  E --> F["print_plan：记录计划"]
  F --> G["bind_threads：应用亲和性"]
  G --> H["按条件尝试迁页、处理 IRQ"]
```

以[双卡推理](../../../projects/ai-cluster-internals/20-双卡推理的CPU与NUMA亲和性.md)的四域算例继续。假设 NPU 2、3 的拓扑亲和列表均为 0–47，它们是唯一进入这个相同池分组的候选，域 1 是 48–95。阅读 `_build_topo_affinity_cpu_pool`：

1. 不只看当前进程用的卡。运行设备入选，其他全局逻辑设备若亲和列表与允许集合有交集，也参与候选划分，避免各自只见一卡的进程都抢第一段。
2. 每个候选的亲和 CPU 与允许列表取交集。拓扑表存在但某个候选交集为空，会报冲突；整张表缺失时，普通 A2 路径才回退到全局切片。
3. 若交集只涉及一个域，`extend_numa` 尝试加入**下一个编号**域中允许的 CPU，编号按域数回绕。它没有搜索距离矩阵中代价最小的域。
4. 按扩展后**完全相同的列表**分组；`average_distribute` 对排序后的 CPU 列表等分，余数留在最后一段。再保留运行中的设备。若两个池仅部分重叠，不能据此假定最终绝不重叠。

| 允许集合 | 与 0–47 交集 | 扩展后的共同池 | NPU 2 分到 | NPU 3 分到 |
|---|---|---|---|---|
| 0–191 | 0–47 | 0–95 | 0–47 | 48–95 |
| 4–23 | 4–23 | 4–23 | 4–13 | 14–23 |

第一行里 NPU 3 的 Worker 可以落在域 1，尽管设备靠近域 0。第二行没有可加入的域 1 CPU，所以每张卡分到 10 个编号。两行**都能同时采用 20 CPU 时间配额**。若另有同池隐藏设备，分母还要改变。

## 4. A3 和 950 为什么算出别的结果

[同版设计说明](https://docs.vllm.ai/projects/ascend/en/v0.30.0/developer_guide/Design_Documents/cpu_binding.html)中 A3 使用 `global_slice`。`build_global_slice_cpu_pool` 优先用全局逻辑设备总数，其次拓扑表项数，再退到运行设备数。假定允许列表为 0–191，共 8 个连续逻辑设备 ID，只有 2、3 在运行：

```text
base = 192 // 8 = 24，extra = 192 % 8 = 0
设备 2 → 列表下标 48–71
设备 3 → 列表下标 72–95
```

有余数时，较小的前 extra 个 ID 各多取一个。这里切的是**排序后列表的下标**；CPU 不连续时要还原到真实编号。如果允许集合缩到 20 个而全局总数仍为 8，基础份额只有 2，普通需要预留 IRQ 的路径连每卡最低 5 个位置也不够。只看 TP=2 会算错。

950PR/950DT 使用专门分支，按拓扑域内 CPU 簇分给 Worker，另处理可见的主机轮询线程，不沿用下面的 ACL、release 和 IRQ 拆法。不能把 A2 的回退行为推广到所有产品。

## 5. 分到 10 个位置，为什么主线程只有 6 个

回到 A2 第二行。假设硬件配置启用了 IRQ 位置预留，`_allocate_default_roles` 会按下表拆开。这里的“预留”只是框架分工，并没有从 Kubernetes 再领 CPU。

| 逻辑设备 | 原始池 | SQ / CQ 中断候选 | 主进程与普通线程 | ACL 线程 | release 线程 |
|---|---|---|---|---|---|
| 2 | 4–13 | 4、5 | 6–11 | 12 | 13 |
| 3 | 14–23 | 14、15 | 16–21 | 22 | 23 |

`CpuAlloc.run_all` 的调用顺序决定了每种证据的含义：

1. **先打印计划。** `print_plan` 在实际设置之前。计划中有 ACL 编号，不等于已经找到对应 TID。
2. **再绑线程。** `_bind_default_threads` 读取线程列表，先通过 `taskset` 给现有线程统一设置主范围，再对识别出的 `acl_thread`、`release_thread` 单独设置。之后新建的线程可能继承创建者的掩码，OpenMP 等库也可能再次调整。`OMP_NUM_THREADS` 控制并行度，不能拿它代替亲和性。
3. **按条件迁页。** 本版以原始 CPU 池第一个编号所属域作为目标，缺少 `migratepages` 会跳过；Engram 开启 CPU offload 时 Worker 也会禁止这次进程级迁移。已有页不保证全部可迁，迁移尝试也不是未来内存分配策略。
4. **按条件处理 IRQ。** 权限、设备实现和主机服务都会影响结果。这条路径可能修改主机中断亲和性，并尝试停止运行中的 `irqbalance`。不要为了消除一条告警直接给业务容器提权。主机级变更可能影响其他租户。

[Worker 调用点](https://github.com/vllm-project/vllm-ascend/blob/v0.30.0/vllm_ascend/worker/worker.py#L962)捕获该段异常并记录警告。失败时不应假定之前的每一步都没做，也不能仅凭模型 Ready 就认定全部成功。

## 6. 用三次快照判断绑核是否生效

在同一容器和 PID 命名空间中，分别记录初始化、预热完成、稳态请求三个窗口。以下只读取信息；94、95 替换为当次 Worker 进程，设备工具以目标环境支持的视图为准。

```bash
npu-smi info -m
npu-smi info -t topo
npu-smi info
lscpu -e=CPU,NODE,SOCKET,CORE
for p in 94 95; do
  ps -L -p "$p" -o pid,tid,psr,stat,comm
  taskset -acp "$p"
  numastat -p "$p"
done
```

| 发现 | 下一项核对 |
|---|---|
| 没有计划，服务仍正常 | 核对 ARM 主机、插件版本、开关、预热阶段、日志级别和跳过原因 |
| 两个 Rank 的计划与预期刚好反过来 | 按各进程实际映射重建有序列表，核对多芯片映射和重启后的设备变化 |
| 两个主线程掩码重叠 | 比较两个进程各自的允许列表、候选集合和扩展池；同一个起点不代表切片分母相同 |
| 掩码正确，页还在远端 | 检查调用是否允许迁页、工具与权限、页是否可迁，以及后续首次触页 |
| 少数线程后来走出主范围 | 对比线程创建时间、角色、OpenMP 的 places/bind 策略及后续运行库行为 |

**自检：** 若关闭 `enable_cpu_binding` 后尾延迟降低，能直接认定是设备编号映射错误吗？

**答案：** 不能。开关可能同时影响线程位置、迁页、中断和局部争用。先对齐实际设备 ID 与计划，再看每个 TID、内存驻留和两端同步时间。只有映射证据确实矛盾，才沿 ID 解析分支查；若位置符合算法但性能更差，回到[双卡方案比较](../../../projects/ai-cluster-internals/20-双卡推理的CPU与NUMA亲和性.md)。
