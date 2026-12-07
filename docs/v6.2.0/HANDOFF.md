# ZXA code v6.2.0 接手与验收说明

当前版本为 `feature/v6.2-reliability` 开发分支，应用版本 6.2.0，Z Engine 3.1，基于 v6.1.0 提交 `59daba6`。本机（macOS ARM64）与 GitHub Actions（`macos-latest`、`windows-latest` x64、`windows-11-arm` ARM64）均已完成真实运行与端到端验证。

## 已完成并实机验证的 P0 与核心项

1. **macOS P0（第三方扩展独立沙箱，已实机验证并启用）**
   - `electron/engine/safety/extension-sandbox.ts` 实现 macOS `seatbelt` 后端：校验 `/usr/bin/sandbox-exec` 系统属主（`uid === 0` 且无组/其他写权限），配置 `(deny default)`、`(deny process-fork)`、`(deny network*)`、仅允许 `/dev/null` 写与最小只读运行时路径，结合 `ulimit -t 5 -f 0 -n 96` 与 Node `--permission --max-old-space-size=64`。
   - 启动自检实测覆盖：宿主敏感环境变量隔离、工作区外文件读取拒绝（`EPERM`/`EACCES`）、文件写入拒绝、子进程创建拒绝、回环网络拒绝。
   - `electron/engine/tools/workspace.ts` 补齐跨平台 `(dev, ino)` 文件描述符复核（替代原 Linux 专属 `/proc/self/fd`），三个示例插件在 macOS 真实 Seatbelt 隔离下全部通过并验证 `AbortSignal` 取消。

2. **Windows P0（原生 AppContainer + Job Object 生产沙箱，已在 x64 与 ARM64 双架构实机验证）**
   - 新增 `native/windows-sandbox/launcher.cpp` 生产启动器：为每次执行创建零能力（`CapabilityCount = 0`）临时 AppContainer 配置文件、仅向 `scratch`/`cwd` 及显式 `--read` 路径授予最小可回收 ACL（退出前自动撤销并删除配置）、通过 `PROC_THREAD_ATTRIBUTE_HANDLE_LIST` 仅继承 stdio 句柄、构造最小隔离环境变量块，并绑定 `Job Object`（`KILL_ON_JOB_CLOSE | ACTIVE_PROCESS | PROCESS_MEMORY | PROCESS_TIME`）。
   - `electron/engine/safety/process-sandbox.ts` 仅从固定安装/资源路径发现启动器（彻底拒绝环境变量信任），校验同目录 `zxa-win-sandbox.sha256` 摘要并执行 `--probe` 自检，任一失败即 fail-closed 阻断。
   - 在 GitHub Actions `windows-latest`（x64）与 `windows-11-arm`（ARM64）双架构实机通过：`probe.cpp` 与 `launcher.cpp` `/W4` 零警告编译、授权工作区读写成功、工作区外文件读取拒绝、零能力出网连接拒绝、`sandboxDiagnostics('win32')` 返回 `windows-appcontainer`、`npm test` 全部通过。
   - `electron-builder.config.cjs` 与 `.github/workflows/release.yml` 已配置 Windows 安装包编译并打包双架构 `windows-sandbox/<arch>/zxa-win-sandbox.exe` 与 `.sha256`。

3. **安全审计与覆盖率补强**
   - `electron/engine/storage/command-logs.ts` 升级为 256 字符滑动重叠窗口 `Transform` 流，阻断跨分块边界的密钥/凭据落盘泄露，并在 `preview()` 兜底脱敏。
   - `electron/engine/tools/workspace-files.ts` 统一 POSIX 正斜杠相对路径，修复 Windows `@file` 模糊搜索匹配失败。
   - `electron/engine/tools/run_command.ts` 补齐 Windows `cmd.exe /d /q /c` 与 POSIX `/bin/sh -c` 跨平台壳选择。
   - 保留 v6.1.0 全部 UI 设计（小恐龙设置入口、三态侧栏、彩色语义行内代码、主题化 Bash/Text 代码块、流体 ThinkingSlider）。

## 核验结果

