---
title: "FTP 与 FTPS 学习路线"
sidebar_label: "00. FTP 与 FTPS 学习路线"
sidebar_position: 0
description: "区分 FTP、FTPS、SFTP，学习控制数据连接、主动被动模式、TLS、NAT、权限和传输排障。"
tags: [FTP, FTPS, 文件传输]
---

# FTP 与 FTPS 学习路线

FTP 使用控制与数据连接，FTPS 在相应 FTP 通道加 TLS，SFTP 是 SSH 文件传输协议；三者不是换一个端口的同一种服务。

## 1. 阅读顺序

[协议和连接](./01-控制数据连接主动被动TLS与NAT.md) → [部署与排障](./02-vsftpd部署权限证书日志与故障排查.md)。SSH/SFTP 另复用 [远程文件操作](../../../automation/scripting/python/02-cli-api-remote/08-SSH-SFTP-WinRM与远程执行.md)。

本组用正式 vsftpd 文档和协议解释，实际包安全修复与 TLS 支持按发行版核对；不部署、不创建用户、不开放端口或传输文件。[vsftpd](https://security.appspot.com/vsftpd.html)、[FTP RFC](https://www.rfc-editor.org/rfc/rfc959)、[FTPS RFC](https://www.rfc-editor.org/rfc/rfc4217)。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：SFTP 是否就是 FTP 开启 SSL？**

答：不是，前者基于 SSH，后者是 FTPS，协议、连接和认证不同。

**问：21 端口可达，是否证明列目录和下载都正常？**

答：不能，FTP 数据通道、NAT、过滤、TLS 和路径权限仍可能失败。
