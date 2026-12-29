---
title: "mTLS、客户端证书、服务身份与 SPIFFE"
sidebar_label: "13. mTLS 与工作负载身份"
sidebar_position: 13
description: "从客户端证书握手进入工作负载身份、SPIFFE ID、授权映射、信任域和证书轮换。"
tags: [mTLS, SPIFFE, SPIRE, 客户端证书, 工作负载身份]
---

# mTLS、客户端证书、服务身份与 SPIFFE

mTLS 在服务端认证之外增加客户端证书认证。它解决“连接对端持有什么受信任身份”，不自动解决业务级权限。

## 1. 握手差异

服务端发送 CertificateRequest 后，客户端返回：

```text
Client Certificate
Client CertificateVerify
Client Finished
```

服务端检查：

- 链是否到达受信任客户端 CA；
- 是否在有效期内；
- EKU 是否允许 `clientAuth`；
- 身份字段是否符合命名规则；
- CertificateVerify 是否证明私钥持有；
- 吊销或短生命周期策略是否满足。

## 2. 认证与授权分开

```text
mTLS 认证结果：spiffe://example.org/ns/prod/sa/frontend
授权策略：允许调用 orders 的 GET /v1/orders
```

若只验证“由公司 CA 签发”而不检查具体身份，任何持有该 CA 叶子证书的主体都可能获得过宽访问。

## 3. 身份放在哪里

传统内部 PKI 可能使用 Subject CN/OU 或 DNS SAN。工作负载身份更适合使用明确 URI SAN。SPIFFE ID 形式：

```text
spiffe://trust-domain/path
spiffe://example.org/ns/prod/sa/frontend
```

路径语义由组织或平台定义，必须稳定、可授权、不能依赖容易漂移的 Pod IP。

## 4. SPIFFE 与 SPIRE

- SPIFFE：工作负载身份规范和 API；
- SPIRE：实现 SPIFFE 的运行系统之一；
- SVID：工作负载身份文档，可表现为 X.509-SVID 或 JWT-SVID；
- Workload API：工作负载获取并轮换身份材料的本地接口；
- Trust Bundle：验证信任域身份所需的根材料。

Agent 先证明节点身份，再根据工作负载选择器向符合条件的进程提供 SVID。应用或 Sidecar 不需要把长期私钥烘焙进镜像。

## 5. 服务网格 mTLS

网格常见路径：

```text
Application → Local Proxy ==mTLS==> Remote Proxy → Application
```

证书证明的是 Proxy 代表的工作负载身份。需要区分：

- 应用到本地 Proxy 是否明文；
- Sidecar/Ambient 数据面终止位置；
- STRICT/PERMISSIVE 模式；
- 对端认证策略与授权策略；
- 非网格工作负载如何互通。

## 6. 轮换与长连接

新证书通常只影响新握手。已建立 TLS 连接可继续使用原会话流量密钥，直到连接关闭或策略主动重连。因此轮换验证要覆盖：

- 文件或 Secret 已更新；
- 代理/进程已加载新证书；
- 新连接展示新序列号；
- 旧长连接是否需排空；
- 新旧信任 Bundle 是否有重叠窗口。

### 6.1 两个方向各换一次 CA，要换哪边的文件

订单客户端 C 使用客户端链 C1，库存服务端 S 使用服务端链 S1。假设新旧根相互独立，没有交叉签名，双方强制 mTLS，应用身份和授权策略不变。表中“信 S1”指信任能验证 S1 链的 CA，不是直接信任那张叶证书。

