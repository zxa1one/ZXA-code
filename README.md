# Z code

面向 macOS 的本地 AI 编程客户端。Z code 使用 Electron 封装，底层通过本机 OpenCode 引擎完成模型调用、会话流式输出、工具执行与权限审批。所有请求、凭据与配置只在本机流转，不使用登录、云账号或远程同步。

## 启动方式

### macOS 桌面开发模式

```bash
export PATH="$HOME/.local/node/bin:$PATH"
npm install
npm run dev:electron
```

`dev:electron` 会复用已在运行的 Vite（`127.0.0.1:5173`），否则自动启动 Vite，然后打开 Electron 窗口。Electron 主进程会自动检测并启动本地 OpenCode 引擎，不需要另开终端运行 `npm run engine`。

### 浏览器开发模式

```bash
# 终端 1
npm run engine

# 终端 2
npm run dev
```

打开 `http://127.0.0.1:5173/`。此模式仍使用 Vite `/opencode-api` 代理注入 Basic Auth，并保留 Provider 配置的开发服务器桥接。

### 构建 macOS 安装包

```bash
npm run dist:mac
```

产物：

- `release/mac-arm64/Z code.app`
- `release/Z code-1.0.0-arm64.dmg`

当前构建未做 Developer ID 签名/公证，属于本机可运行的 ad-hoc 构建；对外分发前需要配置 Apple 签名与 notarization。

## 品牌图标

品牌图标为经典 20×21 像素恐龙，纯白 `#FFFFFF` 圆角底板、纯黑 `#000000` 像素，并带 1px 级极浅灰描边，不使用渐变、模糊或手绘曲线。

- 画布：`1024 × 1024` 透明外框
- 白色 Squircle：`824 × 824`，起点 `x=100 / y=100`，`rx=185`，极浅灰描边
- 恐龙点阵：每格 `23px`，总尺寸 `460 × 483`，起点 `x=282 / y=270`
- 点阵源文件：`brand/dino-pixels.json`
- SVG 源文件：`build/icon.svg`、`build/dino.svg`
- 应用图标：`build/icon.png`、`build/icon.icns`
- 浏览器 favicon：`public/favicon.svg`
- 菜单栏图标：Electron 运行时由 `electron/trayIcon.cjs` 从同一点阵生成 Template PNG

所有恐龙像素均由 `<rect>` 和 `shape-rendering="crispEdges"` 渲染，点阵中的 `.` 保持透明。

## 多语言

Z code 内置简体中文 / English 双语系统：

- 默认语言为简体中文；首次启动可在 `Settings → General → Language` 切换。
- 切换后，主界面、应用内菜单、设置导航、General、Providers、空状态、提示文案与 ARIA 标签立即更新。
- 语言偏好保存到本机 `localStorage`，不进入远端。
- 翻译字典位于 `src/i18n/translations.ts`，设置页通过 `useI18n()` 读取当前语言。

## Electron 外壳

- `electron/main.cjs`：窗口、菜单、托盘、IPC、应用生命周期。
- `electron/preload.cjs`：通过 `contextBridge` 暴露受限的 `window.zcode` API，启用 `contextIsolation`、`sandbox`，渲染进程无法访问 Node、文件系统或引擎密码。
- `electron/engine.cjs`：本地 OpenCode 引擎探测、启动、SSE 转发与清理。
- `electron/config.cjs`：`~/.config/opencode/opencode.json` 的安全 JSONC 读写。
- `electron/trayIcon.cjs`：从恐龙点阵生成 macOS Template 菜单栏图标。

窗口使用原生 `titleBarStyle: 'hiddenInset'` 与 `trafficLightPosition: { x: 18, y: 20 }`；52px 顶部栏保留拖拽区，原生红黄绿按钮取代浏览器占位。`General → Show in menu bar` 控制菜单栏图标；点击图标切换主窗口显示，右键提供新建对话、设置与退出。

应用信息：

- 产品名：`Z code`
- 版本：`1.0.0`
- bundle id：`com.zcode.app`
- 应用数据：`~/Library/Application Support/Z code`
- 引擎日志：`~/Library/Logs/Z code/opencode-engine.log`

## 本地引擎管理

启动顺序：

1. `OPENCODE_BIN` 环境变量。
2. 打包资源中的 `opencode-cli`（构建时若找到 OpenCode 应用会自动带入）。
3. `/Applications/OpenCode.app/Contents/Resources/opencode-cli`。
4. Homebrew / PATH 中的 `opencode`。
5. `~/Library/Application Support/ai.opencode.desktop/cli/*/opencode-cli`。

连接策略：

- 先探测 `.env.local` / 环境变量中配置的端口（默认 `127.0.0.1:4096`）。
- 用开发密码及已知密码尝试复用已运行且认证成功的 OpenCode 服务。
- 若端口被其他服务占用，则自动改用 4097、4098… 的空闲端口启动新引擎。
- 只清理 Z code 自己启动的进程；复用已有服务时退出应用不会关闭它。
- 打包版若需要自行启动引擎，会生成随机密码并保存到 `~/Library/Application Support/Z code/engine-auth.json`（0600）；渲染进程永远拿不到该密码。

## 主进程 IPC

渲染进程通过 `window.zcode` 调用：

