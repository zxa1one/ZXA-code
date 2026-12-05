# Z code — 界面规范

本文档是后续阶段的设计与工程约束来源。任何新页面、浮层、设置面板或 Electron 封装，都必须先满足本文件中的规则。

## 1. 产品定位

面向 macOS 桌面的本地 AI 编程客户端，产品名为 **Z code**，以 Electron 桌面应用交付，底层使用本地 OpenCode 引擎。

- 技术栈：Vite、React、TypeScript、Tailwind CSS、framer-motion、lucide-react、zustand、Electron、electron-builder。
- 界面语言：默认简体中文，支持 English；在 `Settings → General → Language` 切换，主界面、应用内菜单、设置页、空状态与提示文案同步更新。`Plan mode`、`MCP`、`Git Worktrees` 等开发者术语可保留英文或使用中英双语。
- 模型能力来源：仅通过本地 OpenCode 服务与本机 API Key 驱动。
- 视觉关键词：极低饱和度、中性炭黑、细腻亮边、克制、安静、桌面原生感。

## 2. 绝对禁止项

以下规则优先级高于任何视觉或功能需求：

1. **品牌图标固定为白恐龙黑底 20×21 像素图案。禁止使用其他动物吉祥物、山羊插画、卡通角色或拟人化品牌形象。** 图标必须由纯 `<rect>` 与 `shape-rendering="crispEdges"` 构成，像素为纯白 `#FFFFFF`，背景为纯黑 `#000000`，不得使用渐变、模糊或手绘曲线。
2. **禁止登录、注册、云端账号、第三方账号授权入口。** 禁止 Sign in / Log in / Sign up / Account / 个人头像等入口。
3. **禁止任何鉴权弹窗、云同步提示、订阅升级弹窗。** 不允许用登录按钮替代左下角的本地引擎状态。
4. **禁止将 API Key、模型凭据或会话内容上传到云端。** 前端只与本地 OpenCode 服务通信。
5. **禁止高饱和渐变、霓虹发光、彩色大面积铺底。** 彩色只用于明确的语义状态。
6. **禁止厚重模糊阴影或玻璃拟态。** 层级主要依靠 1px 亮边、深色差和细微内高光区分。

## 3. 色彩 Tokens

所有颜色必须在 `src/styles/tokens.css` 中定义，组件不得直接散落新的十六进制色值。

| Token | 色值 | 用途 |
| --- | --- | --- |
| `--bg-canvas` | `#111112` | 主画布背景 |
| `--bg-sidebar` | `#141415` | 左侧边栏背景 |
| `--bg-surface` | `#19191B` | 输入框 / 浮层基础背景 / 设置卡片背景 |
| `--bg-elevated` | `#1C1C1E` | 浮层内部卡片 / 下拉控件 / 设置输入框背景 |
| `--bg-hover` | `#232326` | 悬浮态 / 激活背景 |
| `--border-color` | `#232325` | 1px 极细分割线 |
| `--border-color-strong` | `#2A2A2D` | 浮层与卡片描边 |
| `--text-primary` | `#F5F5F7` | 主文字 |
| `--text-secondary` | `#C2C2CC` | 次要文字 / 导航 |
| `--text-muted` | `#90909C` | 辅助说明 / 副标题 |
| `--text-placeholder` | `#787884` | 占位提示文字 |
| `--accent-primary` | `#6B6CEB` | 开关激活色 / 焦点 |
| `--switch-off` | `#323238` | 开关关闭轨道 |
| `--warning` | `#F5B73B` | 高权限闪电图标 |

补充规则：

- 分割线固定为 `1px solid #232325`。
- 浮层、输入框、设置卡片描边固定为 `1px solid #2A2A2D`。
- 独立设置页的卡片背景使用 `#19191B`，卡片内部的下拉与输入控件可使用 `#1C1C1E`。
- 本地引擎在线状态灯可使用低饱和绿色 `--status-online`，只作为 5–7px 圆点存在。
- Electron 窗口使用 macOS 原生红黄绿控制按钮，不再渲染浏览器占位三点。
- 不使用纯黑 `#000000` 作为大表面，不使用纯白大面积铺底。

## 4. 字体与排版

