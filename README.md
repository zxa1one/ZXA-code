# ZXA code

面向 macOS 与 Windows 的本地 AI 编程客户端。Z Engine 内置于 Electron 主进程，负责模型调用、流式对话、工具执行、权限审批和文件快照。配置、会话和用量留在本机，模型请求由主进程直达用户配置的端点。

## v6.6.6 · Z Engine 5.4 · 2026-12-12

- **工程与对话**。点击侧栏左上角的「ZXA code／ZXA chat」选择回复风格，应用记住上次选择。「对话」优先讨论两个重点，用加粗和短列表突出信息，并以具体问题接续讨论。
- **模型与思考强度**。输入栏右侧的胶囊统一显示模型和档位，保留模型支持的 MAX 档。点模型名时，浮层平滑切换到专用模型列表。
- **界面与排版**。放大侧栏和输入框右侧的小恐龙，移除侧栏图标底板。界面统一使用宋体，强化 Markdown 标题和加粗层级，代码继续使用等宽字体。

[完整更新日志](docs/v6.6.6/CHANGELOG.md) · [GitHub 安装包](https://github.com/zxa1one/ZXA-code/releases/tag/v6.6.6)

## v6.6.5 · Z Engine 5.4 · 2026-12-11

- **Claude 输入框**。使用暖黄色调和细长的无描边布局。
- **侧栏操作**。右键项目或会话可打开操作菜单，行尾省去独立按钮。鼠标悬停 0.5 秒可查看详情。

[完整更新日志](docs/v6.6.5/CHANGELOG.md) · [公开安装包](https://github.com/zxa1one/ZXA-code-release/releases/tag/v6.6.5)

## v6.6.4 · Z Engine 5.4 · 2026-12-11

- **对话侧栏**。默认按「置顶、项目、最近」组织，未归属项目的对话显示在「最近」。设置和 Pull requests 固定在底部。
- **对话管理**。点击对话右侧的「⋯」可置顶、移动或删除。移动后的归属会保存，会话继续使用原来的工作目录。删除失败时保留确认弹窗，可直接重试。
- **外观与引擎设置**。主题提供 GitHub 和 Claude，支持浅色、深色和跟随系统。Claude 采用暖色配色及中文宋体，代码块沿用等宽字体。引擎版本、连接状态及重新检测集中在「设置 → 数据与引擎」。

[完整更新日志](docs/v6.6.4/CHANGELOG.md) · [公开安装包](https://github.com/zxa1one/ZXA-code-release/releases/tag/v6.6.4)

## v6.6.3 · Z Engine 5.3 · 2026-12-09

- **PDF 和 Word**。上传 PDF 或 `.docx` 后在本地提取正文，可供仅支持文本的模型阅读。支持生成 PDF 和可编辑的 Word 文档，回复中的链接可另存为。
- **项目规则和验证**。自动读取项目与子目录的 `AGENTS.md`。`/test` 运行项目测试并报告实际结果，`/review` 只读检查 Git 改动。
- **隔离对话与续跑**。从最近一次 Git 提交开启独立工作树。只读子智能体可协助排查。断点保留任务与工具证据，重启后可选择其他模型继续。
- **TypeScript 导航**。支持在项目中查定义、查引用和检查诊断。

[完整更新日志](docs/v6.6.3/CHANGELOG.md) · [公开安装包](https://github.com/zxa1one/ZXA-code-release/releases/tag/v6.6.3)

## v6.6.2 · Z Engine 5.2 · 2026-12-09

- **macOS 批量桌面操作**。「完全访问」下，已开启应用控制和辅助功能时，可以在同一个前台应用内连续点击、输入、按键，并读回界面结果。焦点变化时停止后续输入。
- **软件测试优先走终端**。模型优先运行项目已有的测试或构建命令，把桌面控制留给需要实际操作界面的验证。
- **改善非视觉模型的桌面操作**。控件树优先报告按钮名称与显示值，不支持图像输入的模型不会收到截图工具定义。

[完整更新日志](docs/v6.6.2/CHANGELOG.md) · [公开安装包](https://github.com/zxa1one/ZXA-code-release/releases/tag/v6.6.2)

## v6.6.1 · Z Engine 5.1 · 2026-12-09

- **减少电脑控制审批**：「完全访问」下，已开启的内置桌面工具可连续点击、输入、切换窗口和截图。系统授权和紧急停止仍生效。
- **核对执行结果**：模型在操作前确认目标窗口，操作后核对界面结果。其他权限档位沿用原有审批规则。

[完整更新日志](docs/v6.6.1/CHANGELOG.md) · [公开安装包](https://github.com/zxa1one/ZXA-code-release/releases/tag/v6.6.1)

## v6.6.0 · Z Engine 5.0 · 2026-12-09

- **界面**：侧栏用状态灯表示连接情况，折叠统一由顶栏控制。「外观」新增 VS Code、GitHub、Nord 和 Paper，原配色命名为 ZXA。设置将扩展、权限、备份等归入可展开的「高级设置」。
- **文件下载**：网页链接在默认浏览器打开，回复中的项目文件可直接另存为。无法使用的沙箱链接会给出中文或英文提示。
- **对话图表**：支持交互折线图、柱状图和面积图、筛选系列、缩放范围、查看数据表和 CSV 导出。
- **Z Engine 5.0**：整合 OpenAI Responses 流式传输、兼容回退及断流重试，增加多文件补丁与同轮只读批处理。

[完整更新日志](docs/v6.6.0/CHANGELOG.md) · [公开安装包](https://github.com/zxa1one/ZXA-code-release/releases/tag/v6.6.0)

## v6.5.1 · Z Engine 4.0

- **四个安全级别**：规划只读；需要批准保留逐项授权；自动编辑放行项目内读写及常见沙箱命令；完全访问允许内置工具按当前系统用户权限操作项目外文件、运行宿主机命令。
- **减少重复审批**：「自动编辑」下，`git status`、`npm test`、`npm run build`、`node --test` 等单条常规命令可在项目沙箱内直接运行。项目外访问和其他命令仍需授权。
- **保留高风险确认**：「完全访问」下，清理项目内构建产物或安全的临时子目录无需审批；提权、修改系统配置、删除项目外非临时文件仍需确认。规则识别到的毁盘、删除根目录或主目录、直接访问凭据等操作会被拦截。第三方 MCP 和插件不自动继承完全访问权限。
- **界面与稳定性**：权限选择器按 1–4 排列，中英文说明与引擎提示同步；修复 macOS 沙箱子进程启动时反复弹出崩溃报告的问题。

## v6.5.0 · Z Engine 3.5 · 2026-12-08

- **原生联网搜索与网页阅读**：内置 `web_search` 与 `web_fetch`，不填搜索 API Key 也可使用。中文查询优先 Bing 中国与搜狗，其他查询优先 Bing 国际与 DuckDuckGo；搜索失败时自动尝试备用通道，也可选配 Brave Search API。网页正文提取为 Markdown，不执行网页 JavaScript、不携带登录态。支持系统代理、环境变量代理以及公网域名的 TUN Fake-IP 映射；每次重定向都会重新校验目的地，继续拦截裸 Fake-IP、私网与回环等地址。
- **四档权限（1→4）**：① 规划：放行项目内只读、公开网页和 GitHub 查询，禁止文件写入、终端与桌面写操作；② 需要批准：只读工具放行，编辑、项目外访问、终端、Computer Use 和第三方工具需授权；③ 自动编辑：允许项目内读写，以及沙箱内单条常规检查、测试和构建（如 `git status`、`npm test`、`npm run build`）；④ 完全访问：内置工具可按当前系统用户权限操作项目外普通文件并运行宿主机命令。规则识别到的毁盘、删除根目录或主目录及直接凭据访问会拦截；提权、系统修改和非临时目录的项目外删除需确认。第三方 MCP 与插件不自动继承完全访问。
- **桌面终端 PATH**：在 macOS 和 Linux 上探测登录 shell 的 `PATH`，并补充 Homebrew、`nvm`、`fnm`、Volta、Bun、Cargo 等常见目录，让桌面启动的应用更容易找到已安装的 `node`、`npm`、`bun` 和 `git`。
- **长任务的 Prompt Cache 更稳定**：工具上下文在常规步骤只追加，达到高水线才批量压缩，减少逐步改写请求前缀造成的缓存失效；支持 `prompt_cache_key`，上游不兼容时自动移除并重试。实际命中率取决于模型、网关与对话内容。
- **模型与长任务体验**：支持的 GPT 模型可选 `Low` 至 `Max` 五档思考强度，另有 `Off` 与 `Default`；部分上游不支持高档位时自动降级。聊天底部显示最近一次可用的输入缓存命中率；保留模型选择、收藏持久化和长任务断线重试、续写与断点恢复。

[完整更新日志、安装包与已知限制](docs/v6.5.0/CHANGELOG.md)

## v6.4.2 · GPT 思考强度与缓存命中

- **GPT 思考强度**：使用 `Off / Default / Low / Medium / High`，仅显示当前模型支持的档位，移除 `Ultra`。选择 `Default` 时不传推理强度参数，由模型采用自身默认设置。
- **缓存命中率**：在聊天输入框底部「上下文」右侧显示当前模型最近一次用量记录的输入缓存命中率。悬停可查看命中与总输入 Token 数；未返回缓存数据时显示 `—`，确认未命中时显示 `0%`。
- **内核版本**：Z Engine 仍为 `3.3`。

## v6.4.1 · 2026-12-08

- **内核升级至 Z Engine v3.3（长任务断线自动恢复）**：修复多轮大任务执行中因 Keep-Alive 空闲连接重置（`ECONNRESET` / `other side closed` / `UND_ERR_SOCKET`）、瞬态 `408/500/502/503/504` 或 SSE 零输出断流直接中断整轮任务的问题，新增指数退避自动重试（最多 3 次），并在最终失败时附带脱敏后的底层错误原因。
- **模型偏好与收藏持久化（合并 v6.3.1）**：持久化上次选中模型与收藏模型列表，准确区分「尚未保存」与「主动清空收藏」，本地存储异常时自动降级为内存态不崩溃。
- **全仓库安全与边界漏洞审查**：完成网络层、三层权限系统、Computer Use 跨平台适配器、工作区路径边界与 Electron IPC 的全量复审与加固。

## v6.3.0 · Computer Use & Permission Architecture · 2026-12-07

- **三层独立权限架构（Z Engine 3.2）**：将权限系统拆分为「用户审批策略」「文件系统访问范围」「操作系统沙箱策略」三层。规划模式保持只读；需要批准与自动编辑支持项目外审批与指定目录授权；完全访问允许第一方内置工具在当前系统用户权限范围内操作项目外文件、终端与应用，高危不可逆操作（删除、系统配置修改、提权、发消息/交易支付）仍强制独立确认；保留全部现有沙箱实现且沙箱不可用时绝不自动降级，完全访问绝不自动授予第三方插件与 MCP。
- **跨平台 Computer Use 模块（13 个工具）**：新增屏幕截图（支持外发前确认与敏感区域遮挡）、鼠标点击/移动/滚动/拖动、键盘输入与快捷键、窗口列表与聚焦、启动本地应用、结构化可访问性控件树（非视觉模型可用，绝不伪造视觉能力）、受控浏览器操作与进程列表，全部计入统一单轮请求预算（默认 100 / 上限 500）。
- **设置页「计算机控制」与全局紧急停止**：提供总开关、文件/屏幕录制/辅助功能/应用/浏览器分项授权、官方系统权限检测与一键跳转、指定目录授权与随时撤销、操作审计记录、全局急停快捷键（`CommandOrControl+Shift+Escape`）以及仅在计算机操作执行时显示的极简状态胶囊。

## v6.2.1 · Patch Update · 2026-12-07

- **修复 macOS 切换设置页右侧全透明问题**：为右侧主容器固定不透明 `bg-canvas` 画布背景，并移除外层与设置页内层和 `React.lazy` 冲突的 `AnimatePresence mode="wait"`，彻底消除 macOS 透明窗口下进入/返回设置页右侧变透明的问题。
- **修复自定义 OpenAI 兼容端点模型误分类问题**：优先按模型名称本身识别品牌（`qwen` / `qwq` / `tongyi` 正确归入通义千问，其余各品牌与自定义模型各自归位），不再被 `custom-openai` 协议标识劫持进 OpenAI（GPT）列表。

## v6.2.0 · Reliability Update · 2026-12-07

- **跨平台独立安全沙箱全面落地（macOS & Windows P0 关闭）**：
  - **macOS 独立扩展沙箱**：新增 `seatbelt` 扩展隔离后端，强制校验 `/usr/bin/sandbox-exec` 系统属主，结合 `(deny default)`、`(deny process-fork)`、`(deny network*)`、`ulimit` 与 Node `--permission`，启动自检实测环境变量净化、越界读写拒绝、子进程拒绝与回环网络拒绝。
  - **Windows 原生 AppContainer + Job Object 生产沙箱**：新增 `native/windows-sandbox/launcher.cpp` 原生启动器，每次执行创建零能力（`CapabilityCount = 0`）临时 AppContainer、授予可回收最小工作区 ACL、仅继承 stdio 句柄并绑定 Job Object 进程树/内存/CPU 限额；彻底拒绝环境变量信任，强制校验 SHA-256 与自检，已在 x64 与 ARM64 双架构实机验证并随 Windows 安装包内置分发。
  - **跨平台工作区防 TOCTOU 与脱敏加固**：工作区文件读取补齐非 Linux 平台的 `(dev, ino)` 描述符一致复核；命令日志升级为 256 字符滑动重叠窗口流式脱敏，阻断跨分块边界的密钥落盘泄露；修复 Windows 工作区 `@file` 路径分隔符与 `cmd.exe` 命令壳兼容性。
- **Z Engine 3.1 预算与可靠性升级**：主任务与只读子智能体共享单轮 HTTP 请求预算（默认 100，上限 500），计入兼容性重试与 429 限流重试；会话列表在部分历史损坏时自动隔离坏文件并保持健康会话可用；备份恢复前强制校验完整性并自动保留恢复前快照。
- **性能实测与体验完整保留**：完整保留 v6.1.0 视觉与交互（小恐龙设置入口、三态紧凑侧栏、5 类彩色语义行内代码、主题化 Bash/Text 代码块与流体思考强度滑块）；macOS ARM64 实测暖启动 `430ms`，100 / 500 / 1000 条历史 60fps 流畅滚动（中位数帧耗时 `16.7ms`）。
- **三平台 CI 与发布门禁**：修复 macOS 空 `CSC_LINK` 打包失败问题，macOS ARM64、Windows x64、Windows ARM64 全量门禁、原生沙箱 E2E、桌面冒烟与模拟回归全部通过。

[更新日志](docs/v6.2.0/CHANGELOG.md) · [验收清单](docs/v6.2.0/reliability-checklist.md) · [安全边界](docs/v6.2.0/security.md) · [构建与回滚](docs/v6.2.0/operations.md) · [内核基准](benchmarks/z-engine/README.md)

## v6.1.0 · 2026-12-07

- **左侧栏紧凑化与三态模式**：默认展开宽度优化为 `224px`，支持 `190–300px` 自由拖拽调宽（双击还原默认），新增 `48px` 迷你侧栏模式（保留小恐龙设置入口、新建对话、搜索及用户开启的扩展快捷图标）与完全隐藏模式，宽度与折叠状态自动持久化。
- **流体式思考强度调节器**：将思考强度升级为 60 FPS 弹簧物理连续拖动滑块，拖动轻微形变、松手柔和吸附，填充区域随强度增强呈现流动渐变（最高档位低饱和度多彩流体渐变）；默认自动采用当前模型支持的最高档位，支持单次对话临时调节、全局默认配置与模型专属默认覆盖，不支持思考强度的模型自动隐藏且不发送无效推理参数。
- **正文彩色语义高亮与统一 CodeBlock**：完整保留并强化 5 类正文行内代码语义高亮（紫色命令、蓝色路径、琥珀色参数、绿色成功、红色错误/危险），与主题色完全解耦；Bash/Shell 代码块支持真正语法高亮，Text 代码块保留等宽与缩进并支持日志级别柔和点亮，超长代码块支持折叠展开与精确原样复制。
- **代码块外观自定义**：在「设置 → 外观」新增三种代码块颜色模式（跟随应用主题 / 跟随对话气泡 / 独立自定义）、6 种预设色板（冰川蓝、星云紫、翡翠绿、珊瑚红、琥珀金、经典灰）及 Bash + Text 实时预览。
- **全局交互动效升级**：优化侧栏、主界面与设置转场、复制反馈等 Apple 风格克制动效，全面尊重系统减少动态效果设置。

## v6.0.0 · 2026-12-07

- **内核升级至 Z Engine 3.0**：明确 Agent Runtime、Context Engine、Security Engine、Model Gateway、Extension Runtime、Observability Engine 与 Storage Layer 七大核心模块边界，前端通过纯 DTO 契约与主进程解耦。
- **统一权限中心与跨平台安全沙箱**：建立独立于 UI 与模型的 `PermissionEngine`，在真实执行层覆盖文件读写、Shell、网络、GitHub 写入、MCP、扩展、子智能体与凭据保护；支持单次/本次会话/指定项目授权、撤销与审计日志；强化 macOS Seatbelt 凭据与解释器环境变量隔离，Windows 无原生 AppContainer 启动器时明确阻断危险命令（fail-closed）。
- **提示词注入防御与统一脱敏**：将文件、命令输出、MCP、插件与知识库返回标记为不可信来源，自动识别注入指令并全链路脱敏 API Key、GitHub PAT、AWS Key、PEM 私钥与 Bearer Token。
- **ZXA Extension System & SDK**：新增基于隔离 `worker_threads` + `vm` 的安全扩展宿主，支持清单与引擎版本校验、权限声明、安装/启停/更新/卸载与异常隔离；提供 `@zxa-code/extension-sdk` 及官方示例插件 `examples/workspace-stats-plugin`。
- **子智能体与本地知识库**：新增可选的并行子智能体运行时（默认关闭，只读权限上限，支持并发/请求/Token/递归深度预算）与纯本地工作区知识库（增量索引 + 中英文 BM25 全文检索，默认零外发）。
- **小恐龙统一设置入口与极简主界面**：移除底部独立设置按钮，将左上角像素小恐龙升级为带轻盈悬停像素动画与完整键盘可访问性的统一设置入口；在「外观与界面」新增「主界面功能管理」（高级功能主界面快捷入口默认全关、即时生效、与功能启用状态独立）。
- **性能与发布安全**：`SettingsView` 与高级设置页全面懒加载 + Vite 代码分割，首屏主包体积减少 64%（`994.53 kB → 357.73 kB`）；模型请求支持 429/5xx 指数退避重试与 `Retry-After`；新增 Schema v3 升级前自动备份与一键回滚，CI/CD 集成版本一致性检查、密钥扫描、CycloneDX SBOM 与 SHA-256 校验。
- 参阅 [v6.0.0 综合交付报告](docs/v6.0.0-foundation-report.md)、[Extension SDK 开发文档](docs/extension-sdk.md) 与 [用户设置使用说明](docs/user-settings-guide.md)。

## v5.1.0 · 2026-12-07

- 左上角显示内核实际版本 **Z Engine v2.0**。模型选择器使用 DeepSeek、通义千问、智谱、Kimi、MiniMax、OpenAI、Claude 和 Gemini 的品牌标识。
- ZXA code 窗口失焦时，任务完成可发送系统通知。点击通知回到对话，可在「设置 → 通用」关闭。
- 长对话携带近期进度，并按当前提问找回相关的早期决定。重启后可在原对话继续，未确认的操作先核验再执行。
- 连续的本地只读调用最多四路并行。根据新进展分配请求，重复无进展时提前收尾。默认上限 100 次，最高 500 次，兼容重试计入上限。
- 提供方 API Key 迁移至系统加密存储。命令与 Hooks 在项目沙箱内运行，扩展调用和 GitHub 写操作保留独立审批。
- macOS 使用 Seatbelt 沙箱。Windows 缺少可交付的隔离后端，此版本明确禁用模型 Shell、Shell Hooks 和本地 STDIO MCP。参阅 [架构、安全边界、五轮审查和对照测试](docs/z-engine-v2.md)。

## v4.1.3 · 2026-12-07 01:52

- 正式更名为 **ZXA code**：全面更新应用名称、AppId（`com.zxacode.app`）、窗口标题、菜单栏、界面双语文案、图标元数据与双端安装包产物名（底层 `~/.zcode` 本地数据目录与凭据标识向下兼容，历史记录与配置无缝保留）。曾安装过旧版 `Z code` 的用户安装新版 `ZXA code` 后可直接删除/卸载旧版 `Z code`。
- 双端全自动发布工作流（`.github/workflows/release.yml`）：推送 `v*` 标签自动并行构建 macOS `.dmg` 与 Windows 独立架构 `x64` / `arm64` 安装包（不再产生重复的双架构合集包），并自动从 `README.md` 提取更新说明写入 Release。
- Token 用量日志按月轮转：明细日志改为按月落盘至 `~/.zcode/token-usage-YYYY-MM.jsonl`（兼容读取历史 `token-usage.jsonl`），避免单文件长期无限膨胀与跨天重建耗时增长。
- 新增 GitHub Actions CI 工作流（`.github/workflows/ci.yml`）：每次推送或 PR 自动在 `macos-latest` 运行 `typecheck` 与全套单元测试。

## v4.1.2 · 2026-12-07 00:45

- 优化「划词引用提问」触发时机（macOS / Windows 同步）：鼠标拖拽选择文本过程中不再遮挡弹出，松开鼠标完成选择后才出现「引用提问」浮窗按钮。
- 优化右上角「文件预览」交互（macOS / Windows 同步）：改为两级视图，打开默认以竖向列表清晰展示当前会话生成/修改过的所有文件（含文件名、路径与增删行数），点击任意文件进入详情预览，顶部新增「返回」按钮一键回到文件列表。
- 修复 GitHub Actions Windows 发行工作流：移除不必要的 `.yml` 强制校验并支持手动传 `tag` 附加安装包到指定 Release。

## v4.1.1 · 2026-12-07 00:30

- 新增「划词引用提问」：在对话区域选中任意文本（含 AI 回复、用户消息与代码块）时自动弹出「引用提问」浮窗按钮，点击后在输入框顶部挂载引用卡片并聚焦光标，发送时自动附带引用上下文。
- 新增「全区拖拽与粘贴图片分析」：支持将图片、代码、文本或 PDF 直接拖入对话窗口任意位置（含半透明拖拽提示层），并支持直接在输入框粘贴剪贴板图片。
- 右上角新增「预览」按钮与多格式文件预览面板：自动汇集当前对话中 AI 生成或修改过的文件，支持 HTML 实时沙箱渲染、Markdown 文档渲染、SVG/图片预览、代码语法高亮，并提供预览/源码切换、刷新、复制与外部编辑器打开。

## v4.1.0 · 2026-12-07 00:15

- 内核升级至 **Z Engine v1.1**：默认上下文窗口提升至 `128,000` Token，放宽历史上下文预算上限，并在历史裁剪时自动压缩旧轮次庞大的工具输出（保留用户消息、工具调用摘要与最终回答），彻底修复单轮工具输出过大导致的“突然失忆”问题。
- 单轮模型请求上限调整为 **默认 100、可调范围 1–500**，同时新增连续 6 次相同报错工具调用的防死循环熔断保护。
- 打通已授权 GitHub 能力到 Z Engine：新增内置 `github_api` 工具，自动复用 ZXA code 中已授权的本地凭据（macOS Keychain / Windows 凭据库或 `gh` CLI），`GET` 只读查询直接放行，写操作按四档权限审批，Token 仅留主进程且自动脱敏。

## v3.3.0 · 2026-12-06

- 补齐 Windows 发行链路：Electron 主进程按 `win32` / `darwin` 分支处理标题栏、托盘与编辑器启动，安装包使用 NSIS（x64 + arm64）与 Windows 专用图标。
- 推送 `v*` 标签后由 GitHub Actions 在 `windows-latest` 上构建安装包，并附加到对应的 GitHub Release，可直接下载安装无需登录。

## v3.2.0 · 2026-12-06 21:58

- 重构对话 Markdown 渲染内核为 `react-markdown` + `remark-gfm`，完整支持斜体、多级嵌套列表、GFM 表格、删除线、链接与四级标题，保留 `file:line` 点击跳转编辑器和纯文本复制能力。
- 优化对话视觉灰阶与排版层级：正文采用柔和次白，标题与加粗关键词保持高对比纯白，拉开 `h1`–`h4` 字号阶梯与段落/列表留白。
- 行内代码按内容自动分色并使用等宽字体区分：路径/文件（清透天蓝）、终端命令与参数（柔和紫靛）、普通代码/标识符（柔和暖沙金），同步优化暗色与浅色主题下的代码块语法高亮与顶栏标识。
- 优化流式回复体验：模型生成最终回答时正文区实时流式输出，不再等待整轮结束后整段弹出；并在系统提示词中增加结构化分节与围栏代码块排版引导。

## v3.1.0 · 2026-12-06

- 文稿改写优先直接交付正文。复制回复或划选复制时使用纯文本，粘贴到 Word 时沿用目标文档样式。
- 提供方卡片可以删除本机保存的端点、API Key 和模型。内置预设可重新添加并配置。
- 侧边栏对话支持右键重命名、置顶、分享为本地 Markdown、复制对话和删除。分享和复制包含用户消息与助手正文。
- 输入框下方显示估算的上下文余量。模型缺少窗口大小时按 32,000 Token 估算。
- 「数据与引擎」支持设置单轮请求上限（1–100，默认 25）。最后一次请求用于给出答复，两次越过工作区边界时提前整理已完成的结果。

## 启动方式

### 桌面开发模式（macOS / Windows）

使用 Node.js 24 和 npm。

```bash
npm install
npm run dev:electron
```

`dev:electron` 编译内置引擎，复用或启动本机 Vite，再打开 Electron。浏览器可用 `npm run dev` 预览界面。对话、提供方设置和文件操作通过桌面端运行。

### 构建 macOS 安装包

```bash
npm run dist:mac
```

产物：

- `release/mac-arm64/ZXA code.app`
- `release/ZXA.code-6.6.6-arm64.dmg`

默认构建使用 ad-hoc 签名。通过 Developer ID 签名和 Apple 公证的发行包可由 Gatekeeper 验证。

### 构建 Windows 安装包

```bash
npm run dist:win
```

产物：

- `release/ZXA.code-6.6.6-x64-setup.exe`
- `release/ZXA.code-6.6.6-arm64-setup.exe`
- `release/win-unpacked/ZXA code.exe`

在 Windows 主机上构建会通过 rcedit 写入 exe 图标和版本信息；在 macOS 上交叉构建（需要 wine）会跳过该步骤。未签名的安装包首次运行会触发 SmartScreen 提示，签名需要配置 `CSC_LINK` / `CSC_KEY_PASSWORD`。

Windows 版使用自绘标题栏加 `titleBarOverlay`，由系统在右上角绘制最小化/最大化/关闭按钮；毛玻璃（Vibrancy）仅在 macOS 生效，Windows 使用不透明窗口背景。

## 品牌图标

品牌图标为经典 20×21 像素恐龙，纯白 `#FFFFFF` 圆角底板、纯黑 `#000000` 像素，并带 1px 级极浅灰描边，不使用渐变、模糊或手绘曲线。

- 画布：`1024 × 1024` 透明外框
- 白色 Squircle：`824 × 824`，起点 `x=100 / y=100`，`rx=185`，极浅灰描边
- 恐龙点阵：每格 `23px`，总尺寸 `460 × 483`，起点 `x=282 / y=270`
- 点阵源文件：`brand/dino-pixels.json`
- SVG 源文件：`build/icon.svg`、`build/dino.svg`
- 应用图标：`build/icon.png`、`build/icon.icns`、`build/icon.ico`
- 浏览器 favicon：`public/favicon.svg`
- 菜单栏图标：Electron 运行时由 `electron/trayIcon.cjs` 从同一点阵生成 Template PNG

所有恐龙像素均由 `<rect>` 和 `shape-rendering="crispEdges"` 渲染，点阵中的 `.` 保持透明。

## 多语言

ZXA code 内置简体中文 / English 双语系统：

- 默认语言为简体中文；首次启动可在 `Settings → General → Language` 切换。
- 切换后，主界面、应用内菜单、设置导航、General、Providers、空状态、提示文案与 ARIA 标签立即更新。
- 语言偏好保存到本机 `localStorage`，不进入远端。
- 翻译字典位于 `src/i18n/translations.ts`，设置页通过 `useI18n()` 读取当前语言。

## 桌面端验证

1. 此开发分支启动后，左上角显示「在线 · Z Engine v2.0」。还未添加项目时，可直接打开「设置 → 提供方」，填写 Base URL 和 API Key，拉取模型或手动添加模型 ID，再测试并保存。
2. 添加本地项目目录，选择模型并发送消息。生成期间点击停止按钮，或按 `Esc`、`⌘.`。
3. 在「需要批准」模式中让模型修改项目内的测试文件。检查审批卡中的 Diff 并允许。回复结束后点击「撤回本轮修改」并确认，然后检查文件内容。
4. 在「设置 → 数据与引擎」查看今日 Token 用量、日志路径和数据目录。侧边栏删除对话会同时删除会话文件与快照。

## 引擎与本地数据

| 目录或文件 | 用途 |
| --- | --- |
| `electron/engine/core/` | 兼容协议、上下文保护、工具循环和四档权限 |
| `electron/engine/tools/` | 工作区路径校验、六项工具、命令进程组与 Unified Diff |
| `electron/engine/safety/checkpoint.ts` | 文件工具的单轮备份及恢复 |
| `electron/engine/ecosystem/` | MCP 客户端、渐进式 Skills 和生命周期 Hooks |
| `electron/engine/storage/` | 配置、会话与用量持久化 |
| `electron/engine-ipc.cjs`、`electron/preload.cjs` | 由 `window.zEngine` 暴露的 IPC |
| `~/.zcode/config.json` | Base URL、API Key、自定义模型和引擎偏好 |
| `~/.zcode/mcp.json`、`~/.zcode/hooks.json` | MCP 服务和生命周期命令 |
| `~/.zcode/skills/<name>/SKILL.md`、`<project>/.zcode/skills/<name>/SKILL.md` | 全局和项目技能包 |
| `~/.zcode/sessions/<sessionId>.json` | 单个对话的完整记录 |
| `~/.zcode/checkpoints/<sessionId>/<turnId>/` | 本轮文件工具的修改前快照 |
| `~/.zcode/token-usage.jsonl`、`token-summary.json` | 提供方返回的用量和本地聚合 |

快照覆盖 `edit_file`、`write_file` 及其 `post_edit` 钩子对原目标文件的修改。Shell 和 MCP 工具直接产生的其他副作用超出快照范围。

在「设置 → MCP 与技能」可以管理插件、技能和钩子。

- **MCP**。点击「添加 MCP 服务」，选择模板或粘贴带有 `mcpServers` 的 JSON。服务上线后可展开工具列表。规划（纯只读）模式只开放服务标注为只读的工具，「需要批准」和「自动编辑」模式调用其他 MCP 工具前会请求确认。
- **Skills**。技能文件以 YAML 的 `name` 和 `description` 开头，正文使用 Markdown。项目也会扫描 `.claude/skills` 和 `.codex/skills`。输入 `/` 可选技能并随消息发送。模型也可借助只读的 `read_skill` 按需读取。
- **Hooks**。在 `hooks.json` 配置 `post_edit`、`pre_command`、`turn_finish`。单个钩子默认超时 15 秒。每次执行的结果追加到 `~/.zcode/hook-events.jsonl`。

```bash
npm test
npm run typecheck
npm run build
```

打包后可通过 `node scripts/electron-smoke.mjs "/path/to/ZXA code.app"` 在临时配置和模拟端点上验证桌面流程。

## 约束摘要

- 品牌图标固定为黑恐龙白底像素图案；不使用其他动物吉祥物、卡通角色或拟人化品牌形象。
- 不提供登录、注册、云账号或鉴权入口。
- 仅使用低饱和中性炭黑视觉体系；颜色 token 统一维护在 `src/styles/tokens.css`。
- API Key 不进入前端 localStorage，仅写入本地引擎凭据存储。
- 应用自带 GitHub 集成的令牌存放在 macOS Keychain。MCP 服务的请求头在本地 mcp.json 管理，也支持环境变量引用。
- 所有界面颜色通过 `src/styles/tokens.css` 变量管理，主题切换预留在 `Appearance` 页面。
