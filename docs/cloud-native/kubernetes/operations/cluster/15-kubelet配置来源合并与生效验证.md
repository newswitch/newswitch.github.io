---
title: "kubelet 配置如何合并，节点启动时到底读了什么"
sidebar_label: "15. kubelet 配置合并与生效验证"
sidebar_position: 15
description: "用一个 maxPods 不生效的例子，从 systemd 的启动命令追到配置目录、合并顺序、configz 和 Node 实际容量。"
tags: [Kubernetes, kubelet, systemd, kubeadm]
---

# kubelet 配置如何合并，节点启动时到底读了什么

假设一台工作节点的主配置写着 `maxPods: 110`。你在配置目录里加了 `maxPods: 140`，节点上报的 Pod 容量却一直是 100。有人怀疑没有重启，还有人怀疑配置格式不对。怎样先用只读信息判断哪一种解释站得住？

先把问题拆成三句：**谁启动了这个进程？这个进程读到了哪些值？它用这些值算出了什么结果？** 下面以 Linux、systemd 和上游 Kubernetes v1.38 为例。数字和路径用于推演，托管节点需对照服务商支持的配置入口，不要直接改写生成文件。

## 1. 从实际进程往回找，有两套同名的配置目录

在常见的 kubeadm 节点上，systemd 先组装服务的启动命令，随后才轮到 kubelet 解析自己的配置。两者都可能读 `.conf` 文件，但文件内容和解析者完全不同。

| 文件或参数 | 谁读 | 影响什么 |
|---|---|---|
| `kubelet.service` 及 `kubelet.service.d/10-kubeadm.conf` | systemd | 服务启动方式、环境文件、可执行文件和参数 |
| `/var/lib/kubelet/kubeadm-flags.env` 等环境文件 | systemd 按服务单元中的声明加载 | 展开启动参数；还可能有发行版或管理员的额外参数 |
| `--kubeconfig=/etc/kubernetes/kubelet.conf` | kubelet 的 API 客户端 | 到哪个 API Server、用什么身份连接。不是资源策略文件 |
| `--config=/var/lib/kubelet/config.yaml` | kubelet | `KubeletConfiguration` 主配置 |
| `--config-dir=/etc/kubernetes/kubelet.conf.d` | kubelet | 在主配置之上合并一组节点差异。没有指定目录就不会自动搜索这个路径 |

典型 [kubeadm 服务单元](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/kubelet-integration/)会把 `KUBELET_KUBECONFIG_ARGS`、`KUBELET_CONFIG_ARGS`、`KUBELET_KUBEADM_ARGS` 和 `KUBELET_EXTRA_ARGS` 组合起来。模板里看到的变量名不是最终实参。把 kubelet 的 YAML 放进 systemd 的服务目录，也不会让 kubelet 把它作为配置片段读取。

### 1.1 只看正在运行的这一份

在目标主机的授权终端执行，以下示例使用 Bash。先确认服务管理器记录的来源路径和 PID，再读内核保存的进程参数。只筛选相关选项，避免把身份文件或整份环境变量贴到工单里。

```bash
systemctl show kubelet -p FragmentPath -p DropInPaths -p MainPID -p ExecMainStartTimestamp
pid=$(systemctl show kubelet -p MainPID --value)
if [[ "$pid" =~ ^[1-9][0-9]*$ ]] && [[ -r /proc/$pid/cmdline ]]; then
  tr '\0' '\n' < "/proc/$pid/cmdline" |
    awk '/^--(config|config-dir|max-pods|pods-per-core|feature-gates)(=|$)/ {
      print; if (index($0, "=")==0 && (getline) > 0) print
    }'
fi
```

假设第二步得到：

```text
--config=/var/lib/kubelet/config.yaml
--config-dir=/etc/kubernetes/kubelet.conf.d
--max-pods=100
```

这已找到了一个比配置目录优先级更高的输入。先记下 PID 和启动时间，稍后再核实它对应的运行值。若 `MainPID=0` 或主进程是包装脚本，应先查服务状态、实际子进程和启动日志；没有输出不能直接判定使用默认配置。

## 2. 把四份输入合成一份配置

### 2.1 哪些文件会被读到

