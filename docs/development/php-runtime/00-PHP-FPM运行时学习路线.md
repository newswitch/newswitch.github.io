---
title: "PHP 与 PHP-FPM 运行时学习路线"
sidebar_label: "00. PHP 与 PHP-FPM 运行时学习路线"
sidebar_position: 0
description: "从 SAPI、FPM 进程池与 FastCGI 到 OPcache、部署、容量、慢日志与发布，理解 PHP 服务运行。"
tags: [PHP, PHP-FPM, 运行时]
---

# PHP 与 PHP-FPM 运行时学习路线

本组聚焦已有 PHP 应用如何运行和排障，不扩成完整 PHP 语法/业务框架课程。PHP CLI、FPM 与 Apache 模块模式是不同 SAPI，使用的配置与生命周期可能不同。

采用受支持的正式 PHP 8.x FPM 接口，具体发行版/扩展和补丁从当前支持表确认；不照搬旧 PHP 7 的默认配置。[支持版本](https://www.php.net/supported-versions.php)、[FPM](https://www.php.net/manual/en/install.fpm.php)。

## 1. 阅读路线

[进程池、FastCGI 与 OPcache](./01-SAPI-FastCGI进程池OPcache与请求路径.md) → [部署、安全、容量与排障](./02-部署配置慢日志内存容量与发布.md)。

与 [Nginx FastCGI](../../networking/load-balancing-proxy/nginx/03-protocols/16-Nginx-WebSocket-SSE-gRPC-FastCGI与流式代理.md) 配合阅读。不安装/启动 FPM，不发布 PHP 文件或调用管理状态页。

### 1.1 思考与答案 {/* #思考与答案 */}

**问：php 命令行版本正常，是否能证明 Web 请求使用同一配置？**

答：不能，CLI 与 FPM 的二进制/SAPI、php.ini、Pool 和服务环境可能不同。

**问：FPM 是 Web 服务器吗？**

答：它主要管理 PHP FastCGI 工作进程，通常由 Nginx/Apache 等 HTTP 服务接入，不直接等同完整 HTTP 入口。
