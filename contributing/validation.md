# 验证与发布

## 日常检查

```bash
npm ci
npm run check
npm run build
npm run check:site
```

`npm run check` 包含统一格式、相对 Markdown 文章链接、目录与分类入口检查，以及维护脚本语法检查。`npm run check:site` 必须在本次成功构建后运行：逐层核对网站侧边栏与物理文件夹，验证正文覆盖、生成页面和本地搜索索引。

网站目录检查会按本地文件夹比对分类、各篇文章及其数字顺序。分类入口不抵扣文件数；构建后的文章页尾必须提供真实的仓库相对路径。

检查不会替代事实核验：外部 URL、段落锚点、硬件规格、集群行为和示例输出仍需按修改范围专项验证。`validate:docs` 不是全网链接探测器。

维护 [Kubernetes、ACK 与 Agones 长期核对表](./audits/kubernetes-ack/README.md)时，另执行 `node scripts/checks/verify-kubernetes-ack-map.mjs` 检查稳定编号、官方来源域、站内文章路径和[三站目录清单](./audits/kubernetes-ack/scope.md)中的对应关系。新增或变更技术主题时，同步更新验收问题和待深化项。

格式修改使用 `npm run format:docs`；调整一级导航后使用 `npm run sync:navigation`。先查看差异，不在发布任务中自动修写源码。

## 本地构建资源

全站文章较多，Windows 本机可限制构建并发：

```powershell
$env:DOCUSAURUS_SSR_CONCURRENCY='2'
$env:DOCUSAURUS_SSG_WORKER_THREAD_COUNT='2'
$env:NODE_OPTIONS='--max-old-space-size=6144'
npm run build
```

这些是当前终端的构建参数，不是网站运行依赖。不要因单次构建缓慢批量结束用户进程；只关闭本次验证创建的服务器、浏览器和子进程。

## 脚本范围

| 目录 | 用途 | 注意 |
|---|---|---|
| `scripts/checks/` | 格式、链接、专题、示例与浏览器验证 | 阅读脚本参数，区分静态检查与实际运行 |
| `scripts/generators/` | 导航元数据、机制图生成 | 生成后检查 Git 差异；机制图需要视觉复核 |
| `scripts/migrations/` | 历史一次性结构迁移 | 不加入 CI，不在当前目录直接重跑 |

文章与 Java 示例的一致性可以不启动 JVM、不下载依赖：

```bash
node scripts/checks/verify-java-examples.mjs --check-sources
node scripts/checks/verify-java-standard-library.mjs --check-sources
node scripts/checks/verify-java-concurrency.mjs --check-sources
node scripts/checks/verify-java-builds.mjs --check-sources
node scripts/checks/verify-java-runtime.mjs --check-sources
```

这些检查只证明文中的源码与仓库一致。实际编译、测试和性能验证要使用脚本要求的 JDK/Maven/Gradle 版本；不能把源码检查写成已完成集成验收。

其他专题可按修改范围运行，例如：

`node scripts/checks/verify-tidb-nexus-articles.mjs` 检查 TiDB 与 Nexus 17 页 MDX、45 个明确答案、4 张图的代码块、基本拓扑与 Compose、3 份 XML 文档、SQL 正文一致性和容量算术；运行 15 项 Node 标准库有限教学测试。XML 解析使用 Python 3.11+，可加 `--python /path/to/python`。MVCC 只选合成已提交版本，PITR 只核对合成区间，Maven 只生成 Release 路径，恢复记录只做元信息检查。不执行 SQL、TiUP、Docker、Maven 或外部请求，不认证产品 Schema、真实事务、备份恢复、迁移、性能和图表视觉效果。

成功构建后可加 `--built`，核对 TiDB 两处最新内容确实进入生成 HTML，防止只编译源码而漏掉旧页面。若本地持久构建缓存疑似陈旧，可仅在当前构建进程设置 `DOCUSAURUS_NO_PERSISTENT_CACHE=1` 后重新构建；不需要删除文章或更改站点配置。此项仍不是浏览器视觉验收。