| 检查项 | 平台 / 环境 | 实测结果 |
| --- | --- | --- |
| 单元测试 `npm test` | macOS ARM64 本机 | **79 通过 / 0 失败 / 0 跳过**（2.3s） |
| 工程门禁 | macOS / Win x64 / Win ARM64 | `check:version`、`scan:secrets`（0 泄露）、`audit:dependencies`（生产依赖 0 漏洞，保留 3 条构建工具限期中危例外）、`typecheck`、`lint`、`build`、`sbom`（655 组件）全部通过 |
| Windows 原生沙箱 E2E | GitHub Actions `windows-latest` (x64) & `windows-11-arm` (ARM64) | `probe.cpp` + `launcher.cpp` 零警告编译；工作区读写通过、越界文件读取拒绝、零能力出网拒绝、`sandboxDiagnostics('win32') === 'windows-appcontainer'` 通过 |
| 桌面启动与历史实测 | macOS ARM64 本机 (`--history`) | 暖启动 `readyMs: 430ms`（冷启动 `1570ms`），设置页 `10ms`，`domInteractive: 3.8ms`；100/500/1000 条历史打开 `65 / 344 / 426 ms`，滚动帧中位数稳定 `16.7ms`（60fps），500/1000 条最大帧 `17.5 / 17.4 ms` |
| 桌面启动实测 | CI `macos-latest` / `windows-latest` (x64) / `windows-11-arm` (ARM64) | `readyMs`: macOS `1218ms`、Win x64 `1784ms`、Win ARM64 `2420ms`；设置页入口与导航全部通过 |
| 模拟 Benchmark 1.0 | macOS ARM64 & CI | 15/15 场景全部通过（3.1 模拟回归 75/75 通过；真实模型对比待授权端点与预算） |
| 核心安全模块行覆盖率 | macOS ARM64 (`--experimental-test-coverage`) | `redaction.js` **100.00%**、`permission-engine.js` **98.60%**、`prompt-guard.js` **96.97%**、`command-logs.js` **96.34%**、`extension-host.js` **92.75%**、`extensions.js` **91.48%**、`migrations.js` **73.71%**、`extension-sandbox.js` 66.67%（macOS 分支全覆盖，其余为 Linux 分支）、`process-sandbox.js` 66.53%（其余为 Win/Linux 分支） |
| 正式签名与发布 | 外部凭据阻塞 | `docs/v6.2.0/release-acceptance.json` 保持 `"ready": false`，待配置 Apple Developer ID / 公证、Windows Authenticode 与更新签名信任根后解锁正式发布 |

## 七轮独立复审记录

1. **第一轮（架构与跨平台边界）**：核查 `extension-sandbox.ts`、`process-sandbox.ts`、`workspace.ts`、`run_command.ts` 与 `workspace-files.ts`，确认无平台假设泄漏与静默降级路径。
2. **第二轮（macOS Seatbelt 沙箱攻防）**：实测验证环境变量净化、工作区外文件读/写拒绝、`process-fork` 拒绝、回环网络拒绝与 `AbortSignal` 强杀回收。
3. **第三轮（Windows AppContainer + Job Object 攻防）**：在 x64 与 ARM64 实机验证零能力令牌、最小可回收 ACL、仅 stdio 句柄继承、越界读拒绝、出网拒绝及环境变量不可覆盖可信启动器。
4. **第四轮（凭据、脱敏与权限引擎）**：验证 `PermissionEngine` 全模式/委托上限/持久化撤销，验证 `CommandLogs` 跨 256 字节分块边界的密钥脱敏，安全模块核心行覆盖率均超 91%。
5. **第五轮（桌面交互与长会话性能）**：实测 macOS ARM64 100/500/1000 条历史 60fps 滚动（中位数 16.7ms），确认 v6.1.0 小恐龙、三态侧栏、彩色语义高亮、代码块主题与 ThinkingSlider 无回归。
6. **第六轮（CI/CD、打包与产物隔离）**：核查 `ci.yml`、`release.yml` 与 `electron-builder.config.cjs`，确认 Windows 安装包打包双架构原生沙箱启动器与哈希清单，确认公开仓库 `ZXA-code-release` 不含源码。
7. **第七轮（发布门禁与诚实交付）**：核对外部生产签名凭据（Developer ID、公证、Authenticode、Ed25519 更新信任根）尚未配置，保持 `release-acceptance.json` 为 `"ready": false`，未越权合并 `main` 或发布 Release。