- `engine.request`：仅允许 `/api/*` 本地路由，由主进程注入 Basic Auth 并转发；SSE 事件由主进程统一订阅后转发。
- `engine.status` / `engine.start`：读取或主动启动引擎。
- `selectDirectory`：原生 macOS 文件夹选择器，用于「打开文件夹…」。
- `config.read` / `config.update`：只允许写入 `providers`、`mcp`、`skills` 三个顶层键；保持 JSONC 格式，原子写入并以 0600 权限保存。
- `setShowInMenuBar`：同步 General 设置与菜单栏图标。
- `onMenuAction`：原生菜单中的新建、搜索、设置、视图切换与打开文件夹。

`src/services/opencode.ts` 会优先走 IPC；在浏览器中自动回退到原有 `/opencode-api` 代理与 EventSource。Provider 的 Base URL / 模型 ID 在 Electron 中通过同一配置 IPC 写入，不再依赖 Vite middleware。

## 当前已接通

- 真实会话列表、项目目录、模型列表与流式消息。
- 真实 `opencode serve` 健康检查、自动启动与断线重连。
- 新建会话时把项目目录作为 OpenCode `location.directory`。
- Markdown、Prism 语法高亮、代码复制、可折叠思考过程、工具调用状态卡。
- 权限审批卡片与四档权限模式，映射到 OpenCode agent / session permissions。
- 阿里云百炼 / Qwen、DeepSeek、智谱 GLM、Kimi、MiniMax、OpenAI、Anthropic、Google 与自定义兼容接口。
- 双栏模型选择器：独立厂商 SVG 标识、单行模型列表、悬浮/选中态思考档位药丸与收藏。
- Providers 设置页：阿里云百炼、DeepSeek、自定义 OpenAI 兼容接口的 API Key、Base URL、模型 ID、端点测试与配置写入。
- 原生文件夹选择与本地项目快速切换。
- macOS 菜单栏入口与原生应用菜单。
- 简体中文 / English 全界面切换，含设置页、侧边栏、面包屑、空状态、工具提示与 ARIA 标签。
- 精简设置页：通用、外观、快捷键、提供方、模型、权限、MCP 与技能、项目、GitHub、数据与引擎。
- 本地 GitHub 集成：检测本机 gh CLI，支持 Keychain 存储 PAT，驱动侧边栏 Pull requests 与仓库快捷打开。
- MCP Servers 与 Skills 直接读写本地 `opencode.json`。
- 40×22 像素精确 Switch 开关、提升后的文字对比度与 14px 导航/列表层级，为后续多主题系统保留 CSS Token。

## 目录

```text
brand/
  dino-pixels.json       20×21 黑恐龙点阵源文件
electron/
  main.cjs              Electron 主进程、窗口、菜单、托盘与 IPC
  preload.cjs           contextBridge 受限 API
  engine.cjs            本地引擎探测 / 启动 / SSE / 清理
  config.cjs            opencode.json JSONC 安全读写
  github.cjs            本机 GitHub / PAT / Pull requests 集成
  trayIcon.cjs          恐龙点阵菜单栏图标生成
scripts/
  dev-electron.mjs      同时启动 Vite 与 Electron
  electron-smoke.mjs    CDP 冒烟验证（引擎、会话、配置、托盘 IPC）
  electron-eval.mjs     CDP 求值辅助
  electron-console.mjs  收集渲染进程异常 / 控制台日志
  generate-icons.mjs    从恐龙点阵生成 SVG / PNG / ICNS
  opencodeLocalBridge.ts 浏览器开发模式下的 Provider 配置桥接
  start-engine.mjs      手动启动本地引擎
src/
  components/           窗口、侧边栏、会话流、浮层与独立设置视图
  components/composer/  权限模式与双栏模型选择器
  components/icons/     ProviderIcons.tsx 独立厂商 SVG 标识
  components/settings/  General / Appearance / Keyboard / Providers / Models / Permissions / MCP & Skills / Projects / GitHub / Data & Engine
  data/                 设置导航与 UI 枚举
  i18n/                 zh-CN / en 翻译字典与 useI18n
  lib/                  格式化、className 与浮层弹簧参数
  services/opencode.ts  OpenCode v2 API / IPC / SSE / Provider 封装
  store/                zustand 应用状态、事件归并与本地偏好
  styles/               tokens.css 与全局样式
SPEC.md                 视觉规范与硬约束
```

## 打包说明

- `electron-builder.config.cjs` 使用本地 `node_modules/electron/dist`，避免重复下载 Electron。
- 构建时若存在 `/Applications/OpenCode.app/Contents/Resources/opencode-cli`，会作为 `extraResources/opencode-cli` 放入 `.app`；也可用 `ZCODE_OPENCODE_CLI` 指定其他 CLI。
- DMG 首次构建可能需要下载 electron-builder 的 `dmgbuild` 工具；当前机器的缓存已就绪。
- 本地构建产物体积主要来自随包携带的 OpenCode CLI。

## 约束摘要

- 品牌图标固定为黑恐龙白底像素图案；不使用其他动物吉祥物、卡通角色或拟人化品牌形象。
- 不提供登录、注册、云账号或鉴权入口。
- 仅使用低饱和中性炭黑视觉体系；颜色 token 统一维护在 `src/styles/tokens.css`。
- API Key 不进入前端 localStorage，仅写入本地引擎凭据存储。
- GitHub Personal Access Token 仅保存在 macOS Keychain，不写入项目文件或前端缓存。
- 引擎密码只保存在 Electron 主进程，不进入渲染进程或客户端 bundle。
- 所有界面颜色通过 `src/styles/tokens.css` 变量管理，主题切换预留在 `Appearance` 页面。