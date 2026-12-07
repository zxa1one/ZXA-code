import { OctagonX, Play, Monitor } from 'lucide-react'
import { useI18n } from '../i18n/useI18n'
import { getEngine } from '../services/zEngine'
import { useAppStore } from '../store/useAppStore'

export function ComputerUseBanner() {
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const state = useAppStore((s) => s.computerRunState)

  if (!state.active && !state.emergencyStopped) return null

  const handleEmergencyStop = async () => {
    try {
      await getEngine().computer?.emergencyStop()
    } catch { /* ignore */ }
  }

  const handleResume = async () => {
    try {
      await getEngine().computer?.resume()
    } catch { /* ignore */ }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex items-center gap-2.5 rounded-full border border-subtle bg-surface/95 px-3.5 py-2 text-[12px] shadow-lg backdrop-blur-md"
    >
      <Monitor className={`h-3.5 w-3.5 ${state.emergencyStopped ? 'text-rose-400' : 'animate-pulse text-emerald-400'}`} />
      <span className="max-w-[260px] truncate text-primary">
        {state.emergencyStopped
          ? (zh ? '计算机控制已紧急停止' : 'Computer Control halted')
          : (state.summary || (zh ? `正在执行 ${state.tool ?? '计算机操作'}` : `Running ${state.tool ?? 'computer action'}`))}
      </span>
      {state.active ? (
        <button
          type="button"
          onClick={() => void handleEmergencyStop()}
          className="inline-flex items-center gap-1 rounded-full bg-rose-500/90 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-rose-500"
          title={zh ? '紧急停止 (⌘⇧Esc / Ctrl+Shift+Esc)' : 'Emergency Stop (Cmd/Ctrl+Shift+Esc)'}
        >
          <OctagonX className="h-3 w-3" />
          {zh ? '紧急停止' : 'Stop'}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleResume()}
          className="inline-flex items-center gap-1 rounded-full bg-soft px-2.5 py-1 text-[11px] font-medium text-primary transition hover:bg-subtle"
        >
          <Play className="h-3 w-3" />
          {zh ? '解除急停' : 'Resume'}
        </button>
      )}
    </div>
  )
}
