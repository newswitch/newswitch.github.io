---
title: "AWS EC2 启动、EBS、快照与恢复"
sidebar_label: "01. AWS EC2 启动、EBS、快照与恢复"
sidebar_position: 1
description: "从实例 API 到 cloud-init、卷挂载和应用就绪，解释 EBS、实例存储、快照一致性与恢复验证。"
tags: [AWS, 公有云, 平台工程]
---

# AWS EC2 启动、EBS、快照与恢复

## 1. 实例状态不是业务状态

创建 EC2 时选定 AMI、实例类型、AZ/Subnet、网络接口、IAM Instance Profile 和存储映射。平台置为 running 后，操作系统可能还在初始化，cloud-init 可能失败，服务也可能未监听。

只读查询形态：

```bash
aws ec2 describe-instances --region ap-southeast-1 --profile learning-readonly --filters Name=tag:Environment,Values=learning --query 'Reservations[].Instances[].{Id:InstanceId,State:State.Name,AZ:Placement.AvailabilityZone,IP:PrivateIpAddress}' --output json
```

查询表达式只投影返回字段，不增加权限。列表存在最终一致性和分页等接口行为，不能从一次空返回推断实例已删除。[DescribeInstances](https://docs.aws.amazon.com/cli/latest/reference/ec2/describe-instances.html)。

## 2. 持久化分清两种设备

EBS 是独立块存储卷；Instance Store 是与实例宿主相关的临时存储，生命周期不同。Stop、Terminate 和宿主故障对它们的影响不能混为一谈。EBS 卷是否随实例终止而删除，还受 DeleteOnTermination 等设置影响。

系统内看到 NVMe 设备名时，应通过稳定卷标识、文件系统 UUID 和实际映射确认，而不是依赖设备枚举顺序。[EBS](https://docs.aws.amazon.com/ebs/latest/userguide/what-is-ebs.html)、[实例存储](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/InstanceStorage.html)。

## 3. 从卷挂载到应用

扩容卷只改变块设备能力，不自动完成分区、文件系统或数据库容量管理。挂载已有卷前先识别内容，不能照“新盘部署步骤”直接格式化。多主机并发挂载也要由受支持的共享访问和文件系统语义保障。

故障定位沿：云卷状态 → 实际设备 → 分区/文件系统 → 挂载点/权限 → 应用目录。API 显示 attached 不代表文件系统已挂载。

## 4. 快照恢复

EBS 快照保存块存储恢复材料；应用一致性需要协调文件系统和数据库写入。多卷应用还需关注共同时间点。步骤为：确定恢复点、创建隔离新卷/实例、确认 AZ 与密钥权限、挂载且避免修改原卷、执行应用恢复、校验数据和性能。

恢复后的新卷可能涉及数据初始化和访问性能变化，必须按目标卷类型与官方机制核对，不以首次挂载成功代替完整恢复验证。[EBS 快照](https://docs.aws.amazon.com/ebs/latest/userguide/ebs-snapshots.html)。

## 5. 容量与故障域

容量包括卷大小、IOPS、吞吐、实例 EBS 带宽及每卷/实例限制。数据库慢可能卡在实例带宽而非卷配置，临时增加卷 IOPS 不一定有效。跨 AZ 恢复还涉及网络、DNS、身份和应用依赖，不是只复制一份磁盘。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：实例 running，但 SSH 与应用都失败，是 AWS 状态错了吗？**

答：不必然，可能是路由/安全规则、系统启动、密钥、服务或资源问题，应分层检查状态和控制台/系统日志。

**问：扩容 EBS 后 df 不变，为什么？**

答：云卷、分区和文件系统是不同层；需识别当前布局并按文件系统支持步骤扩展，不可再次格式化已有数据卷。
