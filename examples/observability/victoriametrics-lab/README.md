# VictoriaMetrics 隔离学习配置

对应 `docs/sre/observability/victoriametrics/`，社区正式版 v1.158.0。只有数据库和采集器，没有完整 Grafana、规则引擎、通知或认证体系。

```bash
docker compose config
docker compose up -d
docker compose logs vmagent
curl --fail --silent --show-error --get --data-urlencode 'query=up' http://127.0.0.1:8428/api/v1/query
```

等待几个 15 秒抓取周期，期望看到两个 Job 的 `up=1`，实际时间戳由本机运行产生。健康接口成功只证明接口健康，不证明数据完整。数据库端口只绑定环回，vmagent 不发布端口；不要直接改成公网暴露。

`vm-data` 保存历史，`vmagent-queue` 保存待发送样本，都保留在 Compose 命名卷中，但不是独立备份。学习结束执行 `docker compose down` 关闭本项目容器，默认不删除命名卷。需要清理卷时先核对实际卷名和数据用途，不要使用批量清理命令。

示例的 1 GB 队列上限不是通用容量建议。队列达到上限会丢弃旧积压，必须根据实测流量预算。静态检查不会拉镜像、启动 Docker、执行查询或验证吞吐、去重、HA 和恢复。