- 全局字体优先：`-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif`。
- 代码与路径：`SFMono-Regular, "SF Mono", Menlo, Monaco, monospace`。
- 正文字号 14px；侧边栏导航项、对话标题、模型列表项与设置项标题统一 14px。
- 设置副说明、底部提示与次要标签使用 12.5–13px；页面主标题 22–24px；卡片分组标题 15px 半粗体。
- 标题字重以 500 / 600 为主，正文以 400 为主。避免过多 700 字重。
- 中文字距保持正常，大标题可使用轻微负字距（约 `-0.03em`）。
- 彻底淘汰 10px / 11px 微小字号；不允许低于 12px 的功能性文本。

## 5. 滚动条

- 全局禁用原生刺眼滚动条。
- WebKit 滚动条宽度 8px，轨道透明，滑块为暗色细条（`#2D2D31` 左右），悬浮时略微提亮。
- Firefox 使用 `scrollbar-width: thin` 和深色 `scrollbar-color`。
- 禁止出现亮色、纯白或系统默认蓝色滚动条。

## 6. 主窗口结构

### 顶部 macOS 控制区

高度约 52px，整行可作为 Electron 窗口拖拽区域。

- 左侧：原生红黄绿控制按钮预留区、侧边栏折叠按钮、前进 / 后退按钮、新建按钮。
- 右侧：`项目名 / New chat` 面包屑与右侧面板开关。
- 交互控件必须设置 `-webkit-app-region: no-drag`。
- 顶部不使用应用 Logo 大面积展示，不在右侧放个人头像或账号入口。

### 左侧边栏

宽度约 240px，背景为 `#141415`，右侧使用 1px 极细分割线。

- 顶部：白恐龙像素品牌标记 + `Z code`；标题下方紧凑展示本地引擎状态灯、在线状态与版本，悬停可查看服务地址并点击重连。
- 全局不使用 `LOCAL` 徽章。
- 快捷入口：`新建对话 (⌘N)`、`搜索 (⌘K)`、`Pull requests`。
- 主区域：会话列表支持 `Status / Project / Date / None / Running` 五种分组方式，以及 `One line / Two lines` 两种行高。
- 分组胶囊使用 `layoutId="groupby-pill"`，行高胶囊使用 `layoutId="rows-pill"`，切换必须平滑。
- 行高切换必须真实联动会话列表高度，并使用 framer-motion `layout` 动画。
- 侧边栏显示配置（分组、行高、Pull requests 开关）统一收敛到 `Settings → General → Sidebar`，主侧边栏不再提供视图选项浮层。
- 左下角：仅保留「设置」入口（齿轮 + 设置文字），不堆砌引擎状态。
- 侧边栏需要有平滑的宽度折叠动效，折叠后仍可保留窗口顶部控制按钮。

### 主工作区

- 新建对话状态：垂直居中显示简洁标题「今天想构建什么？」。
- 标题下方、输入框左上角：项目选择与 `This folder` 两个轻量化下拉按钮。
- 输入框：大圆角、背景 `#19191B`、描边 `#2A2A2D`，占位符「描述任务，输入 @ 添加文件」。
- 输入框左下角：附件按钮、模型选择、权限模式按钮。
- 输入框右下角：发送按钮。
- 发送后：标题淡出，输入框通过物理弹簧落至底部，上方展开消息流。
- 高权限模式仅点亮琥珀色闪电图标，不给整个按钮上色。

### 右侧面板

- 默认收起，可通过顶部右侧按钮打开。
- 用于显示当前会话、本地引擎、运行环境与上下文文件。
- 面板背景使用 `#141415`，内部卡片使用 `#19191B` 至 `#1C1C1E`。

### 权限模式浮层

- 从输入框权限按钮上方弹出，`transform-origin` 为左下角。
- 标题固定为 `Permission mode`。
- 选项顺序固定：`Ask for approval`、`Auto-accept edits`、`Plan mode`、`Full access`。
- 每项包含图标、主标题、灰色说明、右侧数字快捷键 `1`–`4` 与激活勾选动画。
- 浮层打开时按数字键 `1`–`4` 直接切换权限并关闭浮层。
- 只有 `Full access` 使用琥珀色 `#F5B73B` 闪电图标，不给整行铺色。

### 模型选择器

