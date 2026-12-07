# Z Engine 3.1 安全边界

## 信任与数据流

Electron 主进程持有模型和 GitHub 凭据。渲染进程启用 context isolation 和 sandbox，IPC 检查发送者来自应用主窗口并对入参做严格校验。模型、扩展代码和工具响应都属于不可信输入。工作区路径由当前会话决定，扩展消息无法重新指定项目。

扩展包安装时只复制实际执行的入口和清单。SHA-256 把两份输入与用户确认绑定。更新后旧工具授权与旧版本绑定，已注册的版本变化会中止进行中的调用。

## 扩展宿主（Linux & macOS 已实机验证）

- **Linux**：每次扩展调用在私有 Bubblewrap 进程中执行，使用独立用户、PID 和网络命名空间，结合 seccomp 与 rlimit 限制新进程、地址空间、CPU 和文件描述符。
- **macOS**：校验 `/usr/bin/sandbox-exec` 系统属主（`uid === 0` 且无组/其他写权限），应用最小 Seatbelt 策略（`(deny default)`、`(deny process-fork)`、`(deny network*)`、仅允许 `/dev/null` 写与最小运行时只读路径），叠加 `ulimit -t 5 -f 0 -n 96` 与 Node `--permission --max-old-space-size=64`。启动自检实测验证环境变量净化、工作区外文件读/写拒绝、子进程创建拒绝与回环网络拒绝。
- **跨平台工作区 RPC**：JSON RPC 使用一次性调用标识和私有管道，校验方法、字段、大小与并发。Linux 复核 `/proc/self/fd`，macOS/Windows 复核 `fstatSync(fd)` 与 `stat(realpath)` 的 `(dev, ino)` 一致性以防止 TOCTOU 路径替换。
- **Windows 扩展**：当前保持 fail-closed 阻断。

## Windows 原生命令沙箱（x64 & ARM64 已实机验证）

`native/windows-sandbox/launcher.cpp` 基于 [AppContainer](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-isolation) 与 [Job Object](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects) 实现生产隔离：

- 每次执行创建零能力（`CapabilityCount = 0`）临时 AppContainer 配置文件（无出网、无用户主目录访问权限），退出后自动撤销 ACL 并删除配置。
- 仅向 `scratch`、`cwd` 与显式 `--read` 路径授予最小 ACL；通过 `PROC_THREAD_ATTRIBUTE_HANDLE_LIST` 仅继承 stdio 句柄；构造最小隔离环境变量块。
- 绑定 Job Object（`KILL_ON_JOB_CLOSE | ACTIVE_PROCESS | PROCESS_MEMORY | PROCESS_TIME`）并在退出前终止整棵子进程树。
- `process-sandbox.ts` 仅从固定安装/资源路径发现 `zxa-win-sandbox.exe`（绝不信任环境变量），校验 `zxa-win-sandbox.sha256` 摘要并执行 `--probe` 自检，任一失败即 fail-closed 阻断。

## 日志脱敏与权限引擎

- `CommandLogs` 采用 256 字符滑动重叠窗口 `Transform` 流，确保跨分块边界的 API 密钥、PAT、PEM 私钥与 Bearer Token 在落盘前被脱敏。
- `PermissionEngine` 统一裁决文件、命令、网络、MCP、插件与子智能体委托权限，强制委托上限不可提权并支持持久化授权撤销与审计。

## 剩余外部阻塞项

- Apple Developer ID / 公证、Windows Authenticode 与生产 Ed25519 更新签名信任根的正式凭据部署与验证。
