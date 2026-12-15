---
title: "Deployment、Replica 与应用组合"
sidebar_label: "21. Deployment、Replica 与应用组合"
sidebar_position: 21
description: "设计 Ray Serve Deployment 图、Replica 资源、DeploymentHandle、FastAPI Ingress、配置覆盖、版本和应用边界。"
tags: [Ray Serve, Deployment, Replica, DeploymentHandle, FastAPI]
---

# Deployment、Replica 与应用组合

一个 Application 可以由多个 Deployment 组合：入口负责协议，预处理和模型独立扩缩，后处理负责结果。拆分的
收益必须大于新增的序列化、队列、网络和故障复杂度。

## 1. 单体起步

先用一个 Deployment 建立性能基线：

```python
from ray import serve

@serve.deployment(ray_actor_options={"num_cpus": 2, "num_gpus": 1})
class ModelAPI:
    def __init__(self):
        self.model = load_model()

    def __call__(self, request):
        return self.model(parse(request))

app = ModelAPI.bind()
```

只有当阶段需要独立资源、独立扩缩或复用时再拆分。

上例的 `load_model()` 和 `parse()` 是应用自行提供的函数，代码展示 Deployment 边界，不是可直接运行的完整模型服务。

## 2. 组合图

```text
Ingress
├─ Auth/Validation
├─ Encoder Deployment（CPU）
├─ Model Deployment（GPU）
└─ Postprocess Deployment（CPU）
```

```python
@serve.deployment
class Ingress:
    def __init__(self, encoder, model):
        self.encoder = encoder
        self.model = model

    async def __call__(self, request):
        payload = await request.json()
        tokens = await self.encoder.remote(payload["text"])
        return await self.model.remote(tokens)

app = Ingress.bind(Encoder.bind(), Model.bind())
```

## 3. Deployment 边界判断

适合拆分：

- CPU/GPU 资源不同；
- 扩缩容曲线不同；
- 多个应用共享同一能力；
- 故障或发布边界不同；
- 需要独立批处理。

不适合拆分：

- 每步极短且数据很大；
- 强依赖同一进程状态；
- 拆分只为代码目录好看；
- 跨阶段请求数没有减少，反而增加传输。

## 4. Replica 资源

```python
@serve.deployment(
    num_replicas=2,
    ray_actor_options={
        "num_cpus": 4,
        "num_gpus": 1,
        "memory": 16 * 1024**3,
    },
)
class Model:
    ...
```

资源在 Replica 生命周期内占用。模型内部线程、显存、Object Store 和子 Actor 需要额外建模。

