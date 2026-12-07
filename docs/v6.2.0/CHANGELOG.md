# ZXA code v6.2.0 · Reliability Update

开发分支验收中。应用版本为 6.2.0，内核版本为 3.1。

- **跨平台安全沙箱升级**：第三方扩展宿主在 Linux（Bubblewrap + seccomp + rlimit）与 macOS（Seatbelt + ulimit + Node `--permission`）均已通过独立进程隔离与负向自检并启用；Windows 新增原生零能力 AppContainer + 可回收工作区 ACL + Job Object 生产命令沙箱启动器，并在 x64 与 ARM64 双架构实机验证。
- **权限、脱敏与工作区边界加固**：扩展安装与 SHA-256 绑定并支持权限撤销与审计；命令日志升级为跨分块滑动窗口流式脱敏；工作区文件读取补齐跨平台 `(dev, ino)` 描述符防 TOCTOU 复核；修复 Windows 工作区模糊搜索路径分隔符与命令壳兼容性。
- **Z Engine 3.1 预算与稳定性**：主任务与只读子智能体共享单轮 HTTP 请求预算（默认 100，最高 500），计入兼容性与限流重试；会话列表可在部分历史损坏时继续加载，备份恢复前校验完整性并保留恢复前快照。
- **CI/CD 与打包安全**：修复 macOS 空 `CSC_LINK` 导致的打包失败，Windows 发布流程自动编译并打包双架构原生沙箱启动器与哈希清单，正式发布受 `release-acceptance.json` 独立门禁保护。
- **性能与体验保留**：完整保留 v6.1.0 交互视觉（小恐龙设置入口、三态紧凑侧栏、彩色语义行内代码、主题化代码块与流体 ThinkingSlider），macOS ARM64 实测 1000 条历史 60fps 流畅滚动。
