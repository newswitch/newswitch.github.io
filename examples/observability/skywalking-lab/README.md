# SkyWalking 隔离学习配置

对应 `docs/sre/observability/skywalking/03-部署端口存储版本与安全配置.md`。

使用 OAP 11.1.0、Horizon UI 1.1.0，H2 临时存储，仅绑定宿主机环回。没有完整生产认证、TLS、持久历史数据或备份保证。先检查可用内存与端口，不要在生产机器直接运行。

启动前先为自己的密码生成 Argon2id 哈希，设到 `HORIZON_ADMIN_HASH`；不要使用示例固定密码。官方工具在独立 Horizon 源码目录运行 `pnpm --filter bff cli:hash`，不是在本博客目录运行；输入可能回显，只在私密终端使用，也可用兼容 Argon2id 工具。不要把明文密码放进命令历史。配置用户名为 `learner`、角色为 admin，仅适用于本机学习。

Horizon 没有默认 admin/admin。Compose 对缺失哈希会报错，`docker compose config` 展开后含哈希，不要公开配置输出。Horizon 再用该环境变量展开自己的挂载 YAML，这与 Compose 的配置展开是两个阶段。

```bash
docker compose config
docker compose up -d
docker compose logs oap
```

`depends_on` 不等于就绪探针。OAP 完成初始化后，宿主机应用上报 `127.0.0.1:11800`，浏览器访问 `http://127.0.0.1:8081`。同网络容器应使用 `oap:11800`。查询 12800 与管理 17128 分开，后者不发布到宿主机。TraceQL 连接、AI 和 MCP 关闭；没有配置对应 TraceQL 服务时不测试 OTLP/TraceQL 查询。完整 Agent 需独立按正式包安装，示例不附带业务应用。

`session.cookieSecure=false` 仅为本机 HTTP 学习，生产 HTTPS 应设为 true。Horizon 会话有单进程边界，不把本示例扩副本当成已完成 HA。

验证顺序：初始化日志、Agent 日志、一条已知请求的 Trace、服务指标、UI 查询。学习结束执行 `docker compose down` 关闭本项目容器；不要加卷删除选项或操作其他项目。

仓库离线检查只解析配置、编译文章，不拉取镜像或启动 Compose，不能替代目标环境验收。
