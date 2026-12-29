---
title: "SSH 连接、认证与会话故障排查"
sidebar_label: "02. SSH 连接、认证与会话"
sidebar_position: 2
description: "沿 DNS、TCP、密钥交换、用户认证和会话建立分析 SSH 故障，解释日志、有效配置与安全修复边界。"
tags: [Linux, SSH, OpenSSH, PAM, 故障排查]
---

# SSH 连接、认证与会话故障排查

SSH 至少涉及两种身份：服务端用主机密钥证明“连接的是谁”，用户用公钥、口令或其他机制证明“登录的是谁”。认证成功之后，还要准备 PAM 会话、用户目录、Shell 和终端。因此“22 端口通”只是起点，“密钥正确”也不等于一定能得到交互终端。

## 1. 一次连接的阶段

```mermaid
flowchart TD
  A[客户端配置与名称解析] --> B[TCP 连接]
  B --> C[协议协商与密钥交换]
  C --> D[校验服务器主机身份]
  D --> E[用户认证与访问策略]
  E --> F[PAM 会话 / 用户目录 / Shell]
  F --> G[交互终端或远程命令]
```

先确定最后成功的是哪一段。每个阶段都有不同证据，不能用一个 `ping` 覆盖整条链路。

## 2. 客户端：观察，不绕过校验

以下命令会发起真实但有限的登录连接，并可能产生认证审计记录；不是被动抓包。只用于已授权目标，避免连续失败触发账户锁定。

```bash
ssh -G app-node.example.net
getent ahosts app-node.example.net
ssh -vvv -o ConnectTimeout=5 -o ConnectionAttempts=1 deploy@app-node.example.net
```

`ssh -G` 只展开客户端配置，可发现别名、端口、`ProxyJump`、用户和 IdentityFile 与预期不同。`-vvv` 的日志可能暴露账户、路径和拓扑，分享前脱敏，但不要删掉阶段和错误上下文。

| 最后观察到的现象 | 能推断什么 | 不能推断什么 |
| --- | --- | --- |
| 名称解析失败 | 尚未连接到 SSH 服务 | 服务器宕机 |
| Connection timed out | 建连或协议推进超时 | 一定是主机防火墙 |
| Connection refused | 某处返回拒绝，常见于无监听或主动拒绝 | 一定由目标 sshd 返回 |
| 主机密钥发生变化 | 当前身份与已信任记录不一致 | 一定是攻击，或一定只是重装 |
| Permission denied | 已进入认证阶段但未满足要求 | 密码一定输错 |
| Authenticated 后卡住 | 用户认证完成，问题可能在会话或后续路径 | 网络后续阶段绝无问题 |

主机密钥变化应通过资产记录或可信管理通道核对指纹；不要把 `StrictHostKeyChecking=no` 当成排障修复。

## 3. TCP 阶段：用两端视角定位

通过现有控制台或仍可用的管理连接，在服务端查看：

```bash
sudo ss -lntp '( sport = :22 )'
ip route get 192.0.2.10
systemctl status sshd --no-pager --full
```

Ubuntu 等发行版可能使用 `ssh.service`，也可能由 Socket 激活监听；端口也未必是 22。应以客户端有效配置和本机 unit 为准。

教学输出：

```text
LISTEN 0 128 127.0.0.1:22 0.0.0.0:* users:(("sshd",pid=900,fd=3))
```

这表明监听绑定到回环地址，不能用它解释“从其他机器应该可达”。若监听正确，继续比对安全组、主机防火墙、路由和源地址转换。没有目标端抓包或计数，单凭客户端超时不能确认报文在哪一跳丢失。

## 4. 认证阶段：看实际生效配置

```bash
sudo /usr/sbin/sshd -t
sudo /usr/sbin/sshd -T -C user=deploy,addr=192.0.2.10,host=client.example.net
sudo journalctl -u sshd --since '-10 min' --no-pager -n 100
```

`-t` 检查配置及主机密钥等有效性；`-T -C` 把连接条件代入 `Match` 规则后打印有效配置，并不会重载正在运行的服务。命令支持范围应核对本机 `man sshd`。仅查看文件中的一行，可能漏掉 `Include`、匹配条件或启动参数。[OpenSSH 手册](https://man.openbsd.org/sshd)定义了这些测试模式。

公钥认证还需检查目标账户是否存在、`AuthorizedKeysFile` 指向哪里、目录和文件所有者及权限是否被 `StrictModes` 拒绝、是否有 `AllowUsers/Groups`、证书有效期或额外认证要求。ACL、SELinux 标签和集中账户服务也可能参与，不能只执行一次 `chmod` 就结束。

```bash
getent passwd deploy
namei -l /home/deploy/.ssh/authorized_keys
getfacl /home/deploy/.ssh/authorized_keys
ls -ldZ /home/deploy /home/deploy/.ssh
```

不要输出私钥、口令和完整认证令牌。客户端日志显示“Offering public key”只表示发出了候选公钥，不表示服务端接受；继续找接受、拒绝和多因素认证阶段。

## 5. 认证成功后卡住：为什么不一定是 SSH 协议问题

会话建立可能查询 NSS/LDAP，执行 PAM 模块，访问网络 Home，读取 Shell 初始化文件或启动远程命令。其中任何一步都可能等待外部服务。

```text
教学日志摘要：
14:00:00 Accepted publickey for deploy ...
14:00:00 pam_unix(sshd:session): session opened ...
14:00:30 用户才看到提示符
```

这把关注点移向认证之后，但“session opened”不代表所有初始化已经完成。结合服务端子进程、挂载和同窗口日志检查，不能仅凭 30 秒等待就决定关闭 DNS 或 PAM。

可比较已授权的非交互命令和交互会话：

```bash
ssh -T -o ConnectTimeout=5 deploy@app-node.example.net /usr/bin/true
```

它仍经过认证和会话准备，也可能执行用户 Shell 的非交互初始化；成功并不能证明所有 Shell 配置无问题。若只有交互登录慢，可进一步检查交互启动文件和终端初始化，而非重建密钥。

## 6. 修复顺序与防止把自己锁在外面

修复必须对应证据：监听错误修监听，访问策略错误修授权，账户依赖超时修依赖。保留现有管理会话及带外入口，先做配置校验，再按本机服务管理方式安排受控重载，并从第二个客户端验证。不要先关防火墙、开放 root 口令登录或重启整机。

恢复标准包括目标来源能登录、应拒绝的来源仍被拒绝、用户权限正确、日志没有新增异常，并且管理通道未意外暴露。

## 7. 自检与答案

1. **端口通但认证失败，换网线有帮助吗？** 通常不解决认证问题；先看身份、有效策略和账户状态，但仍保留协议中途网络异常的可能。
2. **`sshd -t` 成功是否证明登录成功？** 不证明。它不替代真实来源地址、用户凭据、PAM 依赖和会话验证。
3. **删除 known_hosts 记录是否解决主机身份问题？** 只是移除信任记录；未核验新指纹前，这会失去原有身份保护。

参考：[ssh 客户端手册](https://man.openbsd.org/ssh)、[sshd_config](https://man.openbsd.org/sshd_config)。