`node scripts/checks/verify-observability-products-articles.mjs` 检查 SkyWalking、VictoriaMetrics 与告警通知 16 页 MDX、39 个明确答案、3 张图的代码块、YAML/JSON、Compose 与正文一致性、正式版本标签、环回绑定、Horizon 查询/管理/登录配置和容量算术。使用 Python 3.11+ 运行 13 项标准库离线契约测试，并用 Node crypto 独立核对合成钉钉签名；可用 `--python /path/to/python` 指定解释器。不拉取或运行镜像，不加载 Agent，不发送真实通知，不验证产品 Schema、TLS、HA、备份恢复、性能或图表视觉效果。

`node scripts/checks/verify-alibaba-cloud-articles.mjs` 检查公有云/阿里云 17 页 MDX、45 个明确答案、3 张图的代码块、2 份 JSON 和配套有限权限策略/合成算例；核对连接预算、IP 预算、分片倾斜、版本容量与成本算术。不验证图表视觉效果，不调用云 API、不读取凭据、不创建付费资源，也不模拟完整 RAM 求值或替代真实网络、数据库、故障切换和恢复验收。

`node scripts/checks/verify-vector-falco-autoscaling-gitlab-chaos.mjs` 编译本组 18 页 MDX，解析 YAML/JSON、核对 Vector 配套配置与规则测试结构、VPA 只读推荐模式、Chaos Mesh 限定目标和容量算例。它不运行 Vector/VRL 或 Falco 引擎、不安装 GitLab、不访问 Kubernetes，也不实施故障注入；静态检查不能替代目标正式版本的集成验证。

可选 `--browser /path/to/chromium --node-modules /path/to/node_modules --screenshot /path/to/output.png` 使用 Playwright 在仅绑定环回地址的临时服务中渲染 5 张 Mermaid 图；结束关闭自建浏览器与服务。未传浏览器参数时不报告图表已完成实际渲染。

```bash
node scripts/checks/verify-ai-server-articles.mjs
node scripts/checks/verify-ai-storage-articles.mjs
node scripts/checks/verify-accelerator-pooling-articles.mjs
node scripts/checks/verify-elasticsearch-api-articles.mjs
node scripts/checks/validate-java-component-articles.mjs
node scripts/checks/verify-durability-articles.mjs
node scripts/checks/verify-redis-ha-streams-articles.mjs
node scripts/checks/verify-redis-types-buffer-pool-articles.mjs
node scripts/checks/verify-kafka-delivery-recovery-articles.mjs
node scripts/checks/verify-nginx-apisix-request-articles.mjs
node scripts/checks/verify-milvus-vllm-deployment-articles.mjs
node scripts/checks/verify-linux-perf-routing-articles.mjs
node scripts/checks/verify-temporal-backstage-articles.mjs
node scripts/checks/verify-object-storage-foundation-articles.mjs --bash /path/to/bash
node scripts/checks/verify-object-storage-foundation-articles.mjs --series s3fs --bash /path/to/bash --python /path/to/python
node scripts/checks/verify-object-storage-foundation-articles.mjs --series completion --bash /path/to/bash --python /path/to/python
node scripts/checks/verify-object-storage-foundation-articles.mjs --series engineering --bash /path/to/bash --python /path/to/python
npm run check:datax
npm run check:integration
```

更多工具链、测试范围和限制见各 `examples/` README 与 [历史验证记录](./validation-history.md)，以当前脚本与实际结果为准。不要凭历史篇数推断当前全站统计。

`verify-durability-articles` 与 `verify-redis-ha-streams-articles` 检查指定文章的 MDX、明确解答、原有锚点和教学算例；后者逐条比对 Streams 示例的有限状态模型回复。两者不启动 Redis/MySQL，不验证真实切主、迁移、并发消费或掉电恢复，不能替代隔离环境实验。

`verify-redis-types-buffer-pool-articles` 检查 Redis 扩展类型与 MySQL Buffer Pool 两页的 MDX、21 个解答、旧章节与导航元数据；比对 19 条教学回复、索引配置 token、向量数学真值、采样/页容量与 LSN 算术。需要 Python 3，仅使用标准库做 Python 代码 AST 和 blob 长度检查，可用 `--python /path/to/python` 指定解释器；不导入 redis-py、不执行查询、不建索引，也不运行数据库。

