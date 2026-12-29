---
title: "OCI 索引、Digest 与离线镜像信任链"
sidebar_label: "04. OCI 身份与离线信任链"
sidebar_position: 4
description: "沿 OCI Index、Manifest、Config 和 Layer 理解镜像身份，区分内容完整性、签名者身份与离线分发的验证范围。"
tags: [OCI, 容器镜像, Digest, 签名, 供应链]
---

# OCI 索引、Digest 与离线镜像信任链

固定一个镜像 Digest，可以限定内容，却不能单独证明它来自可信构建者。离线复制镜像层，也不保证索引、签名和来源证明都已保留。需要把内容图与信任关系放在一起理解。

前置阅读 [NGC 身份与镜像引用](./02-NGC镜像身份权限与制品生命周期.md)。这里解释通用 OCI 原理，NGC、Harbor 或其他 Registry 仍各有自己的权限与分发行为。

## 1. 镜像是一张内容图，不是一个 tar 文件名

```text
Tag → Index Digest
      ├─ linux/amd64 → Manifest A → Config A + Layers
      └─ linux/arm64 → Manifest B → Config B + Layers
```

Index 汇总具体平台的 Manifest，Manifest 引用配置和层；部分镜像直接引用单平台 Manifest，不经过 Index。父对象保存子对象的内容描述，形成内容寻址关系。定义见 [OCI Index](https://github.com/opencontainers/image-spec/blob/main/image-index.md) 与 [OCI Manifest](https://github.com/opencontainers/image-spec/blob/main/manifest.md)。

因此顶层 Index Digest、选中的平台 Manifest Digest、Config Digest 和本地运行时显示的 Image ID 不应混为一谈。排查“同版本为什么不同”时，先确定比较的是哪一层。

### 1.1 为什么重新压缩会改变分发摘要

把基础层解压后的同一条 tar 字节流分别以两种压缩级别打包。假如压缩结果不同，Manifest 中层描述符的 `digest` 就不同，引用这些层的 Manifest 内容也会改变。但 [OCI 配置里的 DiffID](https://github.com/opencontainers/image-spec/blob/main/config.md) 针对**未压缩的层字节流**，本例可以相同。两个目录看起来一样，不代表导出的 tar 字节流相同：文件顺序、时间戳和权限等也参与表示。

再考虑相同的应用层 L2 分别叠在基础层 B1 和 B2 上。L2 自己的 DiffID 不变，不代表整个文件系统视图相同。`ChainID` 把有序父链和当前层的 DiffID 结合起来，说明为什么判断可复用性时还要看它叠在谁上面。运行时具体如何索引快照取决于实现，不要拿 ChainID 猜磁盘目录名。

所以跨仓库或跨节点对照时，先说清是要验证发布引用、平台内容、分发字节还是已经展开的快照。要判断这些差异对启动耗时的影响，再读[下载、解包与容器写层](./05-从镜像拉取到容器启动与节点缓存.md)。

### 1.2 只构建了两个平台，为什么索引中有四行

先用 [imagetools inspect](https://docs.docker.com/reference/cli/docker/buildx/imagetools/inspect/) 读仓库返回的原始对象。标签只用来发现根摘要；需要多次查询时，用第一步输出中的顶层 Digest 固定后续读取，以免两次观察的不是同一版。

```bash
docker buildx imagetools inspect registry.example.com/ai/infer:v7

# IMAGE_BY_DIGEST 由上一步的仓库路径和完整根摘要组成
docker buildx imagetools inspect "${IMAGE_BY_DIGEST:?need pinned image}" --raw |
  jq -r '.manifests[]? |
    [.platform.os, .platform.architecture, .digest,
     .annotations["vnd.docker.reference.type"] // "-",
     .annotations["vnd.docker.reference.digest"] // "-"] | @tsv'
```

一种 BuildKit 输出如下，摘要已缩写，顺序不是识别依据：

```text
linux    amd64     A    -                       -
linux    arm64     B    -                       -
unknown  unknown   X    attestation-manifest    A
unknown  unknown   Y    attestation-manifest    B
```

X、Y 是附带证明的清单。第四列标明用途，第五列能让读者把 X 关联到 A、把 Y 关联到 B。再读取 X 的描述和证明正文，才知道里面是来源证明、SBOM 还是其他声明。这四行既不是四个可运行平台，也没有证明每个平台的两种材料都齐全。

这是 [Docker 构建证明的存放约定](https://docs.docker.com/build/metadata/attestations/attestation-storage/)，不是所有 OCI 对象都必须有这两个注解。不能把所有 `unknown/unknown` 都认作证明或直接删掉。若命令没有打印行，先检查原始文档的 `mediaType` 和命令退出状态：单平台清单可能只有 `config`、`layers`，没有 `manifests`。

## 2. Digest 验证字节，不替代来源授权

Digest 根据内容计算。文件被改动后，应当不能继续匹配原来的摘要；但攻击者完全可以给恶意内容计算一个新的正确摘要。下载内容与摘要一致，证明的是完整性，不是组织是否允许使用它。

Tag 还可被重新指向。只记录 `release`，下一次拉取可能得到不同内容；固定顶层 Digest 后，多架构节点仍可能选择不同的平台子 Manifest。这不是漂移，而是被同一个 Index 明确引用的不同内容。

GPU 兼容性属于另一层：平台 Manifest 指向 AMD64，不表示对应 CUDA、驱动和 GPU 架构都已兼容。内容身份和运行契约都需要验证。

## 3. 删除一个平台，为什么顶层身份也会变化

假设 Index I 引用 A、B 两个平台 Manifest。离线转存时仅保留 A，并重新生成单平台 Index J。即使 A 的字节完全没有改变，J 的内容也与 I 不同，因此不能继续把 J 声称为 I。

如果签名绑定的是 I，就不能仅因为 A 来自 I，自动把对 I 的信任当成对任意新 J 的签名。策略需要明确验证顶层对象、平台对象以及两者引用关系中的哪些部分。

相同道理适用于改 annotations、重新序列化或转换清单格式：逻辑上看似相同的对象，其字节身份可能已经改变。迁移验收应检查工具实际保留了什么，而不只比较可读名称。

## 4. 签名验证还需要允许的身份

签名校验至少要回答：签名是否有效，绑定哪个 Digest，验证使用哪个受信任公钥或证书链，以及签名者是否符合组织策略。Keyless 验证还需要约束身份与 OIDC issuer，不能只检查“证书存在”。见 [Cosign 签名验证](https://docs.sigstore.dev/cosign/verifying/verify/)。

例如两个构建流水线都能产生数学上有效的签名，但只有指定发布流程被允许进入生产。若准入策略只检查“有签名”，仍会接受不应信任的签名者。

签名也不承诺内容无漏洞。来源证明说明构建来源与过程，SBOM 描述组成，漏洞扫描则依赖扫描规则和数据库时间。它们回答不同问题，不能互相代替。

## 5. 关联制品不会因复制层而必然一起迁移

OCI 使用 subject、referrers 等机制关联其他制品；实际 Registry、签名工具及旧式兼容存储方式会影响发现与复制。内容图的下载与反向关联查询不是同一个动作，参见 [OCI Distribution 规范](https://github.com/opencontainers/distribution-spec/blob/main/spec.md)。

只复制镜像的 Config 和 Layers，可能留下签名、SBOM 或证明材料。即使 Registry 支持保存它们，也要确认复制工具是否请求了关联对象、是否保留引用，以及接收端验证工具能否找到。

因此离线清单应分别记录镜像根、实际平台集合、依赖对象、验证材料与信任策略。制品存在但无法发现，和制品根本没有复制，是两种不同问题。

### 5.1 根摘要没变，证明为什么还会丢

从箭头方向判断，而不是从仓库页面上“附件”的位置判断：

- **索引指向证明清单**：I 中写着 X 的摘要。删掉该描述符再序列化会得到另一份索引；若保持 I 不变却没有复制 X，目标就保留了指向缺失对象的引用。此时只拉 A 仍可能成功。
- **外部证明指向主体**：证明 S 的 subject 指向 I。新增 S 不需要重写 I，因此两个仓库拥有同一个 I，也可能只有一个能发现 S。还需区分没有读取权限、发现接口不兼容、复制规则遗漏与对象已删除。

诊断顺序是：比根摘要 → 沿索引读取必需子项 → 从主体反查外部关联对象 → 用目标集群的验证身份重新检查。仓库内怎样看这些证据见[Harbor 扫描与签名](../../../automation/repositories/harbor/05-扫描SBOM签名与不可变制品.md)，如何应用于 Pod 见[镜像供应链准入](../../kubernetes/security/cluster/16-镜像签名验证与供应链准入.md)。

## 6. 离线验证必须提前准备信任材料

没有网络时，验证方不能临时依赖在线获取全部证书、日志证据或策略。应按所用签名方案准备受信任根、签名或 bundle、身份约束及所需时间/透明度证据，再验证具体工具支持的离线模式。

不能为了解决离线报错就跳过身份、摘要绑定或日志相关检查。哪些证据可离线验证、哪些新鲜度要求需要另行满足，应由明确策略决定。把验证器、可信根和镜像都从同一个未验证包里取出，还会形成自证信任的循环。

受信任根应通过独立可信渠道引入；同一个包内附带的公钥可以作为材料，但不能仅凭它附在包里就被信任。

## 7. 用闭包理解完整离线交付

设部署根引用主镜像、init 镜像和 sidecar；主镜像又有两个平台版本。完整交付取决于目标平台策略以及全部运行依赖，而不是只看 Deployment 的第一个容器。

教学例子：两个平台各有 2 GiB 的独有层，共享层 1 GiB。保存完整多架构内容，在忽略元数据时共需 5 GiB；只保存其中一个平台则约 3 GiB。后者更小，但不再具备两个平台的交付能力，也不能沿用未核对的顶层身份。

完整性验证后还要进行目标环境的启动与功能验证；签名有效不能代替 CUDA 或目标应用验收。实践入口见[离线分发与运行验证](./03-NGC拉取故障离线分发与运行验证.md)。

## 8. 掌握检查

画出 Index、Manifest、Config 与 Layer 的关系；解释为什么同一个 Index 可以在两种架构上运行不同内容；说明新摘要正确为什么不等于来源可信；算出 5 GiB 与 3 GiB 的交付集合。最后指出：只复制镜像层、但遗漏关联签名时，应在哪一层发现缺口。