这里是 Ray 的逻辑资源声明，不等于操作系统强制隔离：`num_cpus` 参与调度，并不会单独给进程建立独占 CPU；`memory` 用于调度预算，不是容器内存硬限制；`num_gpus: 1` 也不代表自动把模型显存限制在固定字节数。节点/Pod 的 cgroup、GPU 可见性、框架分配器和应用并发还要分别控制。[Deployment 资源配置](https://docs.ray.io/en/latest/serve/configure-serve-deployment.html)

## 5. 拆分是否值得：一个输入案例 {/* #41-拆分是否值得一个输入案例 */}

假设每次请求预处理 5 ms、GPU 推理 40 ms、后处理 2 ms。如果拆成三个 Deployment 后，每条边增加 3 ms 排队与传输，单请求并不会因为拆分自动变快；它换来的是预处理可按 CPU 独立扩容、GPU 模型可单独更新。若每步还传递数百 MiB 中间结果，网络和对象存储压力可能盖过收益。

判断时应同时比较端到端延迟、各阶段吞吐、传输字节和故障范围。把输入解析为最小业务对象再调用 Handle，避免为了分层复制整个 HTTP Request 或巨大张量。

## 6. Replica 放置 {/* #5-replica-放置 */}

`max_replicas_per_node` 可限制同一 Deployment 在单节点的 Replica 数，提高故障分散。Placement Group 可表达单个
Replica 内多个 Worker 的资源。不要混淆“Replica 间反亲和”和“Replica 内多 GPU 成组放置”。

## 7. FastAPI Ingress {/* #6-fastapi-ingress */}

```python
from fastapi import FastAPI
from ray import serve

api = FastAPI()

@serve.deployment
@serve.ingress(api)
class API:
    @api.get("/health")
    async def health(self):
        return {"ok": True}
```

协议验证、文档和 Middleware 可用 FastAPI；容量保护仍应在网关和 Serve 队列层完成。

## 8. 配置文件优先 {/* #7-配置文件优先 */}

开发使用 Decorator，生产用 Serve Config/RayService 覆盖 Replica、资源、Autoscaling、Route 和日志。代码定义默认值，
部署配置定义环境差异，避免为副本数修改源码。

## 9. 多 Application {/* #8-多-application */}

多 Application 可以共享 Ray Cluster，但仍共享 Head、网络、对象存储和 Worker 容量。强隔离、不同信任租户或
版本冲突时使用不同集群。

## 10. DeploymentHandle {/* #9-deploymenthandle */}

Handle 调用应设置明确的请求类型、超时和错误契约。不要把 HTTP Request 对象跨多个 Deployment 传递；入口解析成
最小业务对象，减少耦合和序列化。

## 11. 状态与缓存 {/* #10-状态与缓存 */}

Replica 内缓存会随重启丢失，各 Replica 内容可能不同。缓存必须：

- 有大小上限；
- 有版本键和过期；
- Miss 可回源；
- 不保存唯一业务状态；
- 监控命中率和内存。

## 12. 初始化 {/* #11-初始化 */}

构造函数加载模型或连接时：

- 固定 Revision；
- 下载后校验并原子发布缓存；
- 设置初始化超时；
- 避免所有 Replica 同时冲击模型源；
- 健康检查区分进程和业务 Ready；
- 构造重试有上限。

## 13. 更新策略 {/* #12-更新策略 */}

代码、Runtime Env、Deployment Config 和 RayCluster Config 的变更路径不同。每次发布保存生成后的 Serve Config，
并通过新 Replica 预热、灰度和真实请求验证。

## 14. 故障设计 {/* #13-故障设计 */}

入口失败、预处理失败、模型失败和后处理失败应返回可分类错误。Handle 调用重试必须理解下游是否有副作用。模型
推理通常只读可重试，计费、写库和通知不应隐式重放。

## 15. 验收清单 {/* #14-验收清单 */}

- [ ] 每个 Deployment 有明确资源和扩缩容理由；
- [ ] 大对象没有在图中重复传输；
- [ ] Handle 接口和错误契约稳定；
- [ ] Replica 缓存可丢失、可重建、有上限；
- [ ] 构造冷启动和失败重试已压测；
- [ ] 多应用共享集群的隔离边界明确；
- [ ] 配置可以从同一镜像生成不同环境部署。

下一篇：[Ray Serve 路由、批处理与自动扩缩容](./22-Ray-Serve路由批处理与自动扩缩容.md)。

## 16. 理解检查与答案 {/* #15-理解检查与答案 */}

**问题：为 Replica 声明 `memory=16 GiB`，是否就能保证进程超过 16 GiB 被 Ray 按该值硬隔离？**

答案：不能据此保证。逻辑调度预算与操作系统内存限制不同，还需检查 Pod/cgroup、Ray 内存管理及实际工作集。

**问题：两个 GPU Replica 是否必然具有节点级高可用？**

答案：不是。还要验证它们实际落在哪些节点/故障域、资源是否足够，以及失去一份后剩余容量能否承接业务。

## 17. 官方资料 {/* #官方资料 */}

- [Configure Deployments](https://docs.ray.io/en/latest/serve/configure-serve-deployment.html)
- [Model Composition](https://docs.ray.io/en/latest/serve/model_composition.html)
- [HTTP and FastAPI](https://docs.ray.io/en/latest/serve/http-guide.html)
