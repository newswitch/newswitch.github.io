---
title: "Apache httpd MPM、模块、VirtualHost 与请求生命周期"
sidebar_label: "01. Apache httpd MPM、模块、VirtualHost 与请求生命周期"
sidebar_position: 1
description: "解释 prefork、worker、event 的执行模型以及虚拟主机、模块钩子、权限和处理器选择。"
tags: [Apache HTTP Server, HTTP, 代理]
---

# Apache httpd MPM、模块、VirtualHost 与请求生命周期

## 1. MPM 管理执行资源

prefork 以多进程模型为主，worker 采用进程/线程，event 改善相应异步连接管理。可用 MPM 与模块线程安全、平台和构建相关，不能只根据并发数字切换。

MaxRequestWorkers、进程/线程配置与空闲连接管理共同限制容量；一个连接不必始终占用相同业务资源，但阻塞模块仍可能占用线程。[MPM](https://httpd.apache.org/docs/2.4/mpm.html)。

## 2. 请求选到哪里

连接到监听地址后，按相应端口/Host 或 TLS SNI 选择 VirtualHost，再经过 URL/文件映射、访问控制、认证/授权、过滤和 Handler。DocumentRoot 只是一种内容映射，代理与 FastCGI 可能不读取本地静态文件。

同端口多个虚拟主机的默认匹配、通配和配置顺序有意义；直接用 IP 测试可能进入与真实域名不同站点。

## 3. 模块不是随便越多越好

mod_ssl、mod_proxy、mod_proxy_fcgi、缓存、压缩和认证模块分别增加处理能力和攻击/维护面。启用模块后指令才有效，第三方模块还需检查 ABI/线程模型和升级兼容。

```bash
apachectl -M
apachectl -S
```

前者查看模块，后者解析虚拟主机布局；命令名/配置路径随发行版可能不同，不混淆 apache2/httpd 包。解析会加载相应配置/模块，不能把任意不可信配置当无风险文本。

## 4. 权限与处理器

文件系统权限与 Require 指令共同决定访问，URL 路由正确不表示服务账户能读文件。PHP 可通过 FPM/FastCGI 等方式处理，不能把所有 Apache+PHP 都默认成进程内 mod_php。

### 4.1 思考与答案 {/* #思考与答案 */}

**问：用 IP 能访问默认页，域名却 403，可能是什么？**

答：VirtualHost、路径映射、Require/认证或文件权限不同，IP 默认站点成功不能代表域名站点。

**问：切到 event MPM 是否所有 PHP 部署都无需验证？**

答：不是，模块线程安全与 FPM/进程内方式不同，必须核对整条执行链。
