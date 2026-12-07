import claude from '../../assets/providers/claude-color.svg'
import deepseek from '../../assets/providers/deepseek-color.svg'
import gemini from '../../assets/providers/gemini-color.svg'
import kimi from '../../assets/providers/kimi-color.svg'
import minimax from '../../assets/providers/minimax-color.svg'
import openai from '../../assets/providers/openai.svg'
import qwen from '../../assets/providers/qwen-color.svg'
import zhipu from '../../assets/providers/zhipu-color.svg'
import { cn } from '../../lib/cn'
import type { ModelProviderId } from '../../types'

export type ProviderIconId = ModelProviderId | 'favorites' | 'all'

const brands: Partial<Record<ProviderIconId, string>> = {
  aliyun: qwen,
  deepseek,
  zhipu,
  kimi,
  minimax,
  openai,
  anthropic: claude,
  google: gemini,
}

const glyphs = {
  all: <><rect x="2.4" y="2.4" width="13.2" height="13.2" rx="3" /><path d="M5.5 9h7M9 5.5v7" /></>,
  favorites: <path d="M9 1.9l2.06 4.18 4.62.67-3.34 3.26.79 4.6L9 12.44l-4.13 2.17.79-4.6-3.34-3.26 4.62-.67L9 1.9z" />,
  custom: <path d="M7 4.7L3.8 9 7 13.3M11 4.7L14.2 9 11 13.3M10.2 3.8L7.8 14.2" />,
}

export function ProviderIcon({ provider, size = 18, className, filled = false }: {
  provider: ProviderIconId
  size?: number
  className?: string
  filled?: boolean
}) {
  const mark = brands[provider]
  if (mark && provider === 'openai') {
    return <span aria-hidden="true" data-provider-mark={provider} className={cn('inline-block shrink-0 bg-current', className)}
      style={{ width: size, height: size, mask: `url("${mark}") center / contain no-repeat` }} />
  }
  if (mark) {
    return <img src={mark} alt="" aria-hidden="true" data-provider-mark={provider} width={size} height={size}
      className={cn('shrink-0 object-contain', className)} draggable={false} />
  }
  const glyph = provider === 'favorites' || provider === 'custom' ? glyphs[provider] : glyphs.all
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" className={className} aria-hidden="true"
      fill={provider === 'favorites' && filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round">
      {glyph}
    </svg>
  )
}
