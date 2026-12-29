---
title: "systemd 服务启动失败与反复重启排查"
sidebar_label: "03. systemd 服务启动与重启故障"
sidebar_position: 3
description: "从 unit 解析、依赖、执行上下文和应用就绪解释服务失败，区分退出码、限速、OOM 与真实业务健康。"
tags: [Linux, systemd, 服务管理, 故障排查]
---

# systemd 服务启动失败与反复重启排查

手工执行程序成功，而 `systemctl start` 失败，通常不是同一个执行环境产生了矛盾。systemd 指定的用户、工作目录、环境、资源限制和文件系统视图可能不同；它还需要按 `Type=` 判断何时认为启动完成。

## 1. 服务从配置到可用经过什么

```text
加载 unit 与 drop-in
 → 检查 Condition/Assert 和依赖
 → 建立用户、目录、限制、隔离上下文
 → 执行 ExecStartPre / ExecStart
 → 按 Type 判断启动阶段是否完成
 → 主进程运行、退出或被信号终止
 → 按 Restart 和启动限速决定后续动作
```

`After=` 主要描述顺序，不会凭空拉起依赖，也不保证外部数据库已经接受业务请求。`Wants/Requires` 表达不同强度的依赖，应用仍需要正确处理下游未就绪。

## 2. 首轮命令：看本次状态，也看第一次失败

```bash
systemctl status order-api.service --no-pager --full
systemctl show order-api.service \
  -p LoadState -p ActiveState -p SubState -p Result \
  -p ExecMainCode -p ExecMainStatus -p NRestarts -p MainPID
systemctl cat order-api.service
journalctl -u order-api.service --since '-15 min' --no-pager -n 200 -o short-iso
```

`status` 面向人，`show` 便于读取属性，`cat` 展示 unit 文件及 drop-in。文件内容与管理器已经加载的配置可能暂时不同，要核对运行属性和变更时间。配置、参数及日志可能含凭据，应在外发前脱敏。

教学输出：

```text
LoadState=loaded
ActiveState=failed
SubState=failed
Result=start-limit-hit
ExecMainCode=1
ExecMainStatus=1
NRestarts=5
```

`start-limit-hit` 表示启动频率触发限制，是反复失败后的结果。需要回到前面的第一次退出日志，不能只执行 `reset-failed` 掩盖故障。属性支持和状态集合依 systemd 版本变化，参考[systemctl 手册](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html)。

## 3. 程序没运行，还是运行后失败

| 证据 | 解释方向 | 下一步 |
| --- | --- | --- |
| `LoadState=not-found/bad-setting/masked` | unit 不存在、配置错误或被屏蔽 | 核对名称、来源和 mask 意图 |
| `status=203/EXEC` | systemd 执行程序失败 | 路径、权限、解释器、二进制格式、挂载和安全策略 |
| `status=200/CHDIR` | 进入工作目录失败 | 目录存在性、权限、挂载及隔离视图 |
| 应用输出配置解析错误后退出 | 程序已启动 | 核对真正读取的配置及参数 |
| `Result=timeout` | 某启动/停止阶段未在限时内完成 | Type、就绪通知、ExecStartPre 和依赖等待 |
| 被 SIGKILL 或 OOM 记录 | 进程被终止 | cgroup、内核、编排器与人工操作证据 |

不能把所有 203 错误都解释为“文件不存在”：脚本的 shebang 指向缺失解释器、CRLF、架构不符或 LSM 拒绝也可能导致执行失败。`ExecMainCode/Status` 必须结合退出与信号语义，不能把信号号当作应用退出码。

## 4. 为什么手工运行正常

```bash
systemctl show order-api.service \
  -p User -p Group -p WorkingDirectory -p ExecStart \
  -p EnvironmentFiles -p RootDirectory -p ProtectSystem \
  -p ReadWritePaths -p LimitNOFILE -p MemoryMax
namei -l /opt/order/bin/server
file /opt/order/bin/server
findmnt -T /opt/order/bin/server
```

systemd 不默认执行交互式 Shell 的登录脚本，`ExecStart` 也不是任意 Shell 命令行：管道、重定向等不能照搬终端语法。程序依赖终端里导出的变量、相对路径或用户权限时，需要显式设计 unit，而非放宽全部安全限制。

例如服务以 `User=order` 运行，`WorkingDirectory=/srv/order`，但配置中的 `./data` 实际被解析为 `/srv/order/data`。手工在另一个目录启动成功，只说明另一条路径可用。若有 `ProtectSystem`、`RootDirectory` 等隔离，还应检查服务看到的文件系统与管理员视图是否一致。

## 5. `active` 为什么不等于业务健康

`Type=simple` 与 `Type=exec`、`notify`、`oneshot` 对启动完成的定义不同。`notify` 依赖程序按协议发就绪通知；不支持通知的程序不能只改 `Type=notify`。`oneshot` 配合 `RemainAfterExit=yes` 出现 `active (exited)` 可以是正常状态，不表示后台进程一定丢失。

即使进程存活且端口监听，也可能因数据库不可用而无法服务。必须补上应用级就绪检查，并确认检查是否真的覆盖关键依赖。检查本身应轻量、限时且无业务写入副作用。

## 6. 重启策略如何放大故障

`Restart` 决定哪些退出触发重启，`RestartSec` 控制等待时间，`StartLimitIntervalSec/StartLimitBurst` 限制启动频率。它们不修复错误配置，也不提供业务幂等。

```text
错误密码 → 启动失败 → 立即重启 → 重复认证 → 下游锁定账户
持续内存增长 → OOM → 重启 → 短暂恢复 → 再次 OOM
```

先区分程序退出、超时和外部终止，再决定是否调整策略。把 `Restart=always` 和更大的超时写进所有服务，会把失败隐藏在无限等待和循环重启里。

若怀疑 OOM，可查看同窗口内核日志和该服务 cgroup 的事件；`MemoryMax` 是限制，不是已用内存。主机尚有空闲内存并不能排除服务自己的 cgroup 达到上限。

## 7. 修改配置后的安全顺序

先备份并审查明确的 unit/drop-in，使用本机版本的 `systemd-analyze verify` 检查语法与相关引用，确认依赖和权限。`daemon-reload` 重新加载 unit，不自动重启应用；`reload` 请求应用重载也不等价于重新执行 `ExecStart`。

修复后应验证稳定运行窗口、正确的进程身份、真实应用就绪、资源趋势和未新增重启。只有根因已经处理，才考虑清除失败状态并恢复服务；涉及中断的操作按变更窗口执行，不能在排查脚本中无条件重启所有 failed unit。

## 8. 自检与答案

1. **Start request repeated too quickly 是根因吗？** 通常是失败过于频繁的结果，根因在更早的启动或应用日志。
2. **`daemon-reload` 会让应用读取新的业务配置吗？** 不一定。它重载 systemd unit，业务配置由应用自己的加载机制决定。
3. **服务返回 exit 0 后仍不停重启，可能吗？** 可能，取决于 Type 和 Restart。长期服务意外正常退出也可能被配置为自动重启。

参考：[systemd.service](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)、[systemd.exec](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)、[systemd.unit](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html)。