- 从输入框模型按钮上方弹出，宽度约 480px。
- 顶部为带搜索图标的「搜索模型」输入框，支持实时过滤。
- 左侧为竖向厂商图标栏：收藏、DeepSeek、阿里云百炼 / Qwen、智谱 GLM、Kimi / Moonshot、MiniMax、OpenAI、Anthropic、Google、自定义兼容接口。每家厂商使用独立单色 SVG 标识，禁止使用 Lucide 云朵、波浪线、插头等通用图标。
- 厂商激活背景使用 `layoutId="provider-pill"` 做纵向弹簧滑移；切换厂商时自动滚动到激活项。
- 右侧模型列表必须为极简单行：`[厂商图标] [模型名] + 右侧思考档位`，不得在每行重复上下文/能力副说明。
- 未悬浮且未选中的行只显示静默档位文字；悬浮或选中时显示可点击思考药丸、收藏星标与选中对勾。
- 点击思考药丸弹出轻量浮层，列出该模型的档位，并给默认档位标注 `Default`。
- 底部固定单行说明栏，显示当前悬停或选中模型的能力简介。
- 输入框的模型触发按钮也必须显示当前模型对应的厂商 SVG 标识。

### 独立设置视图

- 点击左下角齿轮进入设置模式，不允许使用弹窗式设置。
- 左侧边栏切换为设置导航，使用 `x: -12 -> 0` 的轻量横向位移动效。
- 顶部包含 `Search /` 快捷搜索框与 `← Back` 返回按钮。
- 导航结构固定为 3 组：
  - 基础：`General`、`Appearance`、`Keyboard`
  - 模型与引擎：`Providers`、`Models`、`Permissions`、`MCP & skills`
  - 代码与集成：`Projects`、`GitHub`、`Data & engine`
- 删除通知、工作树、变更、已结束对话、独立 Agent 等空壳或冗余设置项。
- 导航项、分组、描述与页面文案必须随当前语言切换；中文界面使用对应中文名称，English 界面使用英文名称。
- **严禁出现 Account 分组或任何账号相关设置项。**
- 右侧内容使用圆角深灰卡片：`#19191B` + `1px solid #2A2A2D`；页面主标题 24px，卡片标题 15px，设置项 14px，副说明 12.5–13px。
- `General` 页覆盖 Language、Editor、Sidebar（分组 / 行高 / Pull requests 开关）、Startup、Show in menu bar；时间格式与确认项不再放在 General。
- `Appearance` 页提供字体大小 / 对比度预览，并预留主题（即将支持）卡片。
- `Keyboard` 页只列出真实生效的快捷键。
- `Permissions` 页管理默认权限模式与文件修改 / 命令执行 / 高危操作确认。
- `MCP & skills` 页直接读写本机 `opencode.json` 的 MCP Servers 与 Skills 路径。
- `Projects` 页管理本地工作区目录；`GitHub` 页支持 gh CLI 检测与 Keychain PAT 连接；`Data & engine` 页展示服务地址/端口、重启引擎、打开/重载配置与清理本地缓存。
- 语言切换必须立即生效并持久化到本机；不得刷新页面或重启应用。
- `Providers` 页提供阿里云百炼 / Coding Plan、DeepSeek 与自定义 OpenAI 兼容接口的 API Key、Base URL、模型 ID 与端点测试。

## 7. 核心动效

- 输入框容器必须绑定 framer-motion `layoutId="main-composer"`。
- 首次发送后输入框从页面中部移动到底部，使用物理弹簧：
  - `type: "spring"`
  - `stiffness: 380`
  - `damping: 34`
- 居中标题与项目选择按钮同时淡出，不要使用夸张的位移、旋转或弹性回弹。
- 消息流随输入框下移而平滑展开；正文由真实 OpenCode SSE 事件逐字驱动。
- 所有浮层（Popover、模型选择器、权限模式、设置下拉、思考档位菜单等）统一使用：
  - `initial: { opacity: 0, scale: 0.96 }`
  - `animate: { opacity: 1, scale: 1 }`
  - `transition: { type: "spring", stiffness: 500, damping: 32 }`
- 浮层必须支持点击外部与按 Esc 关闭。
- 设置导航切换使用轻量横向位移，约 220ms；侧边栏折叠约 220ms。
- 不使用持续漂浮、闪烁或高对比度循环动画。加载态只使用低对比度圆点或细线。

## 8. 工程约定

