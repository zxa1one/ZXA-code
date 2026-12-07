# ZXA code v6.3.0 · Computer Use & Permission Architecture

应用版本 **6.3.0**，内核版本 **Z Engine 3.2**。

- **三层独立权限体系重构**：将原单一权限枚举拆分为「用户审批策略」「文件系统访问范围」「操作系统沙箱策略」三个正交层次。
  - **规划模式（plan）**：只读工作区分析，禁止系统状态修改。
  - **需要批准（ask）**：按操作申请授权，支持项目外访问与单次/会话/项目/指定目录授权。
  - **自动编辑（auto-edit）**：项目内自动读写，项目外操作与终端命令申请批准。
  - **完全访问（full-access）**：第一方内置工具可在当前系统用户权限范围内操作项目外文件、终端与应用，不再强制限定于项目文件夹；同时保留高危/不可逆操作（文件删除、系统配置修改、提权命令、发消息/支付交易）的独立确认。
  - **不降级与信任边界铁律**：保留全部现有沙箱实现供受限模式及第三方使用；沙箱不可用时严禁自动降级至完全访问；完全访问绝不自动授予第三方插件、MCP 服务或子智能体。
- **跨平台 Computer Use 模块（13 个内置工具）**：新增 `computer_screenshot`、`computer_click`、`computer_move`、`computer_scroll`、`computer_drag`、`computer_type`、`computer_hotkey`、`computer_get_windows`、`computer_focus_window`、`computer_launch_app`、`computer_ui_tree`、`computer_browser`、`computer_process_list`，macOS 使用原生 Quartz/Accessibility/AppleScript/screencapture，Windows 使用原生 UI Automation/user32/PowerShell；优先结构化控件树识别，不支持视觉的模型绝不伪造视觉能力；全部计入统一单轮请求预算（默认 100 / 上限 500）。
- **设置页「计算机控制」与全局急停**：新增总开关、分项权限开关、系统官方权限状态检测与跳转、指定目录授权与一键撤销、截图外发二次确认与敏感区域遮挡、操作审计日志、全局紧急停止按钮及快捷键（`CommandOrControl+Shift+Escape`），以及仅在执行中出现的极简运行状态条。
- **完整保留现有视觉与历史数据**：完整保留左上角像素小恐龙设置入口、三态紧凑侧栏、5 类彩色语义行内代码、主题化代码块、流体思考强度滑块及所有用户历史数据与配置。