`verify-kafka-delivery-recovery-articles` 检查 Producer、Consumer、MM2 三页的 MDX、25 个解答、旧章节/锚点和导航元数据；核对三份 properties、幂等与超时约束、5 步完成水位、4 个稀疏映射分支，以及 lag、命名和事件缺口算例。它是离线教学契约检查，不启动 Kafka/Connect、不编译 Java、不提交或重置位点、不执行跨集群灾备实验。

`verify-nginx-apisix-request-articles` 检查 Nginx HTTP Phase、APISIX Runbook 和架构篇 3 页 MDX、19 个解答、原章节主题/锚点与导航元数据；核对 6 份 JSON、YAML 与原生日志格式、有限 rewrite/auth/filter 模型、路由/版本/超时和容量算例。它不执行 `nginx -t` 或完整 APISIX Schema 校验，不启动网关、发送 curl、reload 或修改路由/etcd，不能替代隔离部署实验。

`verify-milvus-vllm-deployment-articles` 检查 Milvus 依赖与 vLLM Kubernetes 部署 2 页 MDX、20 个解答、原章节主题/锚点和导航元数据；解析 YAML/JSON，核对公开模型无必选 Secret、PVC/Service/端口引用、资源/探针、固定模型与 Helm values，以及有限 WAL/checkpoint/Aq/集合算例。它不渲染 Helm、不执行完整 Kubernetes/Chart Schema 验证、不联系 etcd/S3/集群、不加载模型或运行恢复/性能实验，不能替代指定版本的隔离部署验收。

`verify-linux-perf-routing-articles` 检查 perf 原理、路由原理及 perf 命令篇局部修订共 3 页 MDX、20 个明确解答、旧章节/锚点与导航元数据；核对计数缩放/非法时间、IPC/CPU 算术、4 条折叠栈与 6 行 Self/Children，以及 5 条规则、3 张路由表、3 份查询摘录、掩码/源地址/控制路由和有限反向验证算例。它不是 PMU、栈展开或 Linux FIB/rp_filter 的完整模拟，不执行 perf/nsenter/tcpdump/sysctl 或修改路由；不能替代目标 Linux 内核、硬件和网络环境的实测。

`verify-temporal-backstage-articles` 检查 Temporal 测试与 Backstage 插件 2 页 MDX、20 个解答、旧主题/锚点和导航元数据；核对正文与配套源码一致，解析 4 个 Python 文件和 8 个测试定义、转换 9 个 TS/TSX 模块，并执行无外部依赖的 fixture/DTO 校验与 YAML/JSON 合约检查。需要 Python 3.11+，可用 `--python /path/to/python` 指定。脚本不加载 Temporal SDK、不启动服务、不执行 Workflow/Replay、Backstage Jest、真实令牌验证或完整 TypeScript 类型检查。真实 ActivityEnvironment 测试须在独立环境按 `examples/automation/temporal-testing/README.md` 另行运行；Backstage 核心文件需先接入指定版本 workspace，不能在博客目录当独立应用运行。

`verify-object-storage-foundation-articles` 检查对象存储路线与通用原理 4 页 MDX、17 个解答、3 份 JSON、33 字节正文算例、条件写命令及只读身份策略。`--bash /path/to/bash` 只执行 `bash -n` 检查正文 Bash 块，不执行正文命令。可选 `--node-modules /path/to/node_modules --browser /path/to/chromium` 使用 Playwright 和一个仅绑定环回临时端口的服务渲染 3 张 Mermaid 图；`--screenshots /path/to/output` 保存图形检查截图，结束关闭自有浏览器与服务。不访问对象存储、不读取真实凭证、不验证实际 PUT/GET、条件冲突、TLS、IAM 或 FUSE 行为，也不替代生产构建和网站导航检查。

该脚本的 `--series s3fs` 检查 4 篇 S3FS 文章、21 个答案、3 张图、正文代码及配套 systemd/Dockerfile/Pod/启动脚本。`--python` 仅解析写入探针 AST 与 17 字节正文，不执行探针；`--check-upstream` 可只读核对 v1.97 上游手册中的参数名及构建依赖。Bash 检查不执行挂载、卸载、Docker 或 kubectl；静态配置契约不等于 `systemd-analyze verify`、镜像构建、Kubernetes Schema/准入或真实对象服务验收。