- CSS Tokens 文件：`src/styles/tokens.css`。
- 全局基础样式：`src/styles/global.css`。
- Tailwind 主题通过 `var(--token)` 映射颜色，避免组件内散落色值。
- 状态管理使用 zustand，动效使用 framer-motion；常规界面图标使用 lucide-react，厂商品牌标识使用 `src/components/icons/ProviderIcons.tsx` 的独立 SVG。
- 所有 `Toggle` 开关统一使用 `Switch` 组件：轨道 40×22px、内边距 2px、圆点 18×18px、开启位移 x=18px；轨道禁止溢出。
- 所有界面颜色必须通过 `src/styles/tokens.css` 变量管理；字体、对比度、开关颜色与阴影均不得散落硬编码色值。
- 所有浮层动效参数统一维护在 `src/lib/motion.ts`，不允许各组件自行定义不同的弹出曲线。
- 设置偏好与阿里云提供方配置仅保存在本机；API Key 只能进入本地引擎凭据存储，不得写入前端 localStorage。
- Provider 连通性测试必须由本地 OpenCode 发起真实模型请求，并在界面明确提示可能产生 token 消耗。
- Electron 封装必须保留顶部拖拽区和 `trafficLightPosition` 空间；原生菜单、菜单栏图标与窗口标题统一使用 `Z code`。
- 所有界面静态文案必须来自 `src/i18n/translations.ts`，不得在组件中散落中英文字符串；翻译键在 zh-CN 与 en 中必须一一对应。
- 应用图标、菜单栏图标与 favicon 必须由 `brand/dino-pixels.json` 的同一点阵生成，禁止另绘或修改像素图案。
- 每个阶段结束前必须运行 `npm run build`，保证 TypeScript 与生产构建零报错。
- 若新需求与本文档冲突，以本文档中的禁止项和色彩规范为准。

## 9. 品牌图标与恐龙点阵

- 应用图标、菜单栏图标、侧边栏品牌标记与 favicon 使用同一套 20×21 白恐龙点阵。
- 点阵源文件：`brand/dino-pixels.json`；`#` 为纯白 `#FFFFFF`，`.` 为透明。
- 应用图标画布 `1024×1024`，透明外框；黑色 Squircle `824×824`，起点 `x=100 / y=100`，`rx=185`。
- 恐龙每格严格 `23px`，总尺寸 `460×483`，居中定位 `x=282 / y=270`；高度占黑底 58.6%，上下左右留出约 20.7% 安全边距。
- 禁止渐变、描边柔和化、模糊或 AI 生成的曲线；SVG 必须使用 `<rect>` 并设置 `shape-rendering="crispEdges"`。
- Electron 构建使用 `build/icon.icns`；开发态 Dock 使用 `build/icon.png`；浏览器使用 `public/favicon.svg`；菜单栏使用 Template PNG。

## 10. 本地 OpenCode 引擎集成

### 连接与认证

- 当前实测 CLI：`OpenCode v2.4.4`；`opencode serve` 默认端口 `127.0.0.1:4096`。
- 健康检查使用真实接口 `GET /api/info`，禁止用写死的在线灯代替。
- 服务使用 Basic Auth：用户名为 `opencode`，密码通过 `OPENCODE_SERVER_PASSWORD` 注入。
- 开发环境由 Vite `/opencode-api` 代理注入认证并转发 SSE；不得把服务密码打进客户端 bundle。
- 侧边栏状态灯每 5 秒检测一次；绿灯为已连接，灰灯为未启动，并提供可点击的重新检测入口。

### 真实会话

- 项目 `directory` 必须作为 `POST /api/session` 的 `location.directory`。
- 消息通过 `POST /api/session/:id/prompt` 发送，订阅 `GET /api/event` 的 SSE 事件渲染。
- 支持 `session.text.*`、`session.reasoning.*`、`session.tool.*`、`session.execution.*` 与 `permission.*` 事件。
- AI 思考必须以可折叠卡片呈现；工具调用必须以独立状态卡呈现，展示 input / output / error。
- Markdown 代码块必须使用低饱和语法高亮，并提供一键复制。
- 权限审批卡必须出现在消息流内，提供允许、始终允许、拒绝与快捷确认。
- 四档 UI 权限映射到 OpenCode `agent` 与 session `permissions`，不得只做视觉切换。

### Provider 与配置

- 模型和 Provider 列表必须实时读取 `/api/model` 与 `/api/provider`，优先归类阿里云百炼/Qwen、DeepSeek 与其他 OpenAI 兼容通道。
- API Key 通过本地 OpenCode integration/credential API 保存，不进入前端缓存。
- Base URL 与自定义模型写入本机 `~/.config/opencode/opencode.json`，并触发配置重载。浏览器开发模式使用仅限开发环境的桥接；Electron 必须使用主进程 IPC。
- 发布版/Electron 必须用主进程 IPC 或受保护的本地桥接替代 Vite dev middleware。
- SSE、工具调用、权限确认与配置写入失败时，必须向用户显示可读的当前语言错误，而非静默失败。