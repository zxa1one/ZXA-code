# v6.2.0 开发与验收清单

| 范围 | 当前状态 | 证据或剩余条件 |
| --- | --- | --- |
| 基线 | 已完成 | 远端默认分支及标签指向 `59daba6`，开发在 `feature/v6.2-reliability` 进行，未覆盖 `main` 或历史标签。 |
| 第三方扩展（Linux & macOS） | **已实机验证** | Linux（Bubblewrap + seccomp + rlimit）与 macOS（Seatbelt + ulimit + Node `--permission` + 跨平台 `(dev, ino)` 描述符复核）均通过负向隔离自检、受控 RPC、SHA-256 绑定与三示例运行；Windows 扩展执行按设计保持 fail-closed。 |
| Windows 原生命令沙箱（P0） | **已双架构实机验证** | `native/windows-sandbox/launcher.cpp` 实现零能力 AppContainer + 可回收工作区 ACL + 仅 stdio 句柄继承 + Job Object 资源/进程树限额；已在 CI `windows-latest` (x64) 和 `windows-11-arm` (ARM64) 通过编译、工作区读写、越界读拒绝、出网拒绝与 `npm test`。 |
| 安全审计与覆盖率 | **已完成核心项** | `redaction.js` 100%、`permission-engine.js` 98.60%、`prompt-guard.js` 96.97%、`command-logs.js` 96.34%（已补跨分块脱敏）、`extension-host.js` 92.75%、`extensions.js` 91.48%；已修复 Windows 相对路径与壳选择问题。 |
| CI 与打包配置 | **三平台 CI 已验证** | `macos-latest`、`windows-latest`、`windows-11-arm` 三平台全量门禁与桌面冒烟均已实测；`electron-builder.config.cjs` 与 `release.yml` 已接入 Windows 双架构原生沙箱启动器打包。 |
| 更新与正式代码签名 | **外部凭据阻塞** | 固定来源版本查询、Ed25519 清单校验与资产哈希校验已通过单元测试；Apple Developer ID / 公证、Windows Authenticode 与生产更新签名信任根待配置。 |
| Benchmark 1.0 & 内核预算 | **模拟验证通过** | 15 场景模拟基准（含 3.1 75/75 样本及 macOS 15/15 样本）全部通过；HTTP 重试与只读子智能体共享单轮预算（默认 100，上限 500）。真实模型评测待明确消费授权。 |
| 桌面性能与 UI 保留 | **三平台启动 + macOS/Linux 长会话已实测** | macOS ARM64 暖启动 430ms，100/500/1000 条历史打开 65/344/426ms、滚动帧中位数 16.7ms；Windows x64/ARM64 启动 1784/2420ms；完整保留 v6.1.0 视觉与交互。 |
| 存储兼容与备份 | **单机验证通过** | 备份完整性校验、恢复前快照回滚、损坏会话隔离及 `StorageMigrations` 升级回滚均已通过测试。 |
| 七轮独立审查与发布门禁 | **已完成审查，发布按门禁保持阻塞** | 七轮复审结论见 `HANDOFF.md`；因外部正式签名凭据未配置，`release-acceptance.json` 保持 `"ready": false`。 |
