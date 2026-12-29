---
title: "logrotate：文件轮转、应用 reopen 与保留策略"
sidebar_label: "02. logrotate：文件轮转、应用 reopen 与保留策略"
sidebar_position: 2
description: "理解日志路径与 inode、rename/create/reopen、copytruncate 风险、轮转状态和调用频率，分析日志不释放、丢失与采集落后。"
tags: [Linux, logrotate, inode, Nginx, 日志, 存储]
---

# logrotate：文件轮转、应用 reopen 与保留策略

应用写日志时使用文件描述符，文件名只是目录中的路径。logrotate 改变路径和归档，不会自动让所有写入进程换文件。理解这一点，才能解释“轮转成功但 access.log 一直空”“删掉日志磁盘却没释放”等现象。

## 1. rename、create 和 reopen 分别做了什么

```text
轮转前：access.log ──→ inode A ←── 应用 fd

改名后：access.log.1 → inode A ←── 应用仍持有原 fd
        access.log ──→ inode B     新建文件

reopen：access.log ──→ inode B ←── 应用关闭旧 fd，打开新路径
```

同一文件系统内 rename 不复制原文件内容；创建新文件也不会把旧 fd 自动重定向。若旧 inode 已没有路径但仍被进程打开，它通常仍占用空间。可以查询而不是立即截断它：

```bash
# [R] 观察路径与打开文件的差异
stat /var/log/nginx/access.log
sudo lsof +L1
```

`lsof +L1` 的结果可能含敏感进程与文件名，应限制传播。不要向 `/proc/PID/fd/N` 盲目写零来“清理空间”。参见 [tail 的文件跟踪语义](../02-file-content-text/05-tail命令详解.md)。

## 2. logrotate 由谁定时调用

logrotate 通常不是常驻守护进程，而由 cron 或 systemd timer 定期调用。配置中的 `daily` 表示满足条件时按日轮转，不表示程序每秒监视文件。

```bash
# [R] 先确认实际调用入口与版本
logrotate --version
systemctl list-timers --all --no-pager
systemctl cat logrotate.timer logrotate.service
```

不是所有发行版都提供这些 unit；也可能通过 `/etc/cron.daily/` 调用。应找到真实入口，不能另建第二个 timer 却保留旧入口，导致多次轮转和状态锁冲突。

`maxsize 100M` 也只有在程序被调用时才有机会判断。若日志每分钟增加 200 MiB，而 logrotate 每天运行一次，配置不能把活动文件严格限制在 100 MiB。

## 3. 核心策略如何组合

| 指令族 | 作用 | 需要注意 |
| --- | --- | --- |
| `daily/weekly/monthly` | 时间资格 | 依赖实际调用和状态记录 |
| `size` | 主要按大小判断 | 与时间条件有优先/覆盖关系，应查目标版本和配置顺序 |
| `minsize` | 时间到且达到最小大小 | 小文件可能继续等待 |
| `maxsize` | 达到大小时允许提前轮转 | 不是实时硬上限 |
| `rotate N` | 保留指定轮转代数 | 不是固定天数 |
| `maxage` | 按归档年龄参与清理 | 不把它当独立后台清理器 |
| `compress/delaycompress` | 压缩，或延后一代压缩 | 延后可给旧 fd/采集器留缓冲，但不会修复未 reopen |
| `missingok/notifempty` | 路径缺失或空文件处理 | 可能减少噪声，也可能掩盖应用根本未写日志 |
| `create` | 新活动文件的 mode/owner/group | 应与写入者及采集权限匹配 |
| `su` | 轮转文件操作的用户/组 | 不能据此认为 hook 脚本也以该用户执行 |

