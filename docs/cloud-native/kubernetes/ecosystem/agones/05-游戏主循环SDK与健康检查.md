---
title: "游戏主循环、SDK 与健康检查"
sidebar_label: "05. 游戏主循环与 SDK 健康检查"
sidebar_position: 5
description: "跟踪一台 Agones 游戏服从启动、监听、就绪、心跳到关服的全过程，区分游戏卡死、SDK 重启和容器退出。"
tags: [Kubernetes, Agones, Go, GameServer]
---

# 游戏主循环、SDK 与健康检查

一场对局运行到第 12 分钟，十个玩家同时看到画面冻结。监控里 Pod 仍然 Running，GameServer 仍为 Allocated，SDK 每两秒都收到心跳。它们有可能全部正确吗？

有可能。假设在 Go 里，一个 goroutine 每 50 毫秒推进一次游戏世界，另一个 goroutine 每两秒无条件调用 `Health()`。游戏逻辑卡在锁上时，第二个 goroutine 仍然能运行。**此时心跳证明的是定时器能走，不是游戏能玩。**

本文沿用[一服一局](./03-Agones游戏服务器与对局分配.md)，以 Agones 1.63.0 的文档为基线。先讲进程怎么决定自己健康，再讲集群如何处理不健康的进程。示例是教学代码，不是已在集群运行过的游戏服务器。

要用自定义控制器处理跨进程的维护状态，参见[控制器扩展与版本演进](./13-控制器扩展与版本演进.md)。

## 1. 一台游戏服里有几个独立的循环

| 执行者 | 持续在做什么 | 它不知道什么 |
|---|---|---|
| 游戏进程的主循环 | 读输入、推进物理与规则、产生一帧状态、发送结果 | 集群里还有多少台空闲服 |
| 同一 Pod 中的 SDK Server | 接收 SDK 调用、检查心跳、传递状态变更与订阅事件 | 某一帧的战斗判定是否完成 |
| 集群的 Agones 控制器 | 观察 GameServer、Pod 和集合，推进对象状态，按目标补充实例 | 正在进行的比赛能否从某帧续玩 |
| 节点 kubelet | 按 Pod 规范管理容器和重启，回写容器状态 | 哪个玩家已经进入房间、哪份战绩已提交 |

普通 UDP 示例中有两个完全不同的监听点。玩家访问主机映射到游戏进程的 UDP 端口；进程中的 Go SDK 通过本机 gRPC 连接 SDK Server，默认地址是 `localhost:9357`，应以注入的环境和实际版本为准。Pod 内的容器共享网络命名空间，所以这里的 localhost 能到辅助容器，不代表客户端也要访问 9357。

