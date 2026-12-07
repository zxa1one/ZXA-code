# Workspace Stats — ZXA code v6.0 示例插件

这是一个可真实安装、启用、执行和卸载的 ZXA code 官方示例扩展，用于验证 ZXA Extension System 的完整生命周期与权限隔离。

## 权限声明

- `workspace:read`：通过宿主受控 API 只读列出/读取工作区内文件（自动受工作区边界与敏感凭据保护约束）。
- `tools:register`：注册 `workspace_stats` 工具。
- `ui:settings-panel`：在设置中心的扩展管理面板中展示扩展说明。

## 安装方式

在 ZXA code 中点击左上角小恐龙进入 **设置 → 扩展管理**，点击「安装本地扩展」并选择本目录（`examples/workspace-stats-plugin`）即可。