`--series completion` 检查剩余 6 篇新增与 2 篇深化的 8 页 MDX、41 个答案、6 张图，保留 rclone/MinIO 的旧章节顺序与导航字段。内存中核对 Multipart 正文、完成清单、Range 和算例；`--python` 解析代码并运行 12 个 BytesIO 替身测试，不导入 s3fs SDK，不联系对象服务。Bash 只做语法检查；可复用前述浏览器参数渲染图表。不执行示例的上传、下载、删除、挂载、云配置或真实兼容性验收。

`--series engineering` 检查 13 篇深化与 2 篇新增正文的 15 页 MDX、67 个解答、3 张图，并保留旧章节和导航字段；额外编译两篇 MinIO 路线/对象路径补答。核对 Compose 四服务八卷、独立 Operator 镜像入口、Tenant/PVC/安全上下文、systemd 挂载依赖、策略、事件结构和容量/Quorum算例。`--python` 运行 23 项标准库离线测试，不导入 Boto3：内存正文替身写入私有临时文件以验证校验与不覆盖发布，事件仅验证解码、身份与同Key序号。Bash只解析语法，图表可使用上述浏览器参数；不执行 Go/Docker 构建、systemd/Kubernetes验收、S3读写、OIDC/KMS、复制或事件队列实验，也不把静态契约称为真实部署兼容认证。

`check:datax` 需要 Python 3.10+，检查 14 页 MDX、56 个练习答案、任务 JSON/YAML、固定数据算术，并运行配置渲染与离线数据契约测试；不启动 DataX JVM、数据库、对象存储或 Kubernetes。可用 `node scripts/checks/verify-datax-articles.mjs --python /path/to/python` 指定解释器。

`check:integration` 检查 SeaTunnel、NiFi、Airbyte 三个产品共 21 页、84 个答案、6 张图及配置与示例一致性，运行 8 项 Node 标准库离线测试。`examples/data-integration/` 的 NiFi 配方不是 flow export，Airbyte State 是合成协议示例；检查不启动三个产品或外部服务，不能替代 JDBC/TLS、CDC、集群与恢复实测。

## 页面与搜索

`node scripts/checks/verify-cross-service-capacity.mjs` 检查跨服务容量8页、23个答案、1个YAML、1个JSON、正文与合成输入一致、HPA局部约束、25项算术及4页关联入口，运行31项Node标准库有限教学测试。可加 `--bash /path/to/bash` 仅做 `bash -n`，加 `--built` 核对生成正文、答案、关联入口和搜索标题。不执行观测命令，不连接集群/数据库/设备/指标，不生成流量、扩缩容、压测、故障注入或切流；流体/M/M/1/重试模型有明确假设，不认证产品Schema、真实容量、尾延迟、恢复或视觉布局。

`node scripts/checks/verify-business-sli-articles.mjs` 检查异步业务 SLI 8 页、23 个答案、1 个正文 YAML、2 个 JSON、SQL/规则正文与配套文件、3 个规则测试样本结构、12 项有限算术及 4 页关联入口，并执行 27 项 Node 标准库内存测试。可加 `--bash /path/to/bash` 仅做 `bash -n`，加 `--built` 核对生成正文、答案、关联入口和搜索标题。不运行 SQL、PromQL/promtool、真实签名/哈希、采集、支付/补偿、API、部署、恢复、故障注入或压测；YAML解析与样本算术不等于真实规则引擎或生产业务验收。

`node scripts/checks/verify-training-lifecycle-kagent.mjs` 检查训练维护与 kagent 共 12 页、24 个明确答案、9 个 YAML、1 个 JSON、5 处关联正文、资源引用/最小 RBAC 和 5 项预算算术，并运行 17 项 Node 标准库内存教学测试。可加 `--bash /path/to/bash` 仅执行 `bash -n`，加 `--built` 核对构建后的路由、答案、关联正文与新标题搜索。测试中的 `verified`/`validated` 只是合成输入，不计算真实 Checkpoint 哈希或重分片；不执行文中命令、不访问集群/模型/MCP、不认证产品 Schema、真实授权、部署、训练恢复、故障注入、性能或视觉布局。

