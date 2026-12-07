# Changelog — ZXA code v6.0.0 (Z Engine 3.0)

## Foundation Update

### 安全与稳定性 (Security & Reliability)
- **统一权限中心 (`PermissionEngine`)**：独立于 UI 与模型，在真实执行层覆盖文件、Shell、网络、Git/GitHub 写入、MCP、扩展、子智能体与凭据读取；支持单次/本次会话/指定项目授权、随时撤销、审计日志及防代理提权上限 (`PermissionCeiling`)。
- **跨平台安全沙箱升级**：强化 macOS Seatbelt 凭据与解释器环境变量隔离；完善 Linux Bubblewrap；新增 Windows AppContainer 诊断与 fail-closed 保护（未验证沙箱时明确阻断危险命令，绝不静默降级）。
- **提示词注入防御与统一脱敏 (`PromptGuard` & `Redaction`)**：对文件、命令、MCP、插件与知识库输出进行来源标记、注入规则检测与全链路密钥脱敏。
- **故障恢复与数据迁移**：模型请求新增 429/5xx 指数退避重试与 `Retry-After` 支持；新增 Schema v3 自动升级前备份与一键回滚恢复 (`StorageMigrations`)。

### 扩展系统与智能体能力 (Extensibility & Agent Runtime)
- **ZXA Extension System & SDK**：基于隔离 `worker_threads` + `vm` 的安全扩展宿主，支持清单与引擎版本校验、权限声明、安装/启停/更新/卸载与异常隔离；提供 `@zxa-code/extension-sdk` 与官方示例插件 `examples/workspace-stats-plugin`。
- **子智能体系统 (`SubAgentRuntime`)**：默认关闭、按需启用；支持独立上下文、并行批处理、只读权限收紧、Token/请求/并发预算与最大递归深度防无限递归。
- **本地知识库 (`LocalKnowledgeBase`)**：可选纯本地工作区增量索引与中英文 BM25 全文检索，严格遵守工作区边界且零外部数据上传。

### 主界面极简化与交互升级 (UI & UX)
- **小恐龙统一设置入口**：移除底部独立设置按钮，将左上角像素小恐龙升级为带轻盈悬停像素动画与完整键盘可访问性的统一设置入口。
- **主界面功能管理**：在「外观与界面」中新增高级功能主界面快捷入口开关（默认全关、即时生效、与功能启用状态独立、支持恢复默认布局）。
- **设置中心重组**：新增扩展管理、子智能体、本地知识库、数据与隐私、关于与更新页面，并增强安全与权限页面。

### 性能与工程质量 (Performance & Release Engineering)
- **前端构建优化**：`SettingsView` 与扩展设置页全面懒加载 + Vite vendor 代码分割，首屏主包体积由 `994.53 kB` 降至 `357.73 kB`（-64%），彻底消除大包警告。
- **CI/CD 安全门禁**：新增版本一致性检查、源码密钥泄露扫描、CycloneDX 1.5 SBOM 与 SHA-256 产物校验值生成。
- **自动化测试**：全量测试扩展至 68 项（100% 通过），覆盖安全沙箱、权限中心、提示词注入、IPC 校验、扩展隔离、子智能体、知识库与备份回滚。
