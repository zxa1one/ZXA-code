# ZXA code Extension SDK（Z Engine 3.1）

## 安全与安装

通过 **设置 → 扩展管理 → 安装本地扩展** 选择目录。应用会展示来源与权限，更新时对比上一版。确认绑定到清单与入口的实际 SHA-256，扩展执行要求独立操作系统沙箱通过自检。

Linux 扩展宿主使用 Bubblewrap、seccomp 和进程资源限制。扩展从 `ctx.workspace` 访问所选工作区。入口需要是单文件的 CommonJS 形式，导出 `executeTool`。设置中心允许禁用、重新安装或卸载扩展。旧版扩展在升级后需重新审阅并安装。macOS 与 Windows 扩展执行目前默认阻断。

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
| `events:subscribe` | 为兼容性保留，目前没有向第三方执行环境开放。 |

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

## 5. 示例

- [工作区代码统计](../examples/workspace-stats-plugin)
- [项目质量检查](../examples/project-quality-plugin)
- [本地文档检索](../examples/local-documents-plugin)

声明式清单、权限和两项工作区 RPC 来自 [SDK 类型](../sdk/zxa-extension-sdk/index.d.ts)。可运行工作区和权限验收用例见 `tests/v6-extensions-subagents-kb.test.mjs`。
