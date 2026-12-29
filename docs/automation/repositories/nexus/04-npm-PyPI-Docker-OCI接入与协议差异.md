---
title: "npm、PyPI、Docker、OCI 接入与协议差异"
sidebar_label: "04. npm、PyPI、Docker、OCI 接入与协议差异"
sidebar_position: 4
description: "区分 Nexus 包格式的索引、发布和认证，理解 npm Scope、PyPI simple、容器 Registry 入口及多架构制品。"
tags: [Nexus, npm, PyPI, Docker, OCI]
---

# npm、PyPI、Docker、OCI 接入与协议差异

Nexus 能管理多种格式，不代表这些格式共用一套客户端协议。网页路径能下载文件，不等于 npm、pip 或 Docker 可以把它当成自己的仓库入口。

## 1. 先分清索引和内容

| 格式 | 解析依赖需要的内容 | 发布与读取的边界 |
| --- | --- | --- |
| npm | 包元数据、版本、Dist-Tag、Tarball | Scope、Registry 与 Token 范围 |
| PyPI | Simple 索引、发行文件及元数据 | pip 读取与 twine 上传不是同一路径 |
| Docker/OCI | Manifest/Index、配置对象与 Layer | Registry API、认证挑战及路由 |
| Raw | 普通文件与路径 | 不自动获得上述格式的依赖解析语义 |

把 Wheel 放到 Raw 仓库，不会自动成为完整 PyPI 索引；把镜像 tar 上传到普通文件目录，也不会自动变成可以 `docker pull` 的镜像。

## 2. npm 的 Scope、Group 和发布

常见布局是内部 Hosted、上游 Proxy、统一读取 Group。客户端可以把默认 Registry 指向 Group，并把内部 Scope 明确指向受控位置：

```ini
registry=https://repo.example.com/repository/npm-public/
@example:registry=https://repo.example.com/repository/npm-private/
```

发布时显式选择内部 Hosted，不能只修改全局 Registry 后猜测发布落点。认证要按当前 npm 客户端和 Nexus 支持的方式配置，Token 必须限定主机与路径，不把实际 `.npmrc` 凭据提交 Git。[npm 格式](https://help.sonatype.com/en/npm-registry.html)

`package-lock.json` 固定部分解析结果和完整性信息，但其中的来源地址也可能影响迁移。迁入 Nexus 后应检查 Lockfile、Scope、Dist-Tag、代理元数据和下载来源；“改了 registry”不保证所有引用立刻改变。

## 3. PyPI 读取用 Simple，上传用 Hosted

pip 的示意读取配置：

```ini
[global]
index-url = https://repo.example.com/repository/pypi-public/simple/
```

twine 的上传目标应使用对应 Hosted 的上传 URL，例如 `https://repo.example.com/repository/pypi-private/`，不能把 pip 的 `/simple/` 直接当上传入口。身份通过受保护的配置或 CI Secret 提供。[PyPI 格式](https://help.sonatype.com/en/pypi-repositories.html)

私有包与公共包重名时，随意增加 `extra-index-url` 可能让解析混入不希望使用的公共版本。优先明确单一受控索引、包名策略、版本锁和 Hash 校验，不把多个索引当成严格按顺序的安全回退列表。

同一 Python 包可能有多个 OS、CPU 架构和 Python ABI 的 Wheel。缓存了一份 Linux x86_64 Wheel，不证明 ARM 或另一 Python 版本可离线安装。

## 4. 容器 Registry 的入口要单独设计

Docker 客户端通常访问 Registry 主机名与镜像路径，不能机械使用 Maven 风格 `/repository/...` 作为任意镜像名前缀。Nexus 支持的端口连接器、子域名或路径路由方式要按版本配置，并与反向代理、证书和客户端地址一致。[Registry 接入](https://help.sonatype.com/en/docker-registry.html)

```text
registry.example.com/team/order:1.2.3
```

这个名字假设管理员已建立 TLS Registry 入口并映射到正确仓库；前文只有 8081 Web 端口的 Compose **没有完成这项配置**，不能据此直接 Pull/Push。验证 `/v2/`、认证挑战、Token Realm、权限、上传与 Manifest 地址，不能只看首页能打开。

Tag 是可变引用，Digest 标识内容；多架构镜像的 Index 还引用不同平台 Manifest 和 Layer。固定一个 Index Digest 后，仍需要保留实际平台对应的全部引用对象，不能只备份一份页面里的标签名称。

## 5. 不把旧版 Group 规则写成永恒定律

Maven 等发布仍应指向明确 Hosted。本组采用的 Nexus 3.99 已引入 **OCI Group 的 Push 能力**，但这是特定格式、配置与版本能力，不等于所有 Group 都能写，也不应默认所有发行版都有同一授权。[3.99 变更](https://help.sonatype.com/en/sonatype-nexus-repository-3-99-0-release-notes.html)

同理，Nexus 的 Docker 格式支持与独立 OCI 格式能力要按目标仓库确认。选型时比较的是需要的具体协议、复制、扫描、权限和保留能力，不是只比较产品名称。

## 6. 理解检查与答案

**问题：把 PyPI 的 /simple/ 地址填给 twine 就能上传吗？**

答案：不能，Simple 是读取索引协议，上传应使用目标 Hosted 支持的上传地址和权限。

**问题：Nexus 网页 8081 能打开，是否就能 Docker Push？**

答案：不能，Registry 路由、认证挑战、TLS 和仓库能力要单独配置，Web 端口本身不证明这些已完成。

**问题：所有 Group 都不能写，或所有 Group 都能写，哪种说法对？**

答案：两种绝对说法都不准确。应按格式、版本、授权与具体配置确认；3.99 的 OCI Group Push 不能套用到 Maven 等所有格式。
