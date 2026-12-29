---
title: "Go 日志、指标、测试、Race 与 Fuzz"
sidebar_label: "09. 日志、指标、测试、Race 与 Fuzz"
sidebar_position: 9
description: "建立结构化观测，使用表驱动测试、Fake、Race Detector、Fuzz 和故障注入验证自动化服务。"
tags: [Go, Testing, Race, Fuzz, Observability]
---

# Go 日志、指标、测试、Race 与 Fuzz

## 1. 可观测字段

日志统一 `run_id/task_id/operation/target/result/error_type/duration`。指标使用低基数标签，目标级详情进入日志或证据。Trace 关联 API、队列、Worker 和下游请求。

标准 `log/slog` 或组织日志库由入口统一配置；库不擅自改变全局 Handler。

## 2. 表驱动测试

下面是片段，假设本包的 `classify` 契约约定领域码 1 返回 `ok`、10 返回 `failed`；它不是 HTTP 状态码转换器。

```go
func TestClassify(t *testing.T) {
	cases := []struct {
		name string
		in   int
		want string
	}{{"ok", 1, "ok"}, {"failed", 10, "failed"}}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := classify(tc.in); got != tc.want { t.Fatalf("got %q", got) }
		})
	}
}
```

## 3. Fake 和接口

应用服务使用小接口，测试提供线程安全 Fake。不要为验证内部调用顺序制造巨型 Mock；优先断言最终状态和可观察副作用。

## 4. Race

```bash
go test -race ./...
```

在有代表性的并发路径、取消和错误条件运行。Race 会增加资源开销，CI 需设置合理超时。

## 5. Fuzz

下面假设项目已提供 `ParseTask`；这里只展示 Fuzz 入口，不是独立可编译文件。

```go
func FuzzParseTask(f *testing.F) {
	f.Add([]byte(`{"id":"x"}`))
	f.Fuzz(func(t *testing.T, data []byte) {
		_, _ = ParseTask(data)
	})
}
```

建立不变量：不 Panic、不无限分配、不路径逃逸、成功结果满足 Schema。保存发现的 Corpus 并纳入回归。

## 6. 并发测试

使用 Context Deadline 防止测试永久挂起，检查所有 Goroutine 收敛、队列上限、取消停止新任务和部分失败结果完整。

## 7. 故障注入

覆盖 429、连接重置、租约过期、Worker 丢失、磁盘满、信号和回滚失败。Unknown 状态不能被测试期望误写成 Failed。

## 8. 三类测试发现的是不同缺陷

表驱动测试回答“给定输入是否符合已知契约”；Race 检查运行过的并发路径是否存在未同步的冲突访问；Fuzz 扩大输入探索范围。Race 通过不证明业务状态机正确，Fuzz 不 Panic 也不证明解析结果有效。[Race 的检测范围](https://go.dev/doc/articles/race_detector)

以上 `FuzzParseTask` 只捕捉未处理的 Panic。若解析成功还必须满足“ID 非空、目标在允许范围”，就应在成功分支断言这些不变量；若解析失败，则断言没有产生外部写入。不能把忽略返回值的入口当作完整语义测试。

例如针对“写目标成功但 ACK 丢失”，测试应断言：第一次返回 Unknown → 恢复流程用同一操作键查询 → 最终只有一个业务副作用。只断言“重试后没有 error”，会放过重复执行。

以下为成功与失败输出的格式示意，不是本次执行结果：

```text
ok      example.com/ops/tasks    0.024s
--- FAIL: TestRecoverUnknown (0.00s)
    recovery_test.go:42: want 1 side effect, got 2
```

第一行只说明该次运行的测试通过；第二段证明测试捕捉到了重复副作用。日志中的 `task_id` 可以高基数，指标标签应使用有限的 `operation/result/error_type`，通过 Trace/日志下钻具体任务，避免每个任务制造一条新时序。

## 9. 理解检查与答案

**问题：`go test -race` 通过，就能证明没有重复发布吗？**

答案：不能。重复发布可能完全没有数据竞争；要以操作键、副作用次数、重启和 ACK 丢失场景验证业务幂等。

**问题：Fuzz 只忽略解析错误，有什么不足？**

答案：能发现部分崩溃，但没有检验成功结果的 Schema、资源上限和副作用不变量，必须补相应断言。