`include`、全局设置和局部 stanza 一起决定结果；重复匹配同一路径会产生冲突。一次只把同一日志交给一个轮转所有者。完整行为见 [logrotate(8)](https://man7.org/linux/man-pages/man8/logrotate.8.html)。

## 4. Nginx 教学配置与逐项解释

以下假设 Debian 风格的日志权限为 `www-data:adm`，Nginx 配置为 `/etc/nginx/nginx.conf`，管理员已确认 `/usr/sbin/nginx` 使用同一 PID 和 prefix。这不是适用于所有发行版的原样配置：

```text
/var/log/nginx/access.log /var/log/nginx/error.log {
    daily
    rotate 14
    maxsize 100M
    missingok
    notifempty
    compress
    delaycompress
    create 0640 www-data adm
    sharedscripts
    postrotate
        /usr/sbin/nginx -c /etc/nginx/nginx.conf -s reopen
    endscript
}
```

这里选择 rename/create 后通知 Nginx reopen，不要求重启 Worker。`sharedscripts` 让此 stanza 的 postrotate 不必为每个日志分别执行。命令、配置路径和 PID 定位错误，可能导致信号发送失败或发送给另一套实例。

重新打开日志与 `nginx -s reload` 是不同动作：reopen 面向文件句柄，reload 面向配置与 Worker 生命周期。没有必要为普通日志轮转每次重启整个服务。[Nginx 日志重新打开](https://nginx.org/en/docs/control.html#logs)解释了 master 与 worker 的配合。

hook 可以执行管理员权限操作，配置文件及其引用脚本不得由非信任用户任意修改；同时检查日志目录能否被替换、挂入符号链接或写入不受控文件。

## 5. 为什么不默认选 copytruncate

`copytruncate` 先复制内容，再把原 inode 截断，应用 fd 可以继续指向原文件。因此它适用于无法配合 reopen 的部分程序，但复制与截断之间的写入窗口可能丢日志。`create` 对这种保持原文件的模式没有相同作用。

```text
复制旧内容 ── 应用继续写入 ── 截断原文件
                   ↑
              此窗口存在丢失风险
```

还要考虑复制消耗的 I/O、临时空间、尾部采集器的 offset 处理，以及应用是否使用 append 模式。不要把 `copytruncate` 宣称为无损轮转或审计可靠性保证。优先使用应用支持的 reopen、原生日志滚动或适合的日志后端。

## 6. 调试与执行模式必须区分

```bash
# [R] 解析完整配置并显示判断过程，不修改日志和状态
sudo logrotate --debug /etc/logrotate.conf

# [R] 查看目标单项配置的语法和路径匹配
sudo logrotate --debug /etc/logrotate.d/nginx
```

单项调试可能缺少主配置的全局默认值，必须再从实际调度入口检查全局组合。教学 debug 摘录可能类似：

```text
considering log /var/log/nginx/access.log
  log does not need rotating
```

这表示当前条件未满足，不是轮转程序坏了。核对上次状态、时间、文件大小和空文件策略。

| 参数 | 含义 | 风险 |
| --- | --- | --- |
| `--debug/-d` | 显示决策，不实际轮转或更新状态 | 不能证明 hook 实际可成功 |
| `--verbose/-v` | 增加输出，仍可能实际轮转 | `[W]`，不要当只读 |
| `--force/-f` | 强制轮转，仍可能执行清理与 hook | `[D]`，可能删除最老归档 |
| `--state/-s FILE` | 指定状态文件 | 改状态身份会改变轮转判断和并发协调 |
| `--skip-state-lock` | 跳过状态锁 | 可能并发操作同一日志，不用于常规解锁 |

生产状态文件常在 `/var/lib/logrotate/` 一类位置，以实际包与 unit 为准。它记录上次轮转等信息，也用于协调进程；不是日志索引，不是成功采集记录。调试不要为了“重新试一下”删除状态文件。

## 7. 常见故障的证据链

| 现象 | 优先证据 | 下一步 |
| --- | --- | --- |
| 配置 daily，却几天没归档 | timer/cron 日志、状态文件、debug | 区分没调用和不满足条件 |
| 新文件空，`.1` 持续增长 | 应用 fd/inode、postrotate 输出 | 检查 reopen 信号与实例身份 |
| 报 unsafe permissions | 父目录属主、可写权限、su 与策略 | 修正信任边界，不直接开放 777 |
| 轮转后应用 permission denied | create/ACL/SELinux、应用用户 | 验证新文件可写与采集器可读 |
| 磁盘仍满 | 打开的已删除文件、压缩临时空间、归档 | 先识别持有者与保留对象 |
| 采集器漏日志 | inode/offset、轮转频率、压缩和清理 | 对齐采集落后时间，不只调 rotate 数字 |

## 8. 容量与保留算例

教学假设：日志每天原始 12 GiB，压缩后为原始的 25%，保留十四个每日归档，另有一个活动文件和一个尚未压缩的归档。估算空间至少为：

```text
13 × 12 × 25% + 12 + 12 = 63 GiB
```

这里十四份归档中只有十三份已压缩，还没加临时压缩空间、突发余量和其他日志。若每天因大小轮转四次，十四代覆盖的时间会明显缩短。需要长期查询和防篡改时，应同时设计集中采集与独立留存，不能只靠本机轮转。

## 9. 自检与解答

**问：`logrotate -v` 可以当作安全预览吗？**

答：不能。verbose 只增加日志，并不关闭执行；只读决策检查应使用 debug，且 debug 不会验证真实 hook 和应用 reopen。

**问：为什么 access.log.1 在增加，而新 access.log 一直为空？**

答：应用可能仍持有改名前的 inode。应查看 fd、postrotate 和实例 PID，确认 reopen 是否成功，而不是仅重新创建新文件。

**问：`maxsize 100M` 为什么没有挡住 10 GiB 的活动日志？**

答：logrotate 只在被调用时判断条件，不是实时文件大小限制。应核对调用频率、增长速率、状态和失败记录，并预留突发空间。

## 10. 参考资料

- [logrotate 上游实现与配置手册](https://github.com/logrotate/logrotate)
- [Nginx Controlling nginx](https://nginx.org/en/docs/control.html)
- [Linux proc_pid_fd](https://man7.org/linux/man-pages/man5/proc_pid_fd.5.html)