[上游配置文件说明](https://kubernetes.io/docs/tasks/administer-cluster/kubelet-config-file/)指出，v1.28–v1.29 指定 `--config-dir` 时还要求为 kubelet 进程设置 `KUBELET_CONFIG_DROPIN_DIR_ALPHA` 环境变量；本文的 v1.38 示例不依赖它。旧发行版先核对对应版本与服务单元。

片段要求使用 `.conf` 后缀，包含 `apiVersion` 和 `kind`，可以只写需要改变的字段。以下同一目录里的文件按文件名字典序处理，不按修改时间，也不把文件名前缀转换成整数：

```text
10-pool.conf        先应用
20-local.conf       后应用
90-backup.yaml      不是 .conf，不参加合并
```

如果写成 `9-local.conf` 和 `10-pool.conf`，反而是 `10-pool.conf` 在前。统一补零比靠记忆排序可靠。不要把备份命名为 `99-backup.conf` 留在目录里。

### 2.2 用同一组读数看懂标量、列表和映射

以下是互相关联的配置片段，地址只用于演算，不是集群 DNS 的推荐值。假设基础配置中的其他字段已满足该版本校验。

主文件 `config.yaml`：

```yaml
apiVersion: kubelet.config.k8s.io/v1beta1
kind: KubeletConfiguration
maxPods: 110
clusterDNS: ["10.96.0.10", "10.96.0.11"]
kubeReserved:
  cpu: "500m"
  memory: "1Gi"
```

节点池片段 `10-pool.conf`：

```yaml
apiVersion: kubelet.config.k8s.io/v1beta1
kind: KubeletConfiguration
maxPods: 120
clusterDNS: ["169.254.20.10"]
kubeReserved:
  cpu: "750m"
```

本机片段 `20-local.conf`：

```yaml
apiVersion: kubelet.config.k8s.io/v1beta1
kind: KubeletConfiguration
maxPods: 140
kubeReserved:
  memory: "2Gi"
```

| 处理完哪一步 | maxPods | clusterDNS | kubeReserved 的 CPU / 内存 |
|---|---:|---|---|
| 主文件 | 110 | 两个 10.96 地址 | 500m / 1Gi |
| 节点池片段 | 120 | 只剩 169.254.20.10 | 750m / 1Gi |
| 本机片段 | 140 | 不变 | 750m / 2Gi |
| 再应用 `--max-pods=100` | **100** | 不变 | 750m / 2Gi |

标量由后面的同名值覆盖；列表整体替换，不自动追加备用 DNS；映射按键合并，CPU 与内存可以来自不同文件。嵌套对象也要顺着字段往下看。如果映射某个键的值本身是列表，替换的是该键对应的整份列表。详见[目录合并规则](https://kubernetes.io/docs/reference/node/kubelet-config-directory-merging/)。

这里有一个运维取舍：统一下发一个本地 DNS 地址能简化配置，但切换后原先两个地址已不在列表中。节点本地 DNS 服务若没随镜像一同部署，新建 Pod 可能全部解析失败。发现这种情况还要检查 Pod 的 `dnsPolicy`、`dnsConfig` 与实际 `/etc/resolv.conf`，不能只盯着 kubelet。

### 2.3 从源码看为什么不等同于拼接 YAML

在 [v1.38.0 的 kubelet 启动代码](https://github.com/kubernetes/kubernetes/blob/v1.38.0/cmd/kubelet/app/server.go#L206)中，可以沿三个函数阅读：

1. `loadConfigFile` 读取主配置并转换为内部配置。指定了 `--config` 时，缺失字段适用该 API 版本的默认规则，不能拿命令帮助里的默认值逐项填空。主配置中的相对文件路径以配置文件位置为基准，命令行中的相对路径以进程工作目录为基准。
2. `mergeKubeletConfigurations` 把基础配置转成版本化表示，依次合并片段，再解码、应用默认值并转换。缺少类型信息、文件读不了或语法错误可能在这一步就阻断启动，最终结构还要通过校验。它不是把几段文本连接起来，也不是 kubeadm 的补丁策略。
3. `kubeletConfigFlagPrecedence` 在合并后的配置对象上重新解析显式参数，所以旧的 `--max-pods` 可以压过较新的文件。这类已有对应配置项的旧命令行参数不适合作为新增配置的首选。

`--feature-gates` 要单独核对。官方配置指南的合并顺序把命令行特性门控列在最前；上面固定版本的函数还会保存原有的门控映射、重新解析命令行并补回没有出现在参数中的键。别用 `maxPods` 的例子推断整个门控表会被替换。避免多处声明同一个开关，遇到冲突用目标二进制的实现、启动日志和运行配置逐键确认。

还有两种“合并”不要混为一谈：前面表格演示的是合并文件里**已存在的键**。像驱逐阈值这样的字段，未填写的信号是否再补入系统默认值，还受 [KubeletConfiguration 中的 mergeDefaultEvictionSettings](https://kubernetes.io/docs/reference/config-api/kubelet-config.v1beta1/) 影响。只改一个 `evictionHard` 信号时，应验收整张阈值表。

## 3. 文件、运行配置和节点容量如何互相印证

### 3.1 已启动的 kubelet 到底采用了什么

在有相应管理权限的终端，以下只读查询通过 API Server 代理访问目标节点。`nodes/proxy` 权限很大，不能为了这一次读取就授给普通用户；无权限或托管平台屏蔽端点时，请由平台提供脱敏读数。参见 [kubelet 鉴权边界](https://kubernetes.io/docs/reference/access-authn-authz/kubelet-authn-authz/)。

```bash
node=worker-a
kubectl get --raw "/api/v1/nodes/$node/proxy/configz" |
  jq '.kubeletconfig | {maxPods,podsPerCore,clusterDNS,kubeReserved}'
kubectl get node "$node" -o json | jq '{
  uid:.metadata.uid, version:.status.nodeInfo.kubeletVersion,
  cpu:.status.capacity.cpu, pods:.status.capacity.pods,
  allocatablePods:.status.allocatable.pods}'
```

假设第一条只返回这些字段：

```json
{
  "maxPods": 100,
  "podsPerCore": 0,
  "clusterDNS": ["169.254.20.10"],
  "kubeReserved": {"cpu": "750m", "memory": "2Gi"}
}
```

这与 §2.2 相符。说明两个片段都留下了可见结果，只有 `maxPods` 被启动参数覆盖。`configz` 并不记录每个值来自哪个文件，若几个来源恰好相同，还需要结合实际启动参数和发布记录。若返回 `Forbidden`，先查访问权限；若是连接超时，先查控制面到 kubelet 的路径，两者都无法证明字段缺失。

### 3.2 运行配置是 100，节点为什么只报 80

换到另一台同池节点。假设 kubelet 识别到 8 个逻辑 CPU，`maxPods=100`，但 `podsPerCore=10`。在机器信息可用的正常路径上，[节点容量的计算](https://github.com/kubernetes/kubernetes/blob/v1.38.0/pkg/kubelet/nodestatus/setters.go#L221)如下：

| podsPerCore | Pod 容量计算 | 结果 |
|---:|---|---:|
| 0 | 不启用每核限制，取 maxPods | 100 |
| 10 | min(8 × 10, 100) | 80 |
| 20 | min(8 × 20, 100) | 100 |

这次两个数字都对，计量对象不同。即使节点上报 80，也不是还能新放 80 个：系统 Pod 会占名额，还要满足 CPU、内存、地址、卷和调度约束。若新 Pod 已经绑定但沙箱因地址分配失败，则继续查 CNI，不要靠提高 `maxPods` 解决地址不足。

## 4. 磁盘改了，进程为什么没变

在主机上对齐三份时间记录：

```bash
systemctl show kubelet -p MainPID -p ExecMainStartTimestamp -p NRestarts
stat -c '%y %n' /var/lib/kubelet/config.yaml /etc/kubernetes/kubelet.conf.d/*.conf
journalctl -b -u kubelet --no-pager | grep -Ei 'dropin|config file|failed to load|validation'
```

这是按示例路径的查询，目录不存在时先回 §1。若文件 14:10 才写入，而当前进程从 09:00 一直运行，磁盘上的新内容不能反证早上读取的值。代理、安装脚本或节点池也可能在重启前重新生成文件。要区分以下动作：

- 改 systemd 单元或其覆盖文件，需要服务管理器重新读取定义；`daemon-reload` 本身不会替换已运行的 kubelet。
- 改 kubelet 的主配置或片段，不等于进程会自动热加载。需要按节点维护约束安排重新启动或替换，再核对 PID、时间、运行值和节点状态。
- [同步循环](../../pods-workloads/13-kubelet同步循环与节点重启.md)会持续协调 Pod，不能把它当成重新读取 kubelet 启动配置的定时器。节点升级还应回到[集群生命周期管理](./03-集群生命周期管理.md)确认生成配置的来源。

**自检：** 本机片段写了 140，进程参数中没有 `--max-pods`，`configz` 也已是 140，但节点仍显示 80。还需要重启一次吗？

**答案：** 没有证据支持再次重启。先核对节点身份、`podsPerCore` 和识别到的核数。若仍是 8 核、每核 10 个，140 和 100 作为总上限都会得到 80。若每核限制为零，再查 Node 状态是否及时回写、查看的是否为同一个节点和同一时段。
