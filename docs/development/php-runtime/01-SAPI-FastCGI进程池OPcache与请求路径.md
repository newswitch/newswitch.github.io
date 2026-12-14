---
title: "PHP SAPI、FastCGI、进程池、OPcache 与请求路径"
sidebar_label: "01. PHP SAPI、FastCGI、进程池、OPcache 与请求路径"
sidebar_position: 1
description: "解释 HTTP 到 FastCGI 的脚本映射、FPM Worker、池模式与代码缓存，区分进程并发和请求超时。"
tags: [PHP, PHP-FPM, 运行时]
---

# PHP SAPI、FastCGI、进程池、OPcache 与请求路径

## 1. 请求经过什么

HTTP 入口选择脚本 → FastCGI 参数/连接 → FPM Pool 排队 → Worker 执行 PHP → 数据库/外部服务 → 响应。SCRIPT_FILENAME 决定解释哪个文件，不能让不可信输入任意改变文件映射。

FastCGI 不是 HTTP，直接用普通 HTTP curl 访问 FPM 端口不构成正确协议验证。[FPM 配置](https://www.php.net/manual/en/install.fpm.configuration.php)。

## 2. Worker 与池模式

pm=static、dynamic、ondemand 具有不同进程创建策略，pm.max_children 限制相应 Worker 数。它不等于请求/秒，吞吐还取决于平均/尾部服务时间和下游等待。

```ini
[learning]
user = learning-php
group = learning-php
listen = 127.0.0.1:9000
listen.allowed_clients = 127.0.0.1
pm = dynamic
pm.max_children = 8
pm.start_servers = 2
pm.min_spare_servers = 1
pm.max_spare_servers = 3
```

隔离示例需预先准备低权限账户、目录和相应系统配置，不实际执行，也不是生产推荐。TCP 回环与 Unix Socket 的权限方式不同，不能复制一组参数同时假定两者生效。

## 3. OPcache

OPcache 缓存相应已编译脚本，减少重复解析/编译，不是任意业务数据缓存，也不自动让所有 Worker 共享所有变量。代码更新后的可见性受时间戳检查、部署方式和重载影响；关闭检查需要明确失效/发布机制。

CLI 的 OPcache 配置与 FPM 未必相同，不能用 CLI 一次执行时间推导 Web 稳态性能。[OPcache](https://www.php.net/manual/en/intro.opcache.php)。

## 4. 超时与下游

入口 FastCGI 超时、FPM 请求终止、PHP 执行时间限制和数据库/HTTP 超时各有语义。客户端断开或代理返回 504 不保证后台写入已取消，业务重试仍需幂等。

pm.max_requests 可用于相应进程生命周期管理，不应作为所有内存泄漏的唯一修复；不断重建 Worker 也增加冷启动和连接压力。

### 4.1 思考与答案 {/* #思考与答案 */}

**问：max_children=8 是否意味着只能接受每秒 8 个请求？**

答：不是，它约束同时处理的相应 Worker，吞吐由每请求服务时间、排队和下游共同决定。

**问：OPcache 是否可以替代 Redis 缓存订单查询结果？**

答：不能，它主要缓存代码编译结果，不等于业务状态缓存。