`node scripts/checks/verify-gateway-extension-articles.mjs` 检查网关扩展新增 10 页、20 个答案、3 个 YAML、3 个 JSON、关联 6 页、局部配置约束及 10 项算例，并运行 17 项 Node 标准库内存契约测试。可加 `--bash /path/to/bash` 只做 `bash -n`，加 `--built` 检查生成答案、关联正文与新标题搜索。特别核对 Higress 全局默认关闭与 canary 匹配启用；不启动网关/Runner/Wasm，不认证产品 Schema、真实认证/TLS、流式回调、部署、回退或容量，也不发送网络请求。

`node scripts/checks/verify-cmdb-operations-platform.mjs` 检查 CMDB 与运维平台 16 页、32 个答案、JSON、教学数值、SQL 文本约束及 Go 正文/示例一致性。可加 `--bash /path/to/bash` 仅执行 `bash -n`，加 `--built` 核对成功构建后的正文与答案。Go 九个局部输入检查用例另按示例 README 运行，只依赖标准库。验证不执行 SQL、不认证数据库并发、鉴权、真实租约/Fencing、远端执行、部署、恢复或性能；不能称为生产平台验收。

`node scripts/checks/verify-alibaba-observability-security.mjs` 复用通用检查核对 SLS/ARMS/WAF/Anti-DDoS/KMS 共 21 页、57 个答案、2 个 YAML 和 6 个 JSON，并校验 ARMS Pod 模板标签、Collector 环回/TLS/秘密引用、SLS 字段样本、16 项有限算术及产品入口。可加 `--bash /path/to/bash` 仅解析正文 Bash，加 `--built` 在成功构建后核对生成正文与答案。不访问云 API、不读取凭据、不运行采集器/Agent、网络诊断、规则变更、密钥/Secret、恢复、压测或攻击流量；不认证云产品 Schema、SQL 实际执行或运行兼容。

`node scripts/checks/verify-scheduling-backup-sharding-articles.mjs` 检查定时任务/轮转、XtraBackup 与 ShardingSphere 新增 14 页的 MDX、元数据、39 个明确答案、4 个普通 YAML、2 个带类型标签的 YAML 配方和 14 项有限教学算术。可加 `--bash /path/to/bash` 仅执行 Bash `-n` 语法检查，加 `--built` 在本次成功构建后核对 14 页路由、正文与答案。它不执行文中命令、不连接数据库、不启动 cron/logrotate/PXB/Proxy、不实施恢复/迁移/压测，也不认证真实产品 Schema 或图表视觉效果。

新增模块可使用 `node scripts/checks/verify-learning-modules.mjs docs/模块路径 [docs/另一模块]`。脚本递归检查指定模块的 Front Matter、文件编号与导航、单 H1、明确问答、引用、MDX 和 YAML/JSON 代码块语法；只接收 `docs/` 内的目录，不运行文中命令。可加 `--bash /path/to/bash` 仅执行 `bash -n`，加 `--python /path/to/python` 仅用标准库解析 Python AST 和 XML；这些选项都不执行正文代码。它不验证产品配置 Schema、连接权限、部署、恢复、性能或图表视觉布局；通过该检查不能写成“实操验收通过”。

生产构建后可为同一命令加 `--built`，检查每篇所选文章的生成路由、HTML 主体与正文明确答案一致，并核对 S3 分页修订没有回到旧参数。它读取现有构建产物，不代替浏览器视觉、交互和真实产品测试；构建前运行会因缺少页面而失败。

生产构建生成中英文离线搜索索引，涵盖技术文档与博客的标题、章节和摘要，不是代码与正文的逐字全文检索，也不索引 `/lab` 等独立参考页。无须外部搜索账号，查询在浏览器本地进行；开发服务器不能代替生产索引测试。

发布前抽查桌面和手机：导航展开/折叠、分类入口、单篇直达、图片/图表、站内搜索和结果跳转。首次搜索要下载静态索引，CI 将导航检索索引限制在 32 MiB 以下。扩展内容时继续观察体积与检索响应，不直接恢复全正文索引。

## 发布

推送 `main` 后，GitHub Actions 依次安装、静态检查、构建、校验生成导航并部署 Pages。技术文章只维护 `docs/`，个人博客维护 `blog/`；通常不需要修改侧边栏或 CI。

提交前检查 `git diff --check` 和暂存差异。不要提交缓存、测试数据库、虚拟环境、`target/` 或 `build/`。推送成功不等于部署已成功，应另外查看对应提交的 Actions 状态。
