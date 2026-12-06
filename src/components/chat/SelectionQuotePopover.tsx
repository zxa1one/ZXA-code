import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { MessageSquareQuote } from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { floatingSpring } from '../../lib/motion'

interface SelectionState {
  text: string
  x: number
  y: number
}

export function SelectionQuotePopover() {
  const { language } = useI18n()
  const [selection, setSelection] = useState<SelectionState | null>(null)

  useEffect(() => {
    let rafId = 0

    const update = () => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        setSelection(null)
        return
      }
      const text = sel.toString().trim()
      if (!text) {
        setSelection(null)
        return
      }
      const range = sel.getRangeAt(0)
      const ancestor = range.commonAncestorContainer
      const element = ancestor instanceof Element ? ancestor : ancestor.parentElement
      if (!element?.closest('[data-chat-thread]') || element.closest('textarea, input, [contenteditable="true"]')) {
        setSelection(null)
        return
      }
      const rect = range.getBoundingClientRect()
      if (!rect.width && !rect.height) {
        setSelection(null)
        return
      }
      const x = Math.min(Math.max(rect.left + rect.width / 2, 72), window.innerWidth - 72)
      const y = Math.max(rect.top - 10, 62)
      setSelection({ text: text.slice(0, 4000), x, y })
    }

    const schedule = () => {
      window.cancelAnimationFrame(rafId)
      rafId = window.requestAnimationFrame(update)
    }

    const clearOnScroll = () => setSelection(null)

    document.addEventListener('mouseup', schedule)
    document.addEventListener('keyup', schedule)
    document.addEventListener('selectionchange', schedule)
    window.addEventListener('scroll', clearOnScroll, true)
    return () => {
      window.cancelAnimationFrame(rafId)
      document.removeEventListener('mouseup', schedule)
      document.removeEventListener('keyup', schedule)
      document.removeEventListener('selectionchange', schedule)
      window.removeEventListener('scroll', clearOnScroll, true)
    }
  }, [])

  return (
    <AnimatePresence>
      {selection && (
        <motion.div
          initial={{ opacity: 0, y: 4, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 3, scale: 0.96 }}
          transition={floatingSpring}
          style={{ left: selection.x, top: selection.y }}
          className="fixed z-50 -translate-x-1/2 -translate-y-full"
        >
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              window.dispatchEvent(new CustomEvent('zcode:composer-quote', { detail: { text: selection.text } }))
              window.getSelection()?.removeAllRanges()
              setSelection(null)
            }}
            className="flex items-center gap-1.5 rounded-full border border-line-strong bg-elevated px-3 py-1.5 text-[12.5px] font-medium text-primary shadow-lg transition-colors hover:border-line-focus hover:bg-hover"
          >
            <MessageSquareQuote size={13.5} className="text-accent-primary" />
            <span>{language === 'zh-CN' ? '引用提问' : 'Ask about selection'}</span>
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
