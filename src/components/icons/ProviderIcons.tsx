import type { ModelProviderId } from '../../types'

export type ProviderIconId = ModelProviderId | 'favorites' | 'all'

const star = 'M9 1.9l2.06 4.18 4.62.67-3.34 3.26.79 4.6L9 12.44l-4.13 2.17.79-4.6-3.34-3.26 4.62-.67L9 1.9z'

const glyphs = {
  all: <><rect x="2.4" y="2.4" width="13.2" height="13.2" rx="3" /><path d="M5.5 9h7M9 5.5v7" /></>,
  favorites: <path d={star} />,
  deepseek: <>
    <path d="M2.7 10.7c1.3-2.9 4-4.7 7.3-4.7h2.8l2.4-2.2v5.1c0 3-2.4 5.4-5.4 5.4H5.4a2.2 2.2 0 0 1-2.2-2.2c0-.5.2-1 .5-1.4Z" />
    <path d="M6.1 13.1c1.7.8 3.6.9 5.4.2" />
    <circle cx="12.2" cy="8.7" r="0.65" fill="currentColor" stroke="none" />
  </>,
  aliyun: <>
    <circle cx="7.7" cy="10" r="5.2" />
    <path d="M11.4 13.7l2.4 2.4" />
    <path d="M14.1 1.4l.62 1.48 1.48.62-1.48.62L14.1 5.6l-.62-1.48-1.48-.62 1.48-.62.62-1.48z" fill="currentColor" stroke="none" />
  </>,
  zhipu: <><rect x="2.2" y="2.2" width="13.6" height="13.6" rx="3.2" /><path d="M5.8 5.8h6.4L5.8 12.2h6.4" /></>,
  kimi: <>
    <path d="M4.8 3.2v11.6M4.8 9.2l7.2-5.4M4.8 9.2l7.2 5.6" />
    <circle cx="12.8" cy="4.1" r="0.65" fill="currentColor" stroke="none" />
  </>,
  minimax: <path d="M3.8 5.4v7.2M7.2 2.8v12.4M10.6 4.1v9.8M14 6.6v4.8" />,
  openai: <>
    <path d="M9 1.9l5.7 3.3v6.6L9 16.1l-5.7-4.3V5.2L9 1.9Z" />
    <path d="M9 5.2l3.2 1.8v3.8L9 12.8l-3.2-2V7L9 5.2Z" />
    <path d="M9 1.9v3.3M14.7 5.2l-2.5 1.8M14.7 11.8L12.2 10M9 16.1v-3.3M3.3 11.8l2.5-1.8M3.3 5.2l2.5 1.8" />
  </>,
  anthropic: <>
    <path d="M3.7 14.6l4.15-11.2h1.4l4.15 11.2M5.6 10.3h5.9" />
    <path d="M14 3.4v11.2" opacity="0.55" />
  </>,
  google: <path d="M14.7 8.6a5.7 5.7 0 1 1-2.2-4.5M9.1 8.9h5.5M14.7 8.6c0 1.3-.3 2.5-.9 3.5" />,
  custom: <>
    <path d="M7 4.7L3.8 9 7 13.3M11 4.7L14.2 9 11 13.3" />
    <path d="M10.2 3.8L7.8 14.2" opacity="0.65" />
  </>,
}

export function ProviderIcon({ provider, size = 18, className, filled = false }: {
  provider: ProviderIconId
  size?: number
  className?: string
  filled?: boolean
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" className={className} aria-hidden="true"
      fill={provider === 'favorites' && filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth={provider === 'minimax' ? 2 : 1.4} strokeLinecap="round" strokeLinejoin="round">
      {glyphs[provider] ?? glyphs.all}
    </svg>
  )
}
