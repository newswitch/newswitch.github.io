---
title: "阿里云 WAF 学习路线"
sidebar_label: "00. 阿里云 WAF 学习路线"
sidebar_position: 0
description: "从 Web 请求防护边界进入 WAF 3.0，学习接入、TLS、真实来源、规则、误拦截、日志、容量与变更恢复。"
tags: [阿里云, WAF, HTTP, 安全, 学习路线]
---

# 阿里云 WAF 学习路线

Web Application Firewall（Web 应用防火墙）在请求进入应用前进行相应的协议与规则检查。它能减少部分恶意或异常请求进入源站，但不能代替应用授权、漏洞修复、身份管理与上游抗流量冲击能力。

## 1. 与相邻组件的区别

| 组件 | 主要对象 | 不能直接替代 |
| --- | --- | --- |
| 安全组/网络 ACL | 网络访问范围 | HTTP 业务规则 |
| Nginx/API 网关 | 代理、路由、鉴权、流量治理 | 完整的云 WAF 防护服务 |
| WAF | Web 请求与规则、相应应用层保护 | 所有带宽层防护和业务授权 |
| Anti-DDoS | 网络流量与资源耗尽防护等 | 全部业务逻辑与数据安全 |

产品能力存在交叉，不按“L7 只能 WAF、L3/L4 只能某一种套餐”机械划分。应按所购产品的功能与接入链确认。

## 2. 版本与范围

本系列按 2026-12-14 核对的 **WAF 3.0 正式产品文档**组织。接入方式、地域、受保护资源、版本与付费功能会影响支持范围；WAF 2.0 的旧截图与 API 不作为默认配置。

当前接入文档包含云原生、CNAME 和混合云方式；不能沿用旧资料将其概括为只有两种。[接入总览](https://www.alibabacloud.com/help/en/waf/web-application-firewall-3-0/access-management)。

## 3. 阅读顺序

1. [接入方式与流量路径](./01-CNAME云原生混合云接入与流量路径.md)：请求有没有经过防护，源站怎样被访问。
2. [规则、TLS 与真实来源](./02-规则TLS真实来源与误拦截分析.md)：检查的对象、动作与误拦截证据。
3. [日志、容量、变更与排障](./03-日志容量变更恢复与故障排查.md)：用请求证据验证规则和业务状态。

通用前置内容为 [TLS/PKI](../../../../networking/security/tls-pki/00-TLS与PKI从零到生产学习路线.md)与 [Nginx](../../../../networking/load-balancing-proxy/nginx/00-Nginx从零到精通学习路线.md)。

## 4. 自检与解答

**问：开启 WAF，是否可以不再修复应用漏洞？**

答：不可以。WAF 是防护层之一，规则无法替代应用逻辑、授权、依赖升级与数据保护。

**问：有了 Nginx 限流，是否等于购买了云端大流量清洗能力？**

答：不是。本机拒绝请求发生在流量已经到达相关网络/主机之后，不能自动保护已经拥塞的上游带宽。

## 5. 参考资料

- [WAF 3.0 产品介绍](https://www.alibabacloud.com/help/en/waf/web-application-firewall-3-0/product-overview/what-is-waf)
- [Anti-DDoS 学习路线](../anti-ddos/00-AntiDDoS学习路线.md)
