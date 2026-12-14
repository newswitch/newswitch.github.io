---
title: "Squid 学习路线"
sidebar_label: "00. Squid 学习路线"
sidebar_position: 0
description: "从正向代理和 CONNECT 到 ACL、认证、缓存、部署与日志，学习 Squid 的技术边界。"
tags: [Squid, 正向代理, 缓存]
---

# Squid 学习路线

这里的 Squid 是 Web 代理，不是 Ceph 的同名发行代号。它可以作为受控正向代理及缓存，协议转发、访问控制、缓存键与认证都有独立机制。

本组使用 7.8 正式系列文档和发行信息，不以旧版指令或开发分支为默认。[正式版本](https://www.squid-cache.org/Versions/)、[配置参考](https://www.squid-cache.org/Doc/config/)。

## 1. 阅读路径

[HTTP/CONNECT 与缓存](./01-正向代理CONNECT缓存与请求路径.md) → [部署与 ACL](./02-部署ACL认证TLS与安全边界.md) → [日志与容量](./03-访问日志缓存内存磁盘容量与排障.md)。

不启动代理、不开放端口、不配置解密流量。学习片段仅允许回环访问；未授权代理、流量截获与证书替换不属于本文步骤。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：Ceph Squid 的文章能否替代 Web 代理 Squid？**

答：不能，同名只是字符串相同，系统、配置和数据路径完全不同。

**问：使用 HTTPS 代理是否就一定在代理上解密全部业务内容？**

答：不一定，普通 CONNECT 建立隧道，代理可不终止目标 TLS；解密是另一项高影响能力。
