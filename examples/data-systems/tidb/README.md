# TiDB 8.5 学习样例

对应 `docs/data-systems/databases/tidb/`。基线为 Self-Managed 8.5.8 LTS，样例不会在网站构建时执行。

`topology.example.yaml` 只有基本 TiUP 拓扑字段，8 个示意主机地址需要替换成自己的隔离主机，监控共置是教学简化。没有完整主机初始化、TLS、故障域标签、资源预算或生产加固，不能直接用于生产。TiUP 的 check/deploy/start 会连接远端或修改状态，不是离线语法检查。

`learning.sql` 仅在独立学习集群使用 `learning_tidb.accounts`，初始数据余额合计 600.00，tenant 7 为 300.00。重复运行采用 INSERT IGNORE，不覆盖已有行；若学习表已被修改，不能继续把 600 当成固定实测结果。EXPLAIN 的计划取决于统计信息与数据量，不硬编码算子 ID 或承诺三行表走索引。

事务篇的 FOR UPDATE/ROLLBACK 需要先运行学习 SQL。TiFlash 篇仅适用于已部署 TiFlash 的另一环境，基础拓扑没有 TiFlash；不能因此假定 ALTER TIFLASH 成功。不要为了验证文章在当前工作电脑启动后台数据库。

配套专题脚本只编译文章、解析配置、检查 SQL 文本和运行纯内存算例；不安装 TiUP，不运行 MySQL 客户端、BR、DM、Lightning、TiCDC 或数据库，不访问备份存储。它不验证实际 SQL 语义、Raft、事务隔离、集群 Schema、备份和迁移成功。