[官方 Go 入门示例](https://agones.dev/site/docs/getting-started/edit-first-gameserver-go/)从修改 UDP 回显入手。读这类程序时建议按动作找代码：先找创建监听器的位置，再找接收与回写循环，然后找何时调用 `Ready()` 和谁在发 `Health()`。改回显文本能验证正在访问哪个版本，却不能验证对局主循环在推进。

## 2. 从进程启动到真正允许接局

### 2.1 先接通 SDK，再声明就绪

启动时有三件事必须分别成功：建立 SDK 通道、完成游戏资源初始化、启动真正能处理请求的监听循环。下面按 [Go SDK](https://agones.dev/site/docs/guides/client-sdks/go/) 的[方法签名](https://pkg.go.dev/agones.dev/agones/sdks/go)给出一个可读的接口示例。假设游戏端口固定为容器内 UDP 7777，`start` 由业务实现；它必须等地图加载完、端口绑定成功、输入处理路径可用后才返回。

```go
package game

import (
    "fmt"
    "log"
    "time"

    api "agones.dev/agones/pkg/sdk"
    agones "agones.dev/agones/sdks/go"
)

func connect(start func() error) (*agones.SDK, error) {
    s, err := agones.NewSDK()
    if err != nil {
        return nil, fmt.Errorf("connect SDK: %w", err)
    }
    if err := s.WatchGameServer(func(gs *api.GameServer) {
        log.Printf("observed state=%s", gs.GetStatus().GetState())
    }); err != nil {
        return nil, fmt.Errorf("watch GameServer: %w", err)
    }
    if err := start(); err != nil {
        return nil, fmt.Errorf("initialize game: %w", err)
    }
    if err := s.Ready(); err != nil {
        return nil, fmt.Errorf("request ready: %w", err)
    }
    return s, nil
}
```

这段代码与 §3 的函数放在同一文件中阅读。连接失败时，先查辅助容器、端口和启动日志；初始化失败不能继续宣布就绪。示例假设初始化能在健康检查的初始宽限内完成。若下载地图耗时很长，需结合冷启动分布调整宽限，或让初始化逻辑按真实进度发心跳并设置总超时。**健康检查并不会等到第一次分配后才开始。**

### 2.2 为什么先订阅，Ready 返回后还要等

[SDK 的状态变更](https://agones.dev/site/docs/guides/client-sdks/)可以异步排队。`Ready()` 返回成功，说明应用向 SDK Server 提交了请求；实际对象还可能处于 `RequestReady`。如果程序刚刚完成地图加载就收到匹配方询问，不要根据本地函数返回就把地址交给玩家。由匹配方确认这次分配的结果，游戏端再核对对局身份。

`WatchGameServer` 回调报告的是观察到的状态，不是每场比赛只发一次的事务消息。重复收到 `Allocated` 不应该重复创建对局，更新标签也可能触发回调。建议在回调中只记录或转交快照，由主循环按实例与业务对局 ID 做去重。若连接中断，先检查实际 SDK 版本的恢复行为；重新建立通道时，用 `GameServer()` 读当前状态并与业务记录对账，确认订阅是否还在，避免反复注册同一个处理器。

一个危险的做法是每次重连都从 `Ready()` 开始。对支持进程复用的模式，这可能让已经分配的进程重新回到可分配状态。必须先确认上一局结束并清理干净。

## 3. 健康检查应该证明哪件事

### 3.1 把计时器放到正确的位置

[健康检查配置](https://agones.dev/site/docs/guides/health-checking/)写在 GameServer 的 `spec.health`；若由 Fleet 创建，则在 `spec.template.spec.health`。下面是 GameServer 的局部示例，特意将初始宽限设为 30 秒，不是默认值。

```yaml
spec:
  health:
    disabled: false
    initialDelaySeconds: 30
    periodSeconds: 5
    failureThreshold: 3
```

`initialDelaySeconds` 从容器启动后的初始阶段算起，给连接和加载留时间。进入检查后，应让正常心跳间隔明显短于 `periodSeconds`。`failureThreshold` 表示连续失败次数，不是客户端每发一次心跳就累加。假设检查相位恰好如下：

| 时间 | SDK Server 看到什么 | 判断 |
|---|---|---|
| 40 秒 | 上一周期有心跳，随后主循环停止 | 目前仍健康 |
| 45 秒 | 第一个完整周期没有心跳 | 连续失败 1 次 |
| 50 秒 | 仍没有心跳 | 连续失败 2 次 |
| 55 秒 | 仍没有心跳 | 达到阈值，触发不健康处理 |

如果第 52 秒恢复并送达心跳，第三个周期便不再是连续失败。以上是理想化窗口，不能承诺故障后第 15 秒必定有新服可用。检查相位、状态写回、集合控制器、调度与地图加载都会影响最终时间。

### 3.2 只有游戏逻辑前进，才发心跳

延续 §2 的 Go 文件，假设 `step` 每次尝试推进一次有时间预算的循环，返回是否完成最后一帧。空房间也要推进必要的计时或服务逻辑，不以有没有玩家发包作为活性的唯一标准。

```go
func run(s *agones.SDK, step func() (bool, error), save func() error) error {
    next := time.Now()
    for {
        finished, err := step()
        if err != nil {
            return fmt.Errorf("advance game: %w", err)
        }
        if finished {
            break
        }
        if !time.Now().Before(next) {
            if err := s.Health(); err != nil {
                return fmt.Errorf("send health: %w", err)
            }
            next = time.Now().Add(2 * time.Second)
        }
    }
    if err := save(); err != nil {
        return fmt.Errorf("persist result: %w", err)
    }
    return s.Shutdown()
}
```

这段代码突出调用顺序，假设 `step` 自带帧节奏、`save` 很快完成。`step` 卡住就不再报健康，但 `Health()` 本身阻塞也会拖慢帧率。函数把错误交给上层，**不是让上层遇到一次 SDK 抖动就放弃整场比赛**。真实服务需要区分业务失败、短暂通信错误和结果未知，并保留当前对局状态。

若要隔离 SDK 调用，可以让主循环在每帧完成后更新一个受同步保护的“最后进展时间”，由独立协程读取。假设正常每 50 毫秒一帧，每两秒检查一次；最近进展已超过业务允许的三秒时，记录卡顿并停止发送成功心跳。三秒是例子，必须根据暂停、切图、GC、空闲等待的合理上界调整。不要让心跳协程自己刷新这份进度，也不要为每次超时无限创建新协程。

## 4. 心跳中断、SDK 重启和进程退出是三种故障

### 4.1 先确认辅助容器如何运行

不要只看 Pod 的 `STATUS`。在管理端取回实际生成的 Pod，以下假设名字为 `gs-9`，不是要求所有实例都叫这个名字。

```bash
kubectl -n games get pod gs-9 -o json | jq '{
  uid:.metadata.uid, podPolicy:.spec.restartPolicy,
  init:[.spec.initContainers[]? | {name,restartPolicy}],
  main:[.spec.containers[]? | {name,restartPolicy}],
  observed:[(.status.initContainerStatuses[]?, .status.containerStatuses[]?) |
    {name,containerID,restartCount,state,lastState}]}'
kubectl -n games get gameservers.agones.dev gs-9 -o json |
  jq '{uid:.metadata.uid,owner:.metadata.ownerReferences,
       health:.spec.health,state:.status.state}'
```

在 Agones 1.63.0 文档描述的 `SidecarContainers` 路径下，SDK Server 作为[原生辅助容器](https://kubernetes.io/docs/concepts/workloads/pods/sidecar-containers/)出现在 `initContainers` 中，自身的 `restartPolicy: Always` 允许独立重启。该路径默认 Pod 重启策略为 `Never`。若实际部署关闭了这项能力，或 SDK 位于普通 `containers`，要重新检查 Pod 的重启策略和退出阶段。不能把两种模式的重启规则混在一起。

### 4.2 三组现场怎么判断

以下按上面的原生辅助容器和默认 Pod 策略推演。为简洁起见，假设没有人为删除或节点失联。

| 现场 | 第一组证据 | 怎么继续判断 |
|---|---|---|
| 玩家同时卡住，心跳正常 | 主进程 ID、容器 ID 和心跳都稳定，帧号连续十秒未变化 | 先查主循环的锁、下游等待和帧耗时。若心跳是无条件发送的，平台可能永远不会判不健康 |
| SDK 连接短时失败，游戏帧仍在走 | SDK 的 `restartCount` 增加、容器 ID 变化，游戏容器没换 | 查辅助容器的 `lastState` 与上一实例日志，再确认连接、订阅和状态是否恢复。不能据此重开一局 |
| 游戏进程已经退出 | 游戏容器的 `state.terminated.exitCode` 和结束时间明确 | 在此模式下，非零退出会走 `Unhealthy` 路径，正常退出可走 `Shutdown`；其他容器仍存活不能证明游戏还在运行 |

如果主循环停止且不再发心跳，达到失败阈值后可以在进程仍存在时被判 `Unhealthy`，不需要等待它自己退出。独立创建的 GameServer 可能保留这个状态等待处置。属于 Fleet 时，管理它的集合会清理异常实例并补足目标；首次就绪前反复失败的实例还可能进入退避。对照新旧 UID 和首次 Ready 时间，不能用“容器重启次数为零”否认发生过整台游戏服替换。

## 5. 结束一局和收到终止信号，顺序可能相反

正常结束时，先停止接受本局新操作，按对局 ID 幂等保存结果，确认成功后再调用 `Shutdown()`。游戏进程提交关服请求，SDK 和控制器异步推进清理。`Shutdown()` 成功并不表示战绩已保存、Pod 已消失或替代服已就绪。

节点维护时也可能先收到 `SIGTERM`。此时要让正常结束和信号处理共用一个收尾入口，避免两边各写一次战绩。给停止接入、保存、确认和退出分别留出时间，不能无限等待回调。若保存比心跳窗口还长，要把“结算中”作为有时限、可观测进展的阶段；既不能让成功提交的结果被重复写入，也不能在写入卡死后一直虚报健康。突然断电时不保证能运行任何回调，进度恢复需要业务自己的检查点或事件记录。

## 6. 本地模拟能验证到哪一步

[本地 SDK Server](https://agones.dev/site/docs/guides/client-sdks/local/)适合验证游戏进程和辅助服务之间的接口。以下是 Linux 本地开发机上的启动示例，需准备匹配版本的二进制和测试用 GameServer 文件。它会启动本地监听服务，不会向集群申请真实游戏服；只在隔离开发环境使用，结束后停止该进程。

```bash
./sdk-server.linux.amd64 --local --file ./gameserver.yaml
```

修改模拟文件中的状态或标签，可以看订阅是否触发；一次保存可能触发多次通知，正好能检验回调是否幂等。还可以对照加载失败时是否误调了 `Ready()`、主循环停顿时是否仍报告成功心跳。不能由此证明 Kubernetes 准入、真实调度、并发分配的原子性、主机端口映射或 Fleet 补位已经正常。集群侧的检查顺序见[从安装到客户端回包](./04-Agones安装升级与分配验收.md)。

**自检：** 比赛中途 SDK 重启，游戏容器没换，重连后却收到两次 `Allocated` 通知。要新建两场比赛吗？

**答案：** 不要。先把 GameServer UID、业务对局 ID、玩家连接与持久化记录对上。两次状态通知并不证明分配了两次。若仍是同一场比赛，继续原主循环，恢复必要的订阅与心跳；若归属不明，先阻止重复接局并核实分配结果。
