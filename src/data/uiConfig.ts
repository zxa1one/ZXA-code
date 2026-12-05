import type {
  AliyunProviderConfig,
  ModelProvider,
  PermissionOption,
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

export const defaultAliyunProviderConfig: AliyunProviderConfig = {
  apiKey: '',
  baseUrlMode: 'cn',
  customBaseUrl: '',
  modelIds: [],
}

export const permissionModes: PermissionOption[] = [
  {
    id: 'ask',
    name: 'Ask for approval',
    description: '每次修改文件和执行命令前均询问确认',
  },
  {
    id: 'auto',
    name: 'Auto-accept edits',
    description: '自动应用文件编辑，仅高危命令询问',
  },
  {
    id: 'plan',
    name: 'Plan mode',
    description: '仅制定计划，批准前不修改任何文件',
  },
  {
    id: 'full',
    name: 'Full access',
    description: '无需询问直接编辑文件与运行命令',
  },
]