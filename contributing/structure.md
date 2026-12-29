# 目录结构与归档规则

## 仓库分工

```text
newswitch.github.io/
├── docs/                    # 技术正文：文件夹就是网站分类
├── blog/                    # 按日期发布的个人博客
├── src/
│   ├── data/domains.mjs      # 一级技术域、名称、排序和入口
│   ├── components/          # 可复用展示组件
│   ├── css/                 # 全站样式
│   ├── pages/               # 首页、lab 风格参考等独立页面
│   └── theme/               # Docusaurus 主题定制
├── static/img/              # 图片、技术图和分类图标
├── examples/                # 文章配套可执行源码
├── scripts/
│   ├── checks/              # 格式、链接、源码、运行和浏览器验证
│   ├── generators/          # 导航元数据和技术图生成
│   └── migrations/          # 有明确适用版本的一次性历史迁移
├── contributing/            # 不发布的维护说明、验证历史、迁移清单
├── sidebars.js              # 一级入口 + 基于物理目录的自动侧边栏
└── docusaurus.config.js     # 路由、主题、搜索与构建设置
```

`build/`、`.docusaurus/`、缓存和示例构建产物属于本地生成物，不作为文章源码提交。不要为了整理目录删除用户的本地产物或运行环境。

## 技术域

```text
docs/
├── intro.mdx
├── learning/             # 跨模块地图与阅读顺序
├── operating-systems/    # Linux 和 Windows：原理、命令与排障
├── hardware/             # CPU、DIMM、主板、硬盘、NIC、供电与固件
├── gpu/                  # NVIDIA、昇腾、整机、CUDA/CANN、互联和设备管理
├── networking/           # 协议、路由交换、数据中心、RDMA、代理与网络排障
├── storage/              # I/O、本地存储、NFS、Ceph、对象存储、AI 存储
├── cloud-native/         # 容器、Kubernetes、服务发现与服务网格
├── ai-systems/           # 运行环境、训练、推理、模型制品与 MLOps
├── data-systems/         # 数据库、缓存、消息、搜索、分析与大数据
├── development/          # 语言、框架及开发组件
├── sre/                  # 可观测性、性能、可靠性和事故复盘
├── automation/           # 自动化工具、交付与 DevOps
├── projects/             # 跨技术域的完整项目
└── personal-projects/    # 独立作品
```

一级目录只表达技术主题。二级及以下直接来自文件夹，不通过手写侧边栏拼出另一套归档位置。

公有云产品归 `docs/cloud-native/public-cloud/<vendor>/<product>/`。厂商公共基础放在对应厂商目录，ECS、RDS、OSS 等产品分别成目录；通用 Linux、网络、MySQL、Redis 和对象存储原理保留原归属，用相对链接连接，不复制成多套正文。

通用资源数据管理归 `docs/automation/platform/cmdb/`，运维控制面与 Go 系统集成归 `docs/automation/platform/operations-platform/`。NetBox 的网络意图、Go 语言基础、Rundeck 和 Temporal 产品教程保留原位置，使用相对链接衔接，不迁入一套重复课程。

跨产品网关扩展原理归 `docs/networking/load-balancing-proxy/gateway-extensions/`；APISIX Runner、Envoy ext_authz/xDS、Higress Wasm 的原生接口和版本限制仍归各产品目录，公共路线只做阅读串联，不复制产品正文。

训练节点维护、Checkpoint 协同和恢复验收归 `docs/ai-systems/training/job-lifecycle/`，硬件隔离和 RMA 保留 GPU Fleet 归属。kagent 产品内容归 `docs/automation/platform/kagent/`，与通用 `ops-agents/`、`operations-platform/` 通过链接衔接。

跨服务异步完成的测量、成熟窗口、未知结果与对账归 `docs/sre/reliability/business-sli/`。Prometheus、OpenTelemetry、Kafka及Outbox的产品原理保留各自主目录，通过链接复用，不为业务测量再复制一套组件课程。

跨服务流量、资源、排队、重试、扩容与故障域的容量原理归 `docs/sre/performance/capacity/`。LLM专属负载、HPA机制、数据库池化和多AZ数据语义保留原位置；公共容量章节链接这些专题，不重建一套产品部署课程。

## 重点子目录

```text
operating-systems/
├── linux/                # system-internals、commands、troubleshooting
└── windows/

automation/
├── git/                  # 版本控制
├── scripting/            # Shell、Python、Go、PowerShell
├── infrastructure/       # Ansible、Salt、Terraform、Packer
├── ci-cd/                # Jenkins、GitLab CI、GitHub Actions、环境隔离
├── repositories/         # GitLab 自建、Harbor、Nexus
├── secrets-policy/       # Vault、External Secrets、OPA
├── workflows/            # Argo Workflows、Rundeck、Temporal
└── platform/             # CMDB、平台开发、Backstage、Agent、kagent

networking/commands/
├── 00-网络命令参考库学习路线.md
├── 01-interface-routing/
├── 02-diagnostics-performance/
├── 03-dns-http-tls/
├── 04-firewall-conntrack/
└── 05-rdma/

storage/commands/
├── 00-存储命令参考库学习路线.md
├── 01-devices-filesystems/
├── 02-performance-health/
├── 03-lvm-raid/
├── 04-nfs/
├── 05-ceph/
└── 06-object-storage/

cloud-native/kubernetes/extensions/
├── 00-本章导读.md
├── 01-api-operators/
├── 02-admission/
├── 03-scheduling/
└── development/

cloud-native/kubernetes/ecosystem/
└── agones/               # 有状态对局、分配与回收

development/
├── java/                 # 语言、标准库、并发、JVM、构建、诊断
├── spring/
├── spring-boot/
├── java-components/      # 工具、Web、数据、缓存、容器、任务、Redis、会话、测试
├── python/
├── fastapi/
├── go/
└── gin/
```

Java 组件的独立文件夹保留，方便后续扩展。仅有一篇正文的分类直接链接该文，不再增加空的分类卡片页；展开时仍保留正文子项，防止 Docusaurus 把整个文件夹折叠为一个文章链接。以后增加第二篇时，应明确选择总览文章或生成索引。

Java 配套源码按主题命名为 `language-lab`、`standard-library-lab`、`concurrency-lab`、`build-testing-lab` 和 `jvm-diagnostics-lab`，不再按写作批次命名。

## 归档与命名

1. 每篇文章只有一个主归属；跨模块通过相对 Markdown 链接串联，不复制正文。
2. 通用硬件归 `hardware/`；GPU/NPU 架构与执行栈归 `gpu/`；PyTorch 和推理框架归 `ai-systems/`。
3. Kubernetes 网络、NetworkPolicy 归 `networking/kubernetes/`，PV/PVC/CSI 归 `storage/kubernetes/`，通用控制面及扩展归 `cloud-native/kubernetes/`。
4. MySQL、PostgreSQL、MongoDB 归 `data-systems/databases/`，通用备份/PITR/容灾归 `database-reliability/`；缓存、消息、搜索、向量库各有独立父目录。
5. 命令参考放在各技术域的 `commands/`，按操作对象分类。命令分组与学习路线可以不同：路线是阅读顺序，文件夹是内容归属。
6. 有学习顺序的文件使用 `00-`、`01-` 等前缀，`sidebar_label` 使用对应序号。不要只为凑统一篇数或层数拆分文章。
7. 文件夹使用稳定、可识别的英文技术名称；中文展示名称写入 `_category_.json`。系列入口使用 `00-xxx学习路线.md` 或学习地图。
8. 每个分类默认 `collapsed: true`。当前技术目录最深四级；新增更深层级前先判断能否去掉重复概念，不机械增加 `platform`、`articles`、`content` 层。
9. 技术文档统一位于 `/docs/...`。Docusaurus 按前缀解析规则生成 ID，通常会去掉排序数字，日期和类似版本号的名称有例外（如 `02-8021X`）；不要手工猜测路由。逻辑父子关系必须与本地一致。

## 导航维护

`src/data/domains.mjs` 只维护一级技术域，不保存文章列表。首页、文档导读、侧边栏共用它。修改一级标题、顺序或入口后执行：

```bash
npm run sync:navigation
npm run check
```

二级及以下由 `sidebars.js` 的 autogenerated 生成。网站分类与本地文件夹逐层对应，分类名称和显示顺序由 `_category_.json` 控制。每个 Markdown 文件（包括导读和单篇分类的唯一正文）都必须在所在文件夹下有且仅有一个独立条目，按文件序号排列。分类标题可以快捷打开同层文章或 generated-index，不能替代文件条目，也不能指向其他文件夹的正文。

编辑时，在文章底部点击“复制路径”，即可取得相对于仓库根目录的 `docs/…/NN-原文件名.md` 路径。该路径来自文档元数据，保留序号与扩展名；展示标题和网址都不用于推算文件名。

每个一级导读都要用相对 Markdown 链接指向每个直属子目录中的至少一篇文章。专题可以跨域引用；例如 Kubernetes 入口连接网络和存储两份导读，不再维护第二份网络目录。故障现象和命令入口归 `learning/`，GPU 时间线、Kernel 性能与拓扑实验归 `gpu/performance/`，通用性能方法与服务容量归 `sre/performance/`。

新建目录时填写中文 label 和同级唯一的 position，保持最多四级。导航同步会保留指定入口，对未设置入口的分类优先选用 00 导读，其次选唯一正文；有子分类或至少六篇正文时生成索引。已有单篇入口扩展为多篇时请重新选择入口。

旧文章地址见 `contributing/migrations/legacy-doc-routes.json`（旧目录 → 新目录 → 不含排序前缀的文章 ID 末段）。再次迁移时将旧地址直接指向最新目录，并保留上一次公开地址。构建后生成跳转页，站内链接仍应直接更新到真实文件。

改目录时同时改相对链接、分类入口、示例路径、验证脚本和硬编码 URL。格式和链接检查通过之后，执行生产构建以及 `npm run check:site`，逐层比较生成侧边栏与实际文件夹。不要只检查首页能打开就认定迁移完成。
