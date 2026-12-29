# Nexus 3.99.2 隔离学习样例

对应 `docs/automation/repositories/nexus/`，不在网站构建时启动。官方镜像包含当前 Java 运行时；主机要先满足所用架构和系统要求。

## Compose

`compose.yaml` 只绑定环回 8081，使用持久命名卷和 H2 单实例，示例为堆 2 GiB、Direct Memory 上限 2 GiB、容器预算 8 GiB。它不是通用生产规格，也不应在资源不足的工作电脑启动。没有生产 TLS、HA、完整权限、Registry 路由和备份。

```bash
docker compose config
docker compose up -d
docker compose logs nexus
curl --fail --silent --show-error http://127.0.0.1:8081/service/rest/v1/status
```

等初始化完成，在私密终端读取数据卷内 `admin.password`，首次登录更换密码，不把实际内容贴进文章。按当前 Community 要求完成 Onboarding，关闭不需要的匿名访问；额度、遥测和许可必须在实际环境确认。学习结束 `docker compose down` 关闭本项目容器，默认保留命名卷，不批量清理卷。

## Maven 配置

`maven-settings.xml` 只有读取 Mirror 和环境变量占位符，不含发布身份。域名为示意地址，需要管理员先创建对应 Nexus 仓库。不要把真实凭据提交 Git，不要公开打印展开后的有效配置。网站检查只验证 XML 结构和 ID，不执行 Maven、Gradle、npm、pip、Docker 或远端请求。

## 恢复清单

`recovery-manifest.example.json` 是合成记录，`restore_verified=false`，既不是数据库/Blob 备份，也不是产品原生导出格式。同一备份集 ID 只帮助检查登记错误，不能证明实际时间点一致。真实恢复需要受控停服务或经验证的一致性方案、独立目标及下载 Hash 验证。
