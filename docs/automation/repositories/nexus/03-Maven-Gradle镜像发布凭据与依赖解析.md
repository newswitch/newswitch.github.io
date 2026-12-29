---
title: "Maven、Gradle 镜像、发布凭据与依赖解析"
sidebar_label: "03. Maven、Gradle 镜像、发布凭据与依赖解析"
sidebar_position: 3
description: "解释 Maven 坐标与路径、Mirror 和 Server ID、Release/Snapshot 发布、Gradle 仓库、负缓存和可复现构建。"
tags: [Nexus, Maven, Gradle, CI, 依赖]
---

# Maven、Gradle 镜像、发布凭据与依赖解析

下载依赖和发布制品是两条路径。读取通常走 Group，发布应明确进入 Release 或 Snapshot Hosted；凭据通过配置 ID 匹配，不是看到相同域名就自动共享。

## 1. 坐标怎样映射为仓库路径

`com.example:order-client:1.2.3` 的主 JAR 典型路径为：

```text
com/example/order-client/1.2.3/order-client-1.2.3.jar
```

同一版本还可能有 POM、Sources JAR、签名和校验和。缺主 JAR、缺 POM、Classifier 错误和元数据缺失会造成不同失败，不能只看仓库浏览里有一个同名文件。

Snapshot 还包含时间戳和元数据规则；Release 则应尽量不可重部署。所谓“下载到错误版本”，可能来自父 POM、依赖管理、版本范围、本地缓存或坐标冲突，不一定是 Nexus 随机选包。[Maven 格式](https://help.sonatype.com/en/maven-repositories.html)

## 2. 读取 Mirror 与 Server ID

下面是 `settings.xml` 的核心结构，完整文件见 `examples/automation/nexus/maven-settings.xml`：

```xml
<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0">
  <mirrors>
    <mirror>
      <id>company-read</id>
      <mirrorOf>*</mirrorOf>
      <url>https://repo.example.com/repository/maven-public/</url>
    </mirror>
  </mirrors>
  <servers>
    <server>
      <id>company-read</id>
      <username>${env.NEXUS_READ_USER}</username>
      <password>${env.NEXUS_READ_PASSWORD}</password>
    </server>
  </servers>
</settings>
```

Mirror 替换解析入口；`server.id` 与被访问的仓库/Mirror ID 匹配以提供凭据。Mirror 不创建 Nexus 仓库，也不自动打开所有远端版本策略。`mirrorOf=*` 会影响包括插件在内的仓库解析，Group 必须覆盖所需源和策略。

环境变量只是凭据注入手段，不自动等于安全存储；CI 应使用受保护 Secret，并避免调试输出、进程环境和归档泄露。不要把实际密码写到 POM 或公开仓库。

## 3. 发布目标独立配置

项目 POM 的发布段可配置为：

```xml
<distributionManagement>
  <repository>
    <id>company-releases</id>
    <url>https://repo.example.com/repository/maven-releases/</url>
  </repository>
  <snapshotRepository>
    <id>company-snapshots</id>
    <url>https://repo.example.com/repository/maven-snapshots/</url>
  </snapshotRepository>
</distributionManagement>
```

发布使用的 settings 还需提供匹配这两个 ID 的 Server 凭据，权限只开放相应 Hosted 的必要动作。前面的只读示例刻意不包含发布密码，不能指望它执行 `mvn deploy` 成功。

Snapshot 与 Release 的仓库版本策略应匹配制品版本。`mvn install` 主要写本地仓库，`mvn deploy` 会发布到远端；不要为了验证读取配置误执行发布命令。

## 4. Gradle 的对应概念

Gradle 的依赖仓库、插件解析仓库和发布仓库也是不同配置域。只在 `repositories` 中添加 Nexus，不保证 `pluginManagement` 或 `publishing.repositories` 自动改用它。

固定 Toolchain、插件和依赖版本，按需要使用依赖锁与校验；仓库读取与发布分别注入最小权限身份。具体项目配置见 [Gradle 与可复现构建](../../../development/java/05-build-testing/06-Gradle-Toolchain与可复现构建.md)，不要用 Maven settings 的语法直接配置 Gradle。

## 5. 失败按层判断

401 先查凭据是否传入及 Server ID，403 查权限和路径，404 查坐标、策略、Group 成员、负缓存和上游；TLS 错误查客户端信任链，而不是关闭证书验证。Maven 本地失败缓存与 Nexus 缓存要分别处理。

`-U` 可以改变部分更新检查行为，但不是清空所有缓存，也不能修复不存在的版本。解析成功后还要核对来源、完整坐标和校验和，不要用“能编译”代替来源验证。

## 6. 理解检查与答案

**问题：为什么同样的用户名密码，Mirror 请求仍 401？**

答案：可能 Server ID 与实际 Mirror ID 不匹配，或者 CI 没有注入变量。凭据不是按域名自动匹配，先查看生效配置且避免输出密码。

**问题：mvn install 成功，是否说明 Nexus 发布正常？**

答案：不能，它主要写客户端本地仓库。远端发布还依赖 distributionManagement、对应身份、版本策略和写权限。

**问题：给读取 Group 开放了权限，是否应顺便给所有 CI 管理员权限？**

答案：不应。读取、发布、删除和管理是不同职责，发布身份应限定目标 Hosted 与必要动作。
