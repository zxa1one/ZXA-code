# ZXA code

面向 macOS 与 Windows 的本地 AI 编程客户端。Z Engine 内置于 Electron 主进程，负责模型调用、流式对话、工具执行、权限审批和文件快照。配置、会话和用量留在本机，模型请求由主进程直达用户配置的端点。

## v5.1.0 · 2026-12-07

[下载安装包（macOS arm64、Windows x64 与 Windows arm64）](https://github.com/zxa1one/ZXA-code-release/releases/tag/v5.1.0) · [v5.1.0 源码](https://github.com/zxa1one/ZXA-code/tree/v5.1.0)

- 左上角显示 **Z Engine v2.0**，模型选择器使用 DeepSeek、通义千问、智谱、Kimi、MiniMax、OpenAI、Claude 和 Gemini 的品牌标识。
- 离开应用窗口后，任务完成可发送系统通知。点击通知返回对应对话，可在「设置 → 通用」关闭。
- 长对话按当前任务保留相关历史，中断后可在原对话继续。连续的本地只读工具最多四路并行，请求上限默认 100 次、最高 500 次。
- 提供方密钥迁移至系统保护的加密存储。macOS 沙箱通过实测，Linux 后端待实机验证。Windows 版会阻止依赖命令沙箱的 Shell、Shell Hooks 和本地 STDIO MCP。
- 58 项测试、类型检查、生产构建和 macOS 打包回归通过。 [架构、五轮审查和基准结果](https://github.com/zxa1one/ZXA-code/blob/v5.1.0/docs/z-engine-v2.md)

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
- `release/ZXA.code-4.1.3-arm64.dmg`

默认构建使用 ad-hoc 签名。通过 Developer ID 签名和 Apple 公证的发行包可由 Gatekeeper 验证。

### 构建 Windows 安装包

```bash
npm run dist:win
```

产物：

- `release/ZXA.code-4.1.3-x64-setup.exe`
- `release/ZXA.code-4.1.3-arm64-setup.exe`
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

1. 启动后确认左上角显示「在线 · Z Engine v1.1」。还未添加项目时，可直接打开「设置 → 提供方」，填写 Base URL 和 API Key，拉取模型或手动添加模型 ID，再测试并保存。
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

- **MCP**。点击「添加 MCP 服务」，选择模板或粘贴带有 `mcpServers` 的 JSON。服务上线后可展开工具列表。规划模式只开放服务标注为只读的工具，「需要批准」和「自动接受编辑」模式调用其他 MCP 工具前会请求确认。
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
