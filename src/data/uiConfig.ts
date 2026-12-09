import type {
  ModelProvider,
  PermissionOption,
  UserBubbleColor,
} from '../types'

export const modelProviders: ModelProvider[] = [
  {
    id: 'aliyun',
    name: '阿里云百炼 / Qwen',
    description: '通过百炼 OpenAI 兼容接口连接',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    description: '本地配置的中文推理模型',
  },
  {
    id: 'custom',
    name: '自定义 OpenAI 兼容接口',
    description: '使用自定义端点与模型 ID',
  },
]

export const aliyunBaseUrlPresets = {
  cn: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  intl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
} as const

export const permissionModes: PermissionOption[] = [
  {
    id: 'plan',
    name: 'Plan (read-only)',
    description: '项目内只读、公开网页和 GitHub 查询自动放行；禁止写入、终端和桌面写操作',
  },
  {
    id: 'ask',
    name: 'Approval required',
    description: '编辑、项目外访问、终端、Computer Use 和第三方工具需授权',
  },
  {
    id: 'auto',
    name: 'Auto-edit',
    description: '项目内读写和沙箱内常规检查、测试及构建自动放行；其他命令与项目外访问需授权',
  },
  {
    id: 'full',
    name: 'Full access',
    description: '内置电脑控制直接运行。文件和终端使用系统用户权限，系统级高风险命令及第三方工具仍受权限规则约束',
  },
]
export const userBubbleTints = {
  accent: 'var(--accent-primary)',
  green: '#58A978',
  blue: '#559DDC',
  gray: '#85858B',
} satisfies Record<Exclude<UserBubbleColor, 'custom'>, string>

export const defaultUserBubbleCustomColor = '#58A978'
