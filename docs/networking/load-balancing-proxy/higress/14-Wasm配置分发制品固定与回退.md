---
title: "Higress Wasm 配置分发、制品固定与回退"
sidebar_label: "14. Wasm 配置分发、制品固定与回退"
sidebar_position: 14
description: "解释WasmPlugin匹配、phase/priority、控制面翻译、OCI/VM加载、配置版本与实例，区分业务failOpen和宿主失败策略。"
tags: [Higress, WasmPlugin, OCI, 配置, 回退]
---

# Higress Wasm 配置分发、制品固定与回退

## 1. 配置发布与二进制发布是两件事

Wasm 插件需要至少两类输入：代码制品和规则配置。相同二进制配不同规则，行为会不同；相同 tag 拉到不同二进制，也会导致副本差异。

一次发布应记录 Higress/数据面镜像、CRD、SDK/编译链、Wasm digest、配置 Schema、策略版本、匹配范围和顺序。本文以 **Higress 2.2.8** 产品版本为基线，不能把滚动 SDK 页中新增接口当作所有旧二进制都有的能力。

## 2. 从 WasmPlugin 到请求

```text
WasmPlugin / 受控配置入口
 → Controller 读取、校验与转换
 → 数据面配置分发
 → Gateway 获得配置和制品位置
 → 拉取/验证/编译/实例化与配置初始化
 → 请求匹配 phase、priority、域名/路由等范围
 → Stream 执行回调
```

不是每次请求都重新拉取 Wasm。配置分发、代码缓存、VM 实例和每请求上下文有不同生命周期；具体是否复用和何时替换由目标版本决定。[Wasm 生效原理](https://higress.cn/docs/latest/user/plugins/wasm-dev/wasm19/)。

## 3. 一个只表达匹配和版本的配方

下面 `[W]` YAML 使用 `WasmPlugin` 结构；域名和 digest 为教学占位，不能直接部署。`policyVersion` 等是自定义插件 Schema，不是宿主内置策略系统。

```yaml
apiVersion: extensions.higress.io/v1alpha1
kind: WasmPlugin
metadata:
  name: tenant-check
  namespace: higress-system
spec:
  url: oci://registry.example.invalid/gateway/tenant-check@sha256:0000000000000000000000000000000000000000000000000000000000000000
  phase: AUTHZ
  priority: 100
  defaultConfigDisable: true
  defaultConfig:
    schemaVersion: 1
    policyVersion: policy-7
  matchRules:
    - domain: ["canary.example.invalid"]
      configDisable: false
      config:
        schemaVersion: 1
        policyVersion: policy-7
```

digest 固定内容身份，但占位摘要不表示存在真实镜像。正式发布应核对 OCI 访问凭据、签名/来源、Wasm 内容、SDK/ABI 和配置兼容，不能只检查 YAML 能解析。

`defaultConfigDisable: true` 关闭未匹配请求的全局启用，命中域名的规则再显式启用，避免“只有一个 canary matchRule”却仍在其他路由执行默认配置。应在目标 CRD 和实际匹配结果中核对这两个开关。

`matchRules` 决定作用范围；`phase` 决定执行阶段；`priority` 参与同阶段排序。不要用一个很大的数字期待跨阶段压过所有插件。鉴权依赖前置身份时，仍要核对实际链路；默认规则和匹配覆盖也要按目标 CRD/实现解释。

## 4. 两种 fail-open 不能混淆

自定义插件的 `defaultConfig.failOpen` 只是它自己解析的业务字段。除非插件明确实现，它没有任何效果；它也不能决定插件尚未加载、VM 初始化失败时宿主怎么办。

应分别定义：配置翻译失败、制品拉取失败、VM/插件初始化失败、请求运行异常、外调失败和业务明确拒绝。宿主失败行为按实际数据面能力与配置验证，不能用一个自定义布尔值统称。

因此“配置写了 failOpen=false”不等于所有失败都强制拒绝。安全边界需要同时覆盖制品、匹配、阶段、宿主和插件自身规则。

## 5. 灰度应固定目标和完整组合

先限定测试域名或受控 Route，再选择数据面范围，记录预期副本集合。核对 Controller 转换、下发、拉取、初始化和真实请求，而不是只看 Kubernetes 对象存在。

同 tag 重推会破坏复现，版本化配置但不版本化二进制也无法解释行为。制品、规则和缓存语义必须一起管理；全局配置和路由覆盖应做差异预览。

一个副本加载失败时，先阻止继续扩大，保留错误与版本；不要把策略失败改成全放行来“完成灰度”。

## 6. 回退路径

保留上一组已知良好的 digest、配置、匹配范围和依赖。先判断旧代码能否读取当前配置 Schema，必要时恢复兼容配置，再检查数据面真正激活。

正在运行的旧/新流可能并存。回退新请求路径不撤销已发送内容，也不自动清除决策缓存；是否需要排空、重建缓存或等待旧流结束，应按协议风险决定。

下面只读取本地导出的对象，不接触集群：

```bash
# [R] 查看制品、阶段及匹配；输入来自受控导出
yq '.spec | {"url": .url, "phase": .phase, "priority": .priority, "matchRules": .matchRules}' wasmplugin.yaml
```

该命令使用 Mike Farah yq v4 的对象构造表达式；不同同名工具语法可能不同。输出只证明文件内容，不证明数据面已经使用它。

## 7. 自检与解答

**问：defaultConfig.failOpen=false 能保证 Wasm 拉取失败时拒绝请求吗？**

答：不能。它只是自定义插件业务配置，插件未加载时甚至没有机会读取。宿主加载失败与插件运行失败必须分别定义并验证。

**问：priority 足够大，插件是否一定先于所有认证逻辑执行？**

答：不一定。阶段先后与同阶段优先级是不同维度，还要考虑实际 Filter 链和匹配。应根据依赖顺序设计，不能仅比较一个数字。

## 8. 参考资料

- [Higress 2.2.8 正式版本](https://github.com/higress-group/higress/releases/tag/v2.2.8)
- [Wasm 生效原理](https://higress.cn/docs/latest/user/plugins/wasm-dev/wasm19/)
- [Wasm 插件使用](https://higress.cn/docs/latest/plugins/intro/)
- [默认关闭全局配置的使用示例](https://higress.cn/docs/himarket/himarket-db-log-pusher/)
- [yq 对象构造语法](https://mikefarah.gitbook.io/yq/operators/create-collect-into-object)
