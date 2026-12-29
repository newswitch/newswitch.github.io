# 运维平台局部契约示例

对应 `docs/automation/platform/operations-platform/06-Go接口持久化恢复与契约验证.md`。

`contract.go` 给出教学端口和纯输入检查，`contract_test.go` 包含九个子用例。只依赖 Go 标准库；按文件运行，不需要为博客建立 Go module：

```bash
go test ./examples/automation/operations-platform-contracts/contract.go \
  ./examples/automation/operations-platform-contracts/contract_test.go
```

不会连接网络、数据库、CMDB 或执行器；会使用本地 Go 编译缓存。示例不实现认证、资源级 Fencing、持久化租约和远端操作，只验证输入中的授权布尔值、尝试字段、租约期限和 UID 等值条件。不得把九个用例通过称为平台安全或恢复验收。
