/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--bg-canvas)',
        sidebar: 'var(--bg-sidebar)',
        surface: 'var(--bg-surface)',
        elevated: 'var(--bg-elevated)',
        hover: 'var(--bg-hover)',
        soft: 'var(--bg-hover-soft)',
        muted: 'var(--bg-muted)',
        scrim: 'var(--bg-scrim)',
        line: 'var(--border-color)',
        'line-strong': 'var(--border-color-strong)',
        'line-soft': 'var(--border-color-soft)',
        'line-muted': 'var(--border-color-muted)',
        'line-focus': 'var(--border-color-focus)',
        primary: 'var(--text-primary)',
        secondary: 'var(--text-secondary)',
        'muted-fg': 'var(--text-muted)',
        placeholder: 'var(--text-placeholder)',
        faint: 'var(--text-faint)',
        ghost: 'var(--text-ghost)',
        code: 'var(--text-code)',
        accent: 'var(--accent)',
        'accent-primary': 'var(--accent-primary)',
        warning: 'var(--warning)',
        'warning-border': 'var(--warning-border)',
        'warning-surface': 'var(--warning-surface)',
        online: 'var(--status-online)',
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"PingFang SC"', 'sans-serif'],
        mono: ['"SFMono-Regular"', '"SF Mono"', 'Menlo', 'Monaco', '"Cascadia Code"', 'monospace'],
      },
      keyframes: {
        'soft-pulse': {
          '0%, 100%': { opacity: '0.45', transform: 'scale(0.92)' },
          '50%': { opacity: '1', transform: 'scale(1)' },
        },
        'caret-blink': {
          '0%, 45%': { opacity: '1' },
          '46%, 100%': { opacity: '0' },
        },
        'typing-dot': {
          '0%, 70%, 100%': { opacity: '0.25', transform: 'translateY(0)' },
          '35%': { opacity: '0.9', transform: 'translateY(-2px)' },
        },
      },
      animation: {
        'soft-pulse': 'soft-pulse 2.8s ease-in-out infinite',
        'caret-blink': 'caret-blink 1s steps(1) infinite',
        'typing-dot': 'typing-dot 1.2s ease-in-out infinite',
      },
    },
  },
  plugins: [],
}