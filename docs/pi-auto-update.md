# Pi agent 自动更新

## 范围

此功能只更新 Pi Workbench 自己下载的备用 agent，不是 Workbench 安装器的自更新。

显式路径、`PI_EXECUTABLE`、`~/.pi/agent/bin/pi-launcher.js`、PATH 和 npm 全局安装保持原有优先级，不被工作台下载的副本覆盖。使用内置 Pi 或首次发现工作台副本时，才允许自动安装。

## 更新流程

1. 启动后检查 `last-check.json`；距上次检查不足 24 小时则跳过。
2. 从 npm registry 读取 `@earendil-works/pi-coding-agent` 的 `latest` 发布元数据。
3. 下载受大小限制的 tarball，并验证 registry 提供的 SHA-512 integrity。
4. 只解包运行所需的自包含 bundle、入口和 `package.json`，拒绝父目录与绝对路径。
5. 验证包名和版本，运行 `node dist/bundle/cli.js --version`。
6. 将验证通过的目录切换为 `current`；先前的 `current` 保留为 `previous`。失败不会删除可运行的 `current`。

npm 包未携带 LICENSE 时，从对应的 `v<version>` Git 标签取得 MIT 许可证。最终目录是：

```text
%LOCALAPPDATA%\pi-workbench\pi\
  current\package.json
  current\dist\bundle\cli.js
  current\dist\cli.js
  current\dist\rpc-entry.js
  current\LICENSE
  previous\...
  last-check.json
```

设置页可以停用后台更新或立即检查。现有会话继续使用它启动时的进程；新开的会话使用最新 `current`。如果磁盘、网络、证书或运行时校验失败，内置副本仍是最后的回退。

## 验证

```powershell
cargo test -p pi-workbench pi_updates --lib
cargo test -p pi-workbench real_npm_release_is_verified_before_activation -- --ignored --nocapture
```

真实测试只写入临时目录，不改动用户的 `~/.pi`、PATH 安装或 Workbench 托管目录。
