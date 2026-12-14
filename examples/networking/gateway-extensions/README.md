# 网关扩展局部契约

对应 `docs/networking/load-balancing-proxy/gateway-extensions/03-扩展契约观测与故障定位.md`。

```bash
node --test examples/networking/gateway-extensions/contracts.test.mjs
```

17 项测试只在内存中检查键维度、到期边界、单次终态和跨块 UTF-8。依赖 Node 标准库，不启动 APISIX/Runner/Envoy/Higress、HTTP 服务或网络请求，不读取凭据。

输入已经是受信调用方提供的规范字段；代码不实现认证、资源规范化、签名、SDK 回调或实际授权缓存。原始元组键也不是秘密保护方案。测试通过不能证明真实代理配置、TLS、权限、Body/SSE 处理、取消、回退或性能正确。
