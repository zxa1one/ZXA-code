import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowUp, FileText, LoaderCircle, Paperclip, X } from 'lucide-react'
import { useI18n } from '../i18n/useI18n'
import { cn } from '../lib/cn'
import { formatFileSize } from '../lib/format'
import { useAppStore } from '../store/useAppStore'
import { ModelPicker } from './composer/ModelPicker'
import { PermissionPicker } from './composer/PermissionPicker'
import { PixelDino } from './PixelDino'

interface PendingAttachment {
  id: string
  name: string
  size: number
  uri: string
}

const MAX_FILES = 4
const MAX_FILE_BYTES = 10 * 1024 * 1024

export function Composer() {
  const { t } = useI18n()
  const [value, setValue] = useState('')
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const sendMessage = useAppStore((state) => state.sendMessage)
  const engineStatus = useAppStore((state) => state.engineStatus)
  const selectedModelId = useAppStore((state) => state.selectedModelId)
  const selectedProjectId = useAppStore((state) => state.selectedProjectId)
  const activeSessionId = useAppStore((state) => state.activeSessionId)
  const showChatDino = useAppStore((state) => state.preferences.showChatDino)
  const isStreaming = useAppStore((state) => {
    if (!state.activeSessionId) return false
    return (
      state.sessions.find((session) => session.id === state.activeSessionId)?.busy ?? false
    )
  })

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = '0px'
    textarea.style.height = `${Math.min(Math.max(textarea.scrollHeight, 62), 200)}px`
  }, [value])

  const submit = () => {
    const trimmed = value.trim()
    if (!trimmed || isStreaming) return
    if (engineStatus !== 'online' || !selectedModelId || !selectedProjectId) return
    setValue('')
    setAttachments([])
    void sendMessage(
      trimmed,
      attachments.map((attachment) => ({
        name: attachment.name,
        uri: attachment.uri,
      })),
    )
    window.requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length) return
    const selected = Array.from(files)
      .filter((file) => file.size <= MAX_FILE_BYTES)
      .slice(0, Math.max(0, MAX_FILES - attachments.length))

    const next = await Promise.all(
      selected.map(
        (file) =>
          new Promise<PendingAttachment>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () =>
              resolve({
                id: `${file.name}-${file.lastModified}-${Math.random().toString(36).slice(2, 6)}`,
                name: file.name,
                size: file.size,
                uri: typeof reader.result === 'string' ? reader.result : '',
              })
            reader.onerror = () => reject(reader.error)
            reader.readAsDataURL(file)
          }),
      ),
    )

    setAttachments((current) => [...current, ...next.filter((file) => file.uri)])
  }

  const canSend =
    value.trim().length > 0 &&
    !isStreaming &&
    engineStatus === 'online' &&
    Boolean(selectedModelId) &&
    Boolean(selectedProjectId)

  return (
    <form
      className="relative"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <AnimatePresence>
        {showChatDino && !activeSessionId && (
          <motion.div
            initial={{ opacity: 0, y: 7 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 9 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="absolute bottom-full right-7 z-20 mb-[-1px] origin-bottom"
          >
            <motion.div
              whileHover={{ y: -4 }}
              transition={{ type: 'spring', stiffness: 500, damping: 28 }}
              className="cursor-default"
            >
              <PixelDino className="h-[52px] w-auto" />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <div
        className={cn(
          'composer-inset group/composer rounded-[var(--radius-composer)] border border-line-strong bg-surface',
          'transition-colors duration-200 focus-within:border-line-focus',
        )}
      >
        <div className="px-1">
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.metaKey &&
                !event.ctrlKey &&
                !event.altKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault()
                submit()
              }
            }}
            rows={2}
            placeholder={t('composer.placeholder')}
            aria-label={t('composer.describeAria')}
            className="block max-h-[200px] min-h-[62px] w-full resize-none bg-transparent px-3 pb-1 pt-3.5 text-[14px] leading-6 text-primary outline-none placeholder:text-placeholder"
          />
        </div>

        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-3 pb-1.5 pt-0.5">
            {attachments.map((attachment) => (
              <span
                key={attachment.id}
                className="flex h-7 max-w-[220px] items-center gap-1.5 rounded-[6px] border border-line bg-elevated pl-2 pr-1 text-[12.5px] text-secondary"
              >
                <FileText size={11.5} strokeWidth={1.7} className="shrink-0 text-muted-fg" />
                <span className="truncate">{attachment.name}</span>
                <span className="shrink-0 font-mono text-[12.5px] text-muted-fg">
                  {formatFileSize(attachment.size)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((current) =>
                      current.filter((item) => item.id !== attachment.id),
                    )
                  }
                  aria-label={t('composer.removeAttachment', { name: attachment.name })}
                  className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] text-muted-fg hover:bg-hover hover:text-primary"
                >
                  <X size={10.5} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
          <div className="flex min-w-0 items-center gap-0.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              accept="image/*,.pdf,.txt,.md,.ts,.tsx,.js,.jsx,.json,.css,.html,.py,.go,.rs,.java,.sh"
              onChange={(event) => {
                void handleFiles(event.target.files)
                event.currentTarget.value = ''
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label={t('composer.addAttachment')}
              title={t('composer.attachmentHint', { max: MAX_FILES })}
              className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-control)] text-secondary transition-colors hover:bg-hover hover:text-primary"
            >
              <Paperclip size={14} strokeWidth={1.7} />
            </button>

            <span className="mx-1.5 h-3.5 w-px bg-line" />

            <ModelPicker />
            <PermissionPicker />
          </div>

          <button
            type="submit"
            disabled={!canSend}
            aria-label={
              isStreaming
                ? t('composer.generating')
                : engineStatus !== 'online'
                  ? t('composer.engineOffline')
                  : t('composer.send')
            }
            title={
              isStreaming
                ? t('composer.generating')
                : engineStatus !== 'online'
                  ? t('composer.engineOfflineHint')
                  : t('composer.send')
            }
            className={cn(
              'flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[var(--radius-control)] transition-all duration-150',
              canSend
                ? 'bg-accent-primary text-[var(--text-on-accent)] hover:opacity-90 active:scale-[0.94]'
                : 'cursor-not-allowed border border-line bg-elevated text-muted-fg',
            )}
          >
            {isStreaming ? (
              <LoaderCircle size={14} strokeWidth={2} className="animate-spin" />
            ) : (
              <ArrowUp size={15} strokeWidth={2.2} />
            )}
          </button>
        </div>
      </div>
    </form>
  )
}