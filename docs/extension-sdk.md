# ZXA code Extension SDK 与开发教程 (v6.0 / Z Engine 3.0)

ZXA Extension System 允许第三方开发者在不修改 ZXA code 内核的前提下，以声明式权限和隔离沙箱安全地扩展工具与设置能力。

## 1. 安全模型

- 所有第三方扩展均运行在独立的 Node `worker_threads` + `vm` 隔离上下文中（`env: {}`，内存上限 64MB）。
- 扩展**无法直接访问** Electron 主进程、`require`、`process`、`fs`、`child_process`、网络模块、模型 API Key 或工作区外文件。
- 扩展只能通过宿主注入的 `ctx` API 与工作区交互，且每次工具调用均经过 `PermissionEngine` 审批与 `PromptGuard` 输出脱敏。

## 2. 扩展清单 (`zxa-extension.json`)

每个扩展目录下必须包含 `zxa-extension.json`：

```json
{
  "id": "your-org.my-extension",
  "name": "My Extension",
  "version": "1.0.0",
  "author": "Your Name",
  "description": "Short description of what the extension does.",
  "main": "index.js",
  "engines": {
    "zEngine": ">=3.0"
  },
  "permissions": [
    "workspace:read",
    "tools:register"
  ],
  "contributes": {
    "tools": [
      {
        "name": "my_tool",
        "description": "Describe when the model should call this tool.",
        "parameters": {
          "type": "object",
          "properties": {
            "path": { "type": "string" }
          },
          "additionalProperties": false
        }
      }
    ]
  }
}
```

### 权限规范

| 权限名 | 说明 |
| --- | --- |
| `workspace:read` | 允许通过 `ctx.workspace.listFiles` 与 `ctx.workspace.readFile` 只读访问当前授权工作区内的非敏感文件（自动拦截 `.env`、私钥与外部符号链接）。 |
| `tools:register` | 允许向 Z Engine 注册受控工具。 |
| `ui:settings-panel` | 声明在设置中心的扩展管理页展示扩展面板描述。 |
| `events:subscribe` | 声明订阅扩展生命周期事件。 |

## 3. 编写扩展入口 (`index.js`)

```js
exports.executeTool = async function executeTool(toolName, args, ctx) {
  if (toolName !== 'my_tool') throw new Error('Unknown tool: ' + toolName)
  ctx.log('Running my_tool')
  const files = await ctx.workspace.listFiles(args.path || '.', 2)
  return { files }
}
```

TypeScript 类型定义位于 [`sdk/zxa-extension-sdk/index.d.ts`](../sdk/zxa-extension-sdk/index.d.ts)。

## 4. API 版本管理规范

- `engines.zEngine` 使用最小兼容版本声明（如 `>=3.0`）。
- Z Engine 主版本号变更表示可能存在宿主 API 破坏性变更，扩展管理器在安装与加载时自动拦截不兼容扩展。

## 5. 官方示例插件

完整可运行示例位于 [`examples/workspace-stats-plugin/`](../examples/workspace-stats-plugin/)：
1. 点击主界面左上角小恐龙进入 **设置 → 扩展管理**。
2. 点击 **安装本地扩展**，选择 `examples/workspace-stats-plugin`。
3. 安装后可随时启用、禁用或卸载；自动化回归验证见 `tests/v6-extensions-subagents-kb.test.mjs`。