| 阶段 | C 出示 | S 信任的客户端链 | S 出示 | C 信任的服务端链 | 新建完整握手 |
|---|---|---|---|---|---|
| 初始 | C1 | C1 | S1 | S1 | 通过 |
| 客户端抢先换证（反例） | C2 | C1 | S1 | S1 | S 拒绝客户端 |
| 服务端抢先换证（反例） | C1 | C1 | S2 | S1 | C 拒绝服务端 |
| 双方先扩展信任 | C1 | C1、C2 | S1 | S1、S2 | 通过 |
| 先替换服务端 | C1 | C1、C2 | S2 | S1、S2 | 通过 |
| 再替换客户端 | C2 | C1、C2 | S2 | S1、S2 | 通过 |
| 旧依赖清零后收紧 | C2 | C2 | S2 | S2 | 通过 |

只切换服务端时，客户端身份那两列不必跟着动。若只更换中间 CA 且根未变，先查服务端是否送齐新的中间链、验证端是否固定了中间证书，不要一律新增根。

### 6.2 谁在报告 unknown ca

[OpenSSL 客户端诊断](https://docs.openssl.org/3.5/man1/openssl-s_client/)可以显式指定连接地址、SNI、校验名、本地信任包以及向服务端出示的客户端身份。以下仅用于获授权的测试服务，假定文件已由安全渠道提供。示例使用分离文件，客户端中间链文件不包含叶证书；没有中间链时省略 `-cert_chain`。

```bash
openssl s_client -connect stock.shop.svc:8443 \
  -servername stock.shop.svc -verify_hostname stock.shop.svc \
  -verify_return_error -CAfile /run/orders/tls/stock-roots.pem \
  -cert /run/orders/tls/client-leaf.pem -cert_chain /run/orders/tls/client-intermediates.pem \
  -key /run/orders/tls/client.key -brief </dev/null
```

- 本地验证服务端证书时出现 `unable to get local issuer certificate`，优先查服务端发送的中间链和本端的 `stock-roots.pem`。
- 本端已验证服务端，但随后**收到对方发来的** `unknown ca`，应结合服务端日志查它验证的客户端链及客户端 CA 配置。若前面还有代理，先确定到底是哪一段的对方。
- 仅看到服务器证书验证成功，不能证明对方已经接受本端身份。特别是 TLS 1.3，后续警报可能在继续读写时才到达。还要用同一端点完成一次预期允许的只读业务请求，核对服务端实际识别的身份。若 HTTP 已返回 403，查响应来源及授权规则，不要直接改 CA。

复核时使用新进程建立不恢复旧会话的连接，覆盖不同副本、不同调用方和低频任务。只有确认旧链不再被依赖，才缩小信任集。旧根若已失陷，应按安全应急要求优先隔离，不能机械执行长期双信任。Kubernetes 内两个文件的来源见[Pod 短期证书与信任包投射](../../../../cloud-native/kubernetes/security/cluster/18-Pod短期证书与信任包投射.md)。

## 7. 故障模式

| 现象 | 常见原因 |
| --- | --- |
| `certificate required` | 客户端未发送证书 |
| `unknown ca` | 发出警报的一端无法按其信任配置接受对端证书链 |
| `unsupported certificate` | EKU/算法/格式不符合策略 |
| 认证成功但 403 | 身份未匹配授权策略 |
| 部分 Pod 失败 | 证书/Bundle 轮换不同步 |
| 新连接失败、旧连接正常 | 新证书、信任链或 SNI 配置错误 |

## 8. 练习与答案

**问题：** mTLS 成功后是否可以删除 API 鉴权？

不能。mTLS 给出连接主体身份，业务仍需执行资源和动作授权，必要时还要关联最终用户身份。

**问题：** 为什么不宜用 Pod IP 作为长期身份？

Pod IP 会随重建变化且可能复用，不能稳定表示工作负载职责。应使用受平台证明的逻辑身份。

## 9. 参考资料

- [SPIFFE Concepts](https://spiffe.io/docs/latest/spiffe-about/spiffe-concepts/)
- [SPIFFE X.509-SVID](https://github.com/spiffe/spiffe/blob/main/standards/X509-SVID.md)
- [RFC 8446 Client Authentication](https://www.rfc-editor.org/rfc/rfc8446)
