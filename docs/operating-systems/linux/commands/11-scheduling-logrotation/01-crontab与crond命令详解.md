---
title: "crontab 与 crond：时间匹配、运行环境与可靠任务"
sidebar_label: "01. crontab 与 crond：时间匹配、运行环境与可靠任务"
sidebar_position: 1
description: "从 cron 调度链理解用户表与系统表、表达式、时区、百分号、锁与超时，并用日志定位未触发、执行失败和重复任务。"
tags: [Linux, cron, crontab, Cronie, Shell, 定时任务]
---

# crontab 与 crond：时间匹配、运行环境与可靠任务

`crontab` 管理调度表，`cron/crond` 是读取规则并启动命令的守护进程，真正的工作由子进程完成。三者职责不同，所以“表里有一行”“守护进程在线”“任务成功”必须分别验证。

本文按常见 Cronie/Vixie 风格解释基本行为；`-T`、`CRON_TZ`、集群扩展等不是所有实现共有。发行版上的 Debian cron、Cronie 和 BusyBox crond 不能只凭命令名互换参数。参见 [crontab(1)](https://man7.org/linux/man-pages/man1/crontab.1.html)及本机手册。

## 1. 从一分钟到一个子进程

```text
读取用户表及系统表
→ 按时钟检查可匹配的规则
→ 确定执行用户与环境
→ 使用指定 Shell 解释命令
→ 等待/收集输出
→ 写调度日志或投递邮件
```

守护进程一般周期性检查规则变化，不需要每次修改表都重启服务。不要手动再启动一个 `crond` 来“让新配置生效”，否则可能引入重复调度。

## 2. 用户表和系统表不能混写

用户表由 `crontab -e` 管理，基本格式为五个时间字段加命令：

```text
# 用户 report 的表，没有额外的用户名字段
15 2 * * * /opt/report/bin/daily-report
```

`/etc/crontab` 与 `/etc/cron.d/` 的系统格式多一个执行用户：

```text
# 系统表：时间后面必须写用户
15 2 * * * report /opt/report/bin/daily-report
```

把系统表装进用户表，`report` 就会被当成命令；漏掉系统表的用户，后面的路径可能被当成用户名。用户 spool 文件不应直接编辑，应通过管理命令保持权限与更新机制正确。

```bash
# [R] 查看当前用户与指定用户的表
id
crontab -l
sudo crontab -u report -l
```

`no crontab for report` 表示该用户没有安装表，不证明所有系统任务都不存在。还要检查 `/etc/cron.d/`、系统表以及发行版周期目录的调度入口。

## 3. 五个字段如何匹配

```text
分钟  小时  月中的日  月  星期
0-59  0-23  1-31     1-12  0-7（常见实现中 0 和 7 都是周日）
```

| 表达式 | 含义 | 易错点 |
| --- | --- | --- |
| `*/10 * * * *` | 每个小时的 0、10、20……分钟 | 是日历字段匹配，不是上一次完成后等十分钟 |
| `30 2 * * *` | 每日 02:30 | 要考虑调度时区、停机和夏令时 |
| `0 9 * * 1-5` | 周一到周五 09:00 | 不是工作日历，不排除节假日 |
| `0 3 1 * *` | 每月一日 03:00 | 不代表“间隔三十天” |
| `0 3 1 * 1` | 月初一日或每周一 03:00 | 在常见实现中，日与星期都受限时是 OR |

步长只在所在字段内展开。`*/7` 分钟可匹配 0、7……56；56 分到下一小时 0 分只差四分钟。需要严格的相对时间间隔，应该选单调计时或任务系统，而不是把日历表达式想成循环计时器。

表达式规则详见 [crontab(5)](https://man7.org/linux/man-pages/man5/crontab.5.html)。Quartz 的秒字段、`?` 等语法不能直接复制到 Linux 用户表。

## 4. 时区、重启和漏跑

Cronie 可用 `CRON_TZ=Asia/Shanghai` 为表指定调度时区；仅在命令前设置 `TZ` 可能只影响子进程的时间显示，不能据此假定调度时间已改变。日志采用的时区也可能与表不同，应保留明确偏移。

普通 cron 不为关机期间每个错过的分钟持久建单。夏令时跳跃和时钟回拨如何处理，还与实现及规则类型有关，不应依靠一个时间表达式实现严格不漏不重。

`@reboot` 与 cron 服务启动相关，不能当成“网络和数据库均可用后启动”。有依赖顺序的开机任务应使用服务管理器，并由应用重试真实依赖。见 [cron(8)](https://man7.org/linux/man-pages/man8/cron.8.html)。

## 5. 为什么手动执行成功，cron 却失败

交互终端中的 alias、已激活的虚拟环境、当前目录、SSH Agent 和 Shell 初始化文件不一定存在于任务环境。

```text
SHELL=/bin/sh
PATH=/usr/local/bin:/usr/bin:/bin
MAILTO=ops@example.invalid
15 2 * * * /opt/report/bin/daily-report >> /var/log/report-job/run.log 2>&1
```

以上是用户表教学配置：`report` 用户、脚本目录、日志目录和邮件投递都需提前配置。`MAILTO` 只有配合可工作的邮件传输才有通知效果。使用 `MAILTO=""` 并丢弃全部输出，会让失败很难被发现。

脚本内部显式切换工作目录、引用变量、使用确定的解释器。虚拟环境程序可直接写绝对路径，例如 `/opt/report/venv/bin/python`，不要依赖上次交互登录时执行过 `activate`。

命令中的未转义 `%` 在传统 cron 语义里有特殊处理，单纯加 Shell 引号也不一定能保护。复杂日期、管道和多行逻辑放进脚本，调度表只保留脚本入口，能减少两层语法交互。

## 6. 重入、超时与幂等不是同一件事

若任务每五分钟触发、每次运行八分钟，默认可能出现多个实例。以下用户表只展示本机互斥与有限运行时间：

```text
*/5 * * * * /usr/bin/flock -n -E 75 /var/lib/report-job/report.lock /usr/bin/timeout --signal=TERM --kill-after=30s 20m /opt/report/bin/daily-report >> /var/log/report-job/run.log 2>&1
```

前置条件是锁文件父目录和日志目录已存在、权限属于预期执行用户，所有入口使用同一个锁；`flock` 与 GNU `timeout` 的实际路径应在目标机确认。

| 机制 | 解决什么 | 不解决什么 |
| --- | --- | --- |
| `flock -n` | 同一锁上的本机竞争立即失败 | 不自动提供跨机器分布式锁或业务去重 |
| `-E 75` | 将锁竞争退出码与普通业务失败区分 | 不会自动产生告警 |
| `timeout` | 到期发信号，必要时升级终止 | 不会回滚已写数据库或已发送的请求 |
| 业务幂等键 | 重试同一业务区间不重复产生效果 | 不代替执行时限和资源限制 |

锁竞争可能退出 75；GNU timeout 到期通常返回 124，强制终止等情况还需按实际退出码判断。不要只把“非零”统一解释成数据库异常。

本机锁最好使用本地文件系统。多机任务需要额外的领取、租约和 fencing 机制；NFS 上放一个同名文件不是完整的分布式任务协议。

## 7. crontab 常用操作与风险

| 操作 | 含义 | 影响 |
| --- | --- | --- |
| `crontab -l` | 列出当前用户表 | `[R]` |
| `crontab -e` | 编辑并安装当前用户表 | `[W]` |
| `crontab -u report -l` | 查询指定用户表，通常需权限 | `[R]` |
| `crontab FILE` | 用文件替换整张当前用户表 | `[W]`，不是追加一行 |
| `crontab -T FILE` | 部分 Cronie 版本支持语法测试 | `[R]`，先查帮助 |
| `crontab -r` | 删除当前用户整张表 | `[D]`，不用于单条任务停用 |

变更前导出原表到权限受控的位置，审阅完整差异，再安装新表。不要使用“读取失败也继续”的管道拼接表，否则查询错误可能把原有任务覆盖掉。支持 `-T` 也只检查语法，不证明脚本、账号、依赖和业务正确。

访问控制还可能涉及 `cron.allow/cron.deny`、PAM、账户到期和 SELinux。能执行 `crontab -l` 不等于任务拥有数据库或文件权限。

## 8. 四层排查顺序

```bash
# [R] 先确认主机时间与实现；服务名按发行版选择
date --iso-8601=seconds
timedatectl status
command -v crontab
systemctl status crond.service --no-pager
journalctl -u crond.service --since '1 hour ago' --no-pager
```

Debian/Ubuntu 常见服务名为 `cron.service`；不要为查询方便启动另一套守护进程。可能看到如下教学日志摘录，具体格式由实现决定：

```text
CROND[21860]: (report) CMD (/opt/report/bin/daily-report)
```

这只能说明已尝试交付命令，不能证明报表已经生成。继续沿以下路径取证：

1. **未触发**：表归属、表达式、时区、守护进程、文件权限、格式和最后换行。
2. **已触发立即失败**：解释器、PATH、工作目录、CRLF、依赖文件、账号及安全策略。
3. **运行很久或重入**：锁竞争、子进程、阻塞的外部请求、资源限制和超时。
4. **退出为零但产物错误**：脚本是否吞错、处理区间是否正确、结果是否原子发布、有无业务校验。

监控应关注“最后成功时间”和“待处理区间”，不只看进程数。每天执行的任务连续两天无成功记录，即使每次运行只有一秒也应被发现。

## 9. 自检与解答

**问：`0 3 1 * 1` 是否只在恰好为周一的每月一日执行？**

答：在常见 Cronie/Vixie 规则中不是。日和星期同时受限时按 OR 匹配，可在每月一日及每周一执行；需要交集时应在脚本中检查日期或选择支持明确语义的调度器。

**问：任务加了 flock，是否就能安全重试转账？**

答：不能。本机互斥只控制同时运行；第一次可能已提交转账却在返回前失败，之后重试仍可能重复。需要业务幂等身份、持久完成记录和结果核对。

**问：cron 日志出现 CMD，但没有产物，应先重启 cron 吗？**

答：通常应先查子进程的环境、输出、退出码和业务依赖。CMD 是调度层证据，重启调度器不会自动修复脚本路径或数据库权限，还会改变现场。

## 10. 参考资料

- [Cronie 上游手册与实现](https://github.com/cronie-crond/cronie)
- [flock(1)](https://man7.org/linux/man-pages/man1/flock.1.html)
- [GNU timeout](https://www.gnu.org/software/coreutils/manual/html_node/timeout-invocation.html)
