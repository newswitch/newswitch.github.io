---
title: "WAF CNAME、云原生、混合云接入与流量路径"
sidebar_label: "01. WAF CNAME、云原生、混合云接入与流量路径"
sidebar_position: 1
description: "比较 WAF 3.0 接入方式，解释 DNS、代理、TLS、Host/SNI、源站白名单及 IPv4/IPv6 路径，给出变更前核对步骤。"
tags: [WAF, CNAME, DNS, TLS, 源站, 云原生]
---

# WAF CNAME、云原生、混合云接入与流量路径

接入 WAF 的第一件事不是打开规则，而是确认哪些流量进入哪个防护对象、经过哪些代理、最终怎样抵达源站。若仍有另一条公开入口，某个域名看板正常不代表全部业务都被覆盖。

## 1. 三种方式的不同控制点

| 方式 | 典型控制点 | 需要管理 |
| --- | --- | --- |
| CNAME | 域名解析导向 WAF | 域名所有权、DNS、证书、回源和源站准入 |
| 云原生 | 受支持云资源集成 | 资源/账号/地域、关联对象及不同集成能力 |
| 混合云 | 本地防护节点或受支持网关集成 | 节点部署、容量、配置传播与故障策略 |

云原生不是“所有 ECS 和私网/IPv6 资源均自动支持”，混合云也不是无需额外节点和授权。按 [当前接入矩阵](https://www.alibabacloud.com/help/en/waf/web-application-firewall-3-0/access-management)选择，不根据名称推断功能相同。

## 2. CNAME 模式中的两段连接

```text
客户端 -- DNS 找到防护入口 --> WAF -- 回源连接 --> ALB/Nginx/应用
          客户端 TLS                回源 TLS 或 HTTP
```

CNAME 是 DNS 别名，不是用户请求体中的跳转。客户端仍访问原业务域名；WAF 需有匹配证书和对应站点规则。回源连接的地址、端口、Host 与 TLS SNI 各自承担不同角色。

回源目标若又解析回同一个 WAF 域名，可能形成环路。源站地址应是明确的后端目标，不能为了省事把公开防护域名再次写成回源地址。

## 3. HTTPS 需要核对两边

客户端到 WAF 的证书正确，不保证 WAF 到源站的证书也正确。源站证书的信任链、到期、主机名、SNI、协议与回源端口要分别检查。

例如用户访问 `portal.example.invalid`，源站位于 `origin.example.invalid`，应明确回源 HTTP Host 与 TLS 身份的配置意图，不能用一个 IP 字符串代替全部身份设置。

## 4. 可靠接入步骤

1. 盘点业务域名、A/AAAA、端口、API/流式协议、证书与代理链。
2. 确认对应方式和正式功能支持，配置受保护对象及回源。
3. 先保留源站健康检查和受控维护访问，再配置官方当前回源地址范围的准入。
4. 在授权维护窗口用正常业务/健康检查验证新入口的 TLS、路由与日志。
5. 修改 DNS 或启用云资源关联，观察不同解析节点、双栈与业务指标。
6. 进入稳定状态后核对遗漏入口与规则范围，保存回退条件。

不要在验证前一次性删除全部源站准入，也不要为解决回源错误长期开放全部公网。[CNAME 接入指南](https://www.alibabacloud.com/help/en/waf/web-application-firewall-3-0/add-a-domain-name-to-waf-in-cname-record-mode)。

## 5. 只读检查正常请求

以下域名为文档占位，只能替换为自己有权检查的服务；curl 会发送一个普通健康请求，不是压力或安全测试：

```bash
dig +noall +answer portal.example.invalid CNAME
dig +noall +answer portal.example.invalid A
dig +noall +answer portal.example.invalid AAAA
curl --connect-timeout 3 --max-time 10 -sS -o /dev/null \
  -w 'dns=%{time_namelookup} tcp=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}\n' \
  https://portal.example.invalid/healthz
```

curl 的这些时间大多是从请求开始累计到相应阶段，不可直接把它们相加当总耗时。DNS 缓存、连接复用和 HTTP 行为也会影响解释。

没有显示 CNAME 不必然证明没接入，云原生方式和 DNS 展平等可能有不同表现；需要与资源关联和访问日志交叉验证。

## 6. CDN、WAF 与双栈

存在 CDN 时，应画出实际的 DNS 与回源层次，再确定 WAF 在哪里检查、源站允许谁、客户端来源怎样可信传递。不同组合方案不是任意交换顺序都成立。[CDN 与 WAF](https://www.alibabacloud.com/help/en/waf/web-application-firewall-3-0/use-cases/cdn-and-waf-joint-protection-best-practice)。

同时检查 A 与 AAAA：只保护 IPv4，却保留另一条 IPv6 公网路径，会产生覆盖缺口。旧 DNS 缓存和长连接也可能让切换期间新旧路径并存。

## 7. 自检与解答

**问：DNS 已改成 WAF CNAME，是否所有客户端立刻走新路径？**

答：不是。解析缓存、递归解析器和现有长连接会造成过渡期，还要核对 A/AAAA 与其他入口。

**问：访问域名证书正常，为什么 WAF 仍可能报回源错误？**

答：前端和回源是不同连接，后者仍可能有地址、端口、Host/SNI、证书信任或源站准入问题。

**问：业务域名能作为同一 WAF 站点的回源域名吗？**

答：不能未经解析与路径核对就这样配置。如果它又指向当前防护入口，可能形成回源环路。

## 8. 参考资料

- [WAF 接入总览](https://www.alibabacloud.com/help/en/waf/web-application-firewall-3-0/access-management)
- [TLS 学习路线](../../../../networking/security/tls-pki/00-TLS与PKI从零到生产学习路线.md)
