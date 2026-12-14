---
title: "单机部署、查询、MetricsQL 与 Grafana"
sidebar_label: "03. 单机部署、查询、MetricsQL 与 Grafana"
sidebar_position: 3
description: "使用固定社区正式版配置 VictoriaMetrics 与 vmagent，验证抓取和查询，理解 Grafana 地址、MetricsQL 与升级变化。"
tags: [VictoriaMetrics, MetricsQL, Grafana, Docker]
---

# 单机部署、查询、MetricsQL 与 Grafana

先用单机验证“抓取成功、写入成功、查询成功”三件事，再引入集群和高可用。本文使用 Community v1.158.0，示例没有认证和 TLS，只允许隔离学习。

## 1. Compose 与持久目录

完整示例位于 `examples/observability/victoriametrics-lab/`，其中的抓取配置见前一篇。

```yaml
services:
  victoriametrics:
    image: victoriametrics/victoria-metrics:v1.158.0
    command:
      - -storageDataPath=/storage
      - -retentionPeriod=7d
    ports:
      - "127.0.0.1:8428:8428"
    volumes:
      - vm-data:/storage
  vmagent:
    image: victoriametrics/vmagent:v1.158.0
    command:
      - -promscrape.config=/etc/vmagent/prometheus.yml
      - -remoteWrite.url=http://victoriametrics:8428/api/v1/write
      - -remoteWrite.tmpDataPath=/vmagent-queue
      - -remoteWrite.maxDiskUsagePerURL=1GB
    volumes:
      - ./prometheus.yml:/etc/vmagent/prometheus.yml:ro
      - vmagent-queue:/vmagent-queue
    depends_on:
      - victoriametrics
volumes:
  vm-data:
  vmagent-queue:
```

`vm-data` 保存时序数据，`vmagent-queue` 保存待发送数据；它们不是互相的备份。保留 7 天是教学选择，不能根据它假定物理磁盘占用严格等于 7 天样本大小。[单机部署](https://docs.victoriametrics.com/victoriametrics/single-server-victoriametrics/)

## 2. 启动和逐层验证

在示例目录检查配置后启动，等待至少几个抓取周期：

```bash
docker compose config
docker compose up -d
docker compose logs vmagent
curl --fail --silent --show-error http://127.0.0.1:8428/health
curl --fail --silent --show-error --get \
  --data-urlencode 'query=up{job="victoriametrics"}' \
  http://127.0.0.1:8428/api/v1/query
```

健康接口成功不代表样本已到达。查询的期望是 `status` 为 `success`，`result` 中目标标签正确，最近样本值为 `1`；时间戳取决于实际运行，不应把示例时间戳当成固定答案。空数组是查询成功但无匹配数据，与 HTTP 错误不同。

若 `up=0`，说明抓取器已尝试抓取但失败；若完全没有目标，先查发现、配置、写入路径与标签。不要一看到空曲线就先增大内存。

## 3. Grafana 的地址由谁访问

Grafana 的数据源请求通常由 Grafana 服务端发出。Grafana 装在宿主机时可使用 `http://127.0.0.1:8428`；同 Compose 网络中的 Grafana 应使用 `http://victoriametrics:8428`。Grafana 容器中的 `127.0.0.1` 不是数据库容器。

可先使用 Prometheus 类型数据源，填写单机根地址，查询 `up`。连接集群时改成对应租户的查询前缀，例如 `http://vmselect:8481/select/0/prometheus`，让数据源按协议追加 API 路径，而不是把写入地址填进去。

导入 Dashboard 后要检查数据源 UID、Label、单位、抓取间隔和聚合语义。面板显示绿色不证明业务 SLO 满足。

## 4. MetricsQL 与 PromQL 的关系

VictoriaMetrics 查询使用 MetricsQL，兼容大量 PromQL 表达式并增加功能，但某些 Rollup、缺失值和计算细节不同。不能因为 API 路径兼容，就假定每个表达式在两个后端输出完全相同。[MetricsQL](https://docs.victoriametrics.com/victoriametrics/metricsql/)

```promql
sum by (job) (up)
```

这个查询求每个 Job 中当前值的和；当目标值都是 0/1 时，可用于观察当前成功目标数。它不是 Job 的请求量，也不代表历史期间从未中断。

迁移告警时，选固定数据与固定窗口，对比 Counter 重置、稀疏数据、缺失样本、长窗口和边界时间；关键规则显式写时间范围，避免依赖自动推断。记录规则和 Dashboard 应一起回归，而不是只看一张曲线相似。

## 5. v1.158.0 的重要升级边界

新版本将快照创建、删除时序等改变状态的 HTTP 接口限制为 POST，不能继续复制旧的 GET 管理脚本。索引写入方式也有重要变化：`-disablePerDayIndex` 应在同一部署生命周期保持稳定，降级可能无法检索新写入数据；从早于 v1.133.0 的版本升级应按发布说明先经过 v1.148.0。[正式升级说明](https://docs.victoriametrics.com/victoriametrics/changelog/#v11580)

这意味着“正式版”也不等于“可以直接覆盖生产”。先保存备份和版本证据，再做历史查询、写入和恢复验证，尤其不能用回滚镜像代替格式兼容分析。

## 6. 理解检查与答案

**问题：查询 HTTP 200，但 `result=[]`，代表什么？**

答案：接口成功处理查询但没有匹配结果，需核对时间、标签、租户、采集和写入。它与服务不可达或表达式错误不同。

**问题：为什么 Grafana 在容器里填 localhost 会失败？**

答案：地址由 Grafana 进程解释，localhost 指向它所在容器；应使用可达的服务地址和正确查询前缀。

**问题：Community 最新版与 Enterprise LTS 版可以当成同一镜像标签吗？**

答案：不能。发行线、镜像和许可不同，应明确使用哪条正式分支，并根据对应更新说明验证。
