---
title: "GitLab Linux Package、Docker、Helm 部署与基础配置"
sidebar_label: "02. 部署方式与基础配置"
sidebar_position: 2
description: "比较 GitLab 三种部署方式，解释域名、TLS、SSH、持久卷、共享内存和服务验收。"
tags: [GitLab, Docker, Helm, 部署]
---

# GitLab Linux Package、Docker、Helm 部署与基础配置

选择部署方式前，先决定谁维护数据库、仓库存储、对象存储、证书和恢复流程。安装包或 Chart 只是交付方式，并不能消除这些依赖。

## 1. 三种方式的实际区别

| 方式 | 适合的起点 | 运维边界 |
| --- | --- | --- |
| Linux Package | 希望在 Linux 主机上按官方包管理组件 | 包版本、生成配置、服务管理、主机与数据盘 |
| Docker | 希望将官方包运行环境封装为容器 | 仍要维护持久目录、端口、主机与容器生命周期 |
| Helm | 已有可靠 Kubernetes 与依赖管理能力 | Chart/应用版本映射、Secret、PVC、外部依赖、Ingress 与恢复 |

Docker 镜像中的多组件服务不能直接当成“所有容器都无状态”。Helm 安装成功也不意味着生产数据库、对象存储和备份都已配置可靠。[官方安装文档](https://docs.gitlab.com/install/)提供了不同发行方式的前提。

## 2. Linux Package 的配置模型

包安装前确认支持的 OS/架构、系统资源、域名解析、端口与磁盘，并从受信任仓库选择完整正式补丁版本。不要把未知网络脚本直接作为通用安装教程。

常见配置入口是 `/etc/gitlab/gitlab.rb`。下面是假设证书文件已由受控流程提供的配置片段：

```ruby
external_url 'https://gitlab.example.com'
letsencrypt['enable'] = false
nginx['ssl_certificate'] = '/etc/gitlab/ssl/gitlab.example.com.crt'
nginx['ssl_certificate_key'] = '/etc/gitlab/ssl/gitlab.example.com.key'
```

域名、证书 SAN、客户端访问地址和入口代理应一致。私钥权限与 CA 链单独验收；不要为了绕过错误改成跳过 TLS 校验。

配置变更后，Linux Package 使用 `gitlab-ctl reconfigure` 生成并应用服务配置。这会修改运行状态，应在隔离环境或批准窗口执行。直接修改生成后的 Nginx 配置，可能在下一次 Reconfigure 时被覆盖。

## 3. Docker 部署要保留哪些目录

下面是教学 Compose 结构，不含现成凭据。执行前必须将 `GITLAB_IMAGE` 设为验证过的正式镜像完整引用，准备 DNS/TLS 与主机目录，并确认端口未占用：

```yaml
services:
  gitlab:
    image: ${GITLAB_IMAGE:?set-a-pinned-official-image}
    hostname: gitlab.example.com
    restart: unless-stopped
    shm_size: 256m
    ports:
      - "443:443"
      - "2222:22"
    volumes:
      - /srv/gitlab/config:/etc/gitlab
      - /srv/gitlab/logs:/var/log/gitlab
      - /srv/gitlab/data:/var/opt/gitlab
    environment:
      GITLAB_OMNIBUS_CONFIG: |
        external_url 'https://gitlab.example.com'
        letsencrypt['enable'] = false
        gitlab_rails['gitlab_shell_ssh_port'] = 2222
```

此配置假定证书已放到官方约定的 `/etc/gitlab/ssl/` 位置，或已在持久化 `gitlab.rb` 中指定路径。`GITLAB_OMNIBUS_CONFIG` 并不是把所有值自动写进 `gitlab.rb` 的持久备份；应单独保存 Compose、环境来源和配置。

443 是本例 HTTPS 入口；2222 是宿主机对外 SSH 端口，容器内部仍监听 22，客户端 Clone URL 也要使用正确端口。SSH、HTTP 和 Registry 地址不要因一个网页正常就跳过其他校验。

`shm_size` 调整容器 `/dev/shm` 的上限，背后仍消耗主机内存资源，不是新增物理内存，也不是显存。256 MiB 是此样例的显式配置，是否足够取决于实际组件负载，不能由此推导生产容量。

Docker 方式的官方细节见 [GitLab Docker Installation](https://docs.gitlab.com/install/docker/installation/)。不能把重建镜像当成数据恢复，更不能为了“干净重装”删除配置和数据挂载目录。

## 4. Helm 方式为什么不是直接套这个 Compose

GitLab Chart 会组织不同工作负载、配置和 Secrets，不能沿用单容器内部的文件布局假设。当前正式部署文档要求外部 PostgreSQL、Redis 和对象存储，不应照搬早期把开发内置依赖当生产默认的做法。还要明确 Gitaly 和备份 Toolbox 的位置、凭据与版本，按 [GitLab Chart 部署文档](https://docs.gitlab.com/charts/installation/deployment/)选择受支持组合。

Chart Version 与 GitLab Version 分别记录。PVC 的访问模式、存储延迟、快照范围和恢复能力，必须逐组件验证。节点或 Pod 自动重建不等于数据库与仓库状态自动一致。

## 5. 上线验收看业务路径

只读管理命令可先查看状态和版本：

```bash
sudo gitlab-ctl status
sudo gitlab-rake gitlab:env:info
sudo gitlab-rake gitlab:check SANITIZE=true
```

这些针对 Linux Package 环境，不直接用于 Kubernetes Toolbox。输出可能包含部署信息，分享前仍需脱敏。进程状态成功后，在批准的测试项目分别验证登录、权限隔离、HTTP/SSH Clone、Push、MR、Pipeline、LFS/Artifact 及通知等实际使用路径。

新平台的备份和恢复应在正式承载代码之前验证。把所有工作做到“能够登录”就结束，会留下密钥、制品、后台任务和灾备盲区。

## 6. 自检与解答

**问题：Docker 已经持久化 `/var/opt/gitlab`，为什么还要保存配置目录？**

数据与配置/Secrets 是不同集合。缺少对应密钥和实例配置，数据库中的加密字段及部分身份功能可能无法恢复。

**问题：Helm 比单主机部署天然更可靠吗？**

不天然更可靠。它提供编排能力，但依赖数据库、存储、Secret、控制面和恢复设计的质量，也增加组件边界。
