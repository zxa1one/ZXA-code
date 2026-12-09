import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowUp, Check, MessageSquareQuote, Paperclip, Square, X } from 'lucide-react'
import type { AttachedFile } from '../../electron/engine/contracts'
import { MAX_SELECTED_SKILLS } from '../../electron/engine/ecosystem/types'
import type { SkillSelection } from '../../electron/engine/ecosystem/types'
import { fileMention, isLongPaste, MAX_FILE_REFERENCES, movePasteOffsets, skillMention, textChange } from '../../electron/engine/composer'
import { useI18n } from '../i18n/useI18n'
import { cn } from '../lib/cn'
import { composerKey, emptyDraft, hasDraftContent } from '../lib/composer'
import { pressSpring } from '../lib/motion'
import { modelSupportsThinking, useAppStore } from '../store/useAppStore'
import { PromptPills } from './chat/PromptPills'
import { FileSuggestions, useFileSuggestions } from './composer/FileSuggestions'
import { MessageQueue } from './composer/MessageQueue'
import { ModelPicker } from './composer/ModelPicker'
import { PermissionPicker } from './composer/PermissionPicker'
import { SkillSuggestions, useSkillSuggestions } from './composer/SkillSuggestions'
import { PixelDino } from './PixelDino'
import { MotionButton } from './ui/MotionButton'
import { ThinkingSlider } from './ui/ThinkingSlider'

const MAX_FILES = 4
const MAX_FILE_BYTES = 10 * 1024 * 1024

function readAttachment(file: File) {
  return new Promise<AttachedFile>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ name: file.name, uri: String(reader.result ?? '') })
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export function Composer() {
  const selectedModel = useAppStore((state) => state.models.find((item) => item.id === state.selectedModelId))
  const selectedThinkingLevel = useAppStore((state) => state.selectedThinkingLevel)
  const setSelectedThinkingLevel = useAppStore((state) => state.setSelectedThinkingLevel)
  const thinkingSupported = modelSupportsThinking(selectedModel)
  const { language, t } = useI18n()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const listId = useId()
  const [mention, setMention] = useState<(NonNullable<ReturnType<typeof fileMention>> & { type: 'file' | 'skill' }) | null>(null)
  const [highlight, setHighlight] = useState(0)
  const caretAfterUpdate = useRef<number | undefined>(undefined)
  const [reading, setReading] = useState(false)
  const [quotedText, setQuotedText] = useState<string | null>(null)

  const sessionId = useAppStore((state) => state.activeSessionId)
  const key = useAppStore((state) => composerKey(state.activeSessionId, state.selectedProjectId))
  const draft = useAppStore((state) => state.drafts[key] ?? emptyDraft)
  const editing = useAppStore((state) => state.draftEdits[key])
  const directory = useAppStore((state) => state.activeSessionId
    ? state.sessions.find((session) => session.id === state.activeSessionId)?.directory
    : state.projects.find((project) => project.id === state.selectedProjectId)?.path)
  const streaming = useAppStore((state) => state.sessions.some(({ id, busy }) => id === state.activeSessionId && busy))
  const creating = useAppStore((state) => Boolean(state.creationKey))
  const online = useAppStore((state) => state.engineStatus === 'online')
  const hasModel = useAppStore((state) => Boolean(state.selectedModelId))
  const showChatDino = useAppStore((state) => state.preferences.showChatDino)
  const updateDraft = useAppStore((state) => state.updateDraft)
  const submitDraft = useAppStore((state) => state.submitDraft)
  const cancelEdit = useAppStore((state) => state.cancelDraftEdit)
  const abort = useAppStore((state) => state.abortGeneration)

  const fileSuggestions = useFileSuggestions(directory, mention?.type === 'file' ? mention.query : undefined)
  const skillSuggestions = useSkillSuggestions(directory, mention?.type === 'skill' ? mention.query : undefined)
  const options = mention?.type === 'skill' ? skillSuggestions.skills : fileSuggestions.files
  const loading = mention?.type === 'skill' ? skillSuggestions.loading : fileSuggestions.loading
  const selection = Math.min(highlight, Math.max(0, options.length - 1))
  const canSubmit = (hasDraftContent(draft) || Boolean(quotedText?.trim())) && !reading && !(!sessionId && creating) &&
    (Boolean(editing?.queueId) || Boolean(online && directory && hasModel))
  const submitLabel = editing?.queueId ? t('composer.saveQueued')
    : streaming ? t('composer.queueSend') : online ? t('composer.send') : t('composer.engineOffline')

  useLayoutEffect(() => {
    const field = textarea.current
    if (!field) return
    field.style.height = '0px'
    field.style.height = `${Math.min(Math.max(field.scrollHeight, 52), 180)}px`
    if (caretAfterUpdate.current !== undefined) {
      field.focus()
      field.setSelectionRange(caretAfterUpdate.current, caretAfterUpdate.current)
      caretAfterUpdate.current = undefined
    }
  }, [draft.text, draft.pastes, draft.references, draft.skills])

  useEffect(() => {
    setMention(null)
    setQuotedText(null)
    if (editing) textarea.current?.focus()
  }, [key, editing])

  useEffect(() => {
    const onQuote = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string }>).detail
      const text = detail?.text?.trim()
      if (!text) return
      setQuotedText(text)
      window.requestAnimationFrame(() => textarea.current?.focus())
    }
    const onDropFiles = (event: Event) => {
      const detail = (event as CustomEvent<{ files?: FileList | File[] }>).detail
      if (detail?.files?.length) void addFiles(detail.files)
    }
    window.addEventListener('zcode:composer-quote', onQuote)
    window.addEventListener('zcode:composer-files', onDropFiles)
    return () => {
      window.removeEventListener('zcode:composer-quote', onQuote)
      window.removeEventListener('zcode:composer-files', onDropFiles)
    }
  })

  useEffect(() => {
    if (!streaming) return
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || composing.current || document.querySelector('[role="dialog"]')) return
      if (event.key !== 'Escape' && !((event.metaKey || event.ctrlKey) && event.key === '.')) return
      event.preventDefault()
      void abort()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [abort, streaming])

  const refreshMention = (value: string, start: number, end: number) => {
    const valid = !composing.current && start === end
    const file = valid && fileMention(value, start)
    const skill = valid && !file && skillMention(value, start)
    const next = file ? { ...file, type: 'file' as const } : skill ? { ...skill, type: 'skill' as const } : null
    if (next?.query !== mention?.query || next?.start !== mention?.start || next?.type !== mention?.type) setHighlight(0)
    setMention(next)
  }

  const choose = (option: string | SkillSelection) => {
    if (!mention) return
    const { start, end } = mention
    if (typeof option === 'string') {
      if (!draft.references.includes(option) && draft.references.length >= MAX_FILE_REFERENCES) {
        useAppStore.setState({ lastError: t('composer.referenceLimit', { count: MAX_FILE_REFERENCES }) })
        return
      }
    } else if (!draft.skills.some(({ name }) => name === option.name) && draft.skills.length >= MAX_SELECTED_SKILLS) {
      useAppStore.setState({ lastError: t('composer.skillLimit', { count: MAX_SELECTED_SKILLS }) })
      return
    }
    caretAfterUpdate.current = start
    updateDraft(key, (current) => ({
      ...current,
      text: current.text.slice(0, start) + current.text.slice(end),
      pastes: movePasteOffsets(current.pastes, start, end, 0),
      ...(typeof option === 'string'
        ? { references: [...new Set([...current.references, option])] }
        : { skills: [...current.skills.filter(({ name }) => name !== option.name), { id: option.id, name: option.name }] }),
    }))
    setMention(null)
  }

  const submit = () => {
    if (!canSubmit || composing.current) return
    setMention(null)
    if (quotedText?.trim()) {
      const quoteBlock = quotedText
        .trim()
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
      const prefix = `${quoteBlock}\n\n`
      updateDraft(key, (current) => ({
        ...current,
        text: `${prefix}${current.text}`,
        pastes: movePasteOffsets(current.pastes, 0, 0, prefix.length),
      }))
      setQuotedText(null)
    }
    submitDraft(key)
    window.requestAnimationFrame(() => textarea.current?.focus())
  }

  const addFiles = async (files: FileList | File[] | null) => {
    if (!files?.length) return
    const list = Array.from(files)
    const remaining = Math.max(0, MAX_FILES - draft.files.length)
    if (!remaining) {
      useAppStore.setState({ lastError: t('composer.attachmentHint', { max: MAX_FILES }) })
      return
    }
    const oversized = list.some((file) => file.size > MAX_FILE_BYTES)
    const selected = list.filter((file) => file.size <= MAX_FILE_BYTES).slice(0, remaining)
    if (!selected.length) {
      if (oversized) useAppStore.setState({ lastError: t('composer.attachmentFailed') })
      return
    }
    setReading(true)
    try {
      const next = await Promise.all(selected.map(readAttachment))
      updateDraft(key, (current) => ({ ...current, files: [...current.files, ...next].slice(0, MAX_FILES) }))
    } catch {
      useAppStore.setState({ lastError: t('composer.attachmentFailed') })
    } finally {
      setReading(false)
    }
  }

  return (
    <form className="relative" onSubmit={(event) => { event.preventDefault(); submit() }}>
      {sessionId && <MessageQueue sessionId={sessionId} busy={streaming} />}
      <AnimatePresence>
        {showChatDino && !sessionId && (
          <motion.div
            initial={{ opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 9 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="absolute bottom-full right-7 z-20 mb-[-1px] origin-bottom"
          >
            <motion.div whileHover={{ y: -4 }} transition={pressSpring} className="cursor-default">
              <PixelDino className="h-[52px] w-auto" />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="composer-inset relative rounded-[var(--radius-composer)] border border-line-strong bg-surface transition-colors duration-200 focus-within:border-line-focus">
        <AnimatePresence>
          {mention?.type === 'file' && (
            <FileSuggestions key="files" id={listId} {...fileSuggestions} hasProject={Boolean(directory)} selected={selection}
              onHighlight={setHighlight} onChoose={choose} />
          )}
          {mention?.type === 'skill' && (
            <SkillSuggestions key="skills" id={listId} {...skillSuggestions} selected={selection}
              onHighlight={setHighlight} onChoose={choose} />
          )}
        </AnimatePresence>
        {editing && (
          <div className="flex items-center justify-between gap-2 px-3.5 pt-2 text-[12px] text-muted-fg">
            <span>{t(editing.queueId ? 'composer.editingQueue' : 'composer.editingMessage')}</span>
            <MotionButton type="button" onClick={() => cancelEdit(key)} className="rounded-md px-1.5 py-0.5 hover:bg-hover hover:text-primary">
              {t('composer.cancelEdit')}
            </MotionButton>
          </div>
        )}
        {quotedText && (
          <div className="mx-3 mt-2.5 flex items-start gap-2 rounded-[8px] border border-line-strong bg-elevated/90 px-2.5 py-2 text-[12.5px] leading-5 text-secondary">
            <MessageSquareQuote size={13.5} className="mt-0.5 shrink-0 text-accent-primary" />
            <p className="line-clamp-3 min-w-0 flex-1 whitespace-pre-wrap break-words text-[12.5px] text-secondary">
              {quotedText}
            </p>
            <MotionButton
              type="button"
              onClick={() => setQuotedText(null)}
              aria-label="Remove quote"
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted-fg hover:bg-hover hover:text-primary"
            >
              <X size={12} />
            </MotionButton>
          </div>
        )}
        <PromptPills pastes={draft.pastes} references={draft.references} skills={draft.skills} attachments={draft.files.map(({ name }) => name)}
          className="px-3.5 pt-2.5"
          onChangePaste={(id, text) => updateDraft(key, (current) => ({
            ...current, pastes: current.pastes.map((paste) => paste.id === id ? { ...paste, text } : paste),
          }))}
          onRemovePaste={(id) => updateDraft(key, (current) => ({ ...current, pastes: current.pastes.filter((paste) => paste.id !== id) }))}
          onRemoveReference={(path) => updateDraft(key, (current) => ({ ...current, references: current.references.filter((file) => file !== path) }))}
          onRemoveSkill={(id) => updateDraft(key, (current) => ({ ...current, skills: current.skills.filter((skill) => skill.id !== id) }))}
          onRemoveAttachment={(index) => updateDraft(key, (current) => ({ ...current, files: current.files.filter((_, i) => index !== i) }))}
        />
        <textarea
          ref={textarea} value={draft.text} rows={2}
          placeholder={t('composer.placeholder')} aria-label={t('composer.describeAria')}
          aria-autocomplete="list" aria-controls={mention ? listId : undefined}
          aria-activedescendant={mention && options.length ? `${listId}-${selection}` : undefined}
          onBlur={() => setMention(null)}
          onCompositionStart={() => { composing.current = true; setMention(null) }}
          onCompositionEnd={(event) => {
            composing.current = false
            const field = event.currentTarget
            refreshMention(field.value, field.selectionStart, field.selectionEnd)
          }}
          onSelect={(event) => {
            const field = event.currentTarget
            if (caretAfterUpdate.current === undefined) refreshMention(field.value, field.selectionStart, field.selectionEnd)
          }}
          onChange={(event) => {
            const field = event.currentTarget
            const { value, selectionStart, selectionEnd } = field
            const data = (event.nativeEvent as InputEvent).data
            updateDraft(key, (current) => {
              const change = textChange(current.text, value, selectionStart, data)
              return { ...current, text: value, pastes: movePasteOffsets(current.pastes, change.start, change.end, change.length) }
            })
            refreshMention(value, selectionStart, selectionEnd)
          }}
          onPaste={(event) => {
            const pastedFiles = Array.from(event.clipboardData.files ?? [])
            if (pastedFiles.length) {
              event.preventDefault()
              void addFiles(pastedFiles)
              return
            }
            const text = event.clipboardData.getData('text/plain')
            if (!isLongPaste(text)) return
            event.preventDefault()
            const { selectionStart: start, selectionEnd: end } = event.currentTarget
            caretAfterUpdate.current = start
            const paste = { id: crypto.randomUUID(), offset: start, text }
            updateDraft(key, (current) => ({
              ...current, text: current.text.slice(0, start) + current.text.slice(end),
              pastes: [...movePasteOffsets(current.pastes, start, end, 0), paste],
            }))
            setMention(null)
          }}
          onKeyDown={(event) => {
            if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
            if (mention && event.key === 'Escape') {
              event.preventDefault()
              setMention(null)
              return
            }
            const unmodified = !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
            if (mention && loading && event.key === 'Enter' && unmodified) {
              event.preventDefault()
              return
            }
            if (mention && options.length && unmodified) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                const delta = event.key === 'ArrowDown' ? 1 : -1
                setHighlight((selection + delta + options.length) % options.length)
                return
              }
              if (event.key === 'Enter') {
                event.preventDefault()
                choose(options[selection])
                return
              }
            }
            if (event.key === 'Enter' && unmodified) {
              event.preventDefault()
              submit()
            }
          }}
          className="block max-h-[180px] min-h-[52px] w-full resize-none bg-transparent px-3.5 pb-1 pt-2.5 text-[14px] leading-6 text-primary outline-none placeholder:text-placeholder"
        />

        <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-0.5">
          <div className="flex min-w-0 items-center gap-0.5">
            <input
              ref={fileInput} type="file" multiple className="hidden"
              accept="image/*,.pdf,.docx,.doc,.txt,.md,.ts,.tsx,.js,.jsx,.json,.csv,.css,.html,.py,.go,.rs,.java,.sh"
              onChange={(event) => { void addFiles(event.target.files); event.currentTarget.value = '' }}
            />
            <MotionButton type="button" onClick={() => fileInput.current?.click()} aria-label={t('composer.addAttachment')}
              disabled={draft.files.length >= MAX_FILES || reading}
              title={t('composer.attachmentHint', { max: MAX_FILES })}
              className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-control)] text-secondary transition-colors hover:bg-hover hover:text-primary disabled:opacity-45">
              <Paperclip size={14} strokeWidth={1.7} />
            </MotionButton>
            <span className="mx-1.5 h-3.5 w-px bg-line" />
            <ModelPicker />
            {selectedModel && thinkingSupported && (
              <>
                <span className="mx-1.5 h-3.5 w-px bg-line" />
                <ThinkingSlider
                  compact
                  options={selectedModel.thinkingOptions}
                  value={selectedThinkingLevel}
                  onChange={setSelectedThinkingLevel}
                  label={language === 'zh-CN' ? '思考强度（仅当前对话）' : 'Thinking intensity (this chat)'}
                />
              </>
            )}
            <PermissionPicker />
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <AnimatePresence mode="popLayout" initial={false}>
              {(!streaming || canSubmit) && (
                <motion.div key="send" initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.85 }} transition={pressSpring}>
                  <MotionButton type="submit" disabled={!canSubmit} title={submitLabel} aria-label={submitLabel}
                    className={cn('flex h-[30px] w-[30px] items-center justify-center rounded-[var(--radius-control)] transition-colors',
                      canSubmit && !streaming ? 'bg-accent-primary text-[var(--text-on-accent)] hover:opacity-90'
                        : 'border border-line bg-elevated text-secondary hover:bg-hover disabled:cursor-not-allowed disabled:text-muted-fg')}>
                    {editing?.queueId ? <Check size={15} /> : <ArrowUp size={15} strokeWidth={2.2} />}
                  </MotionButton>
                </motion.div>
              )}
              {streaming && (
                <motion.div key="stop" initial={{ opacity: 0, scale: 0.7, rotate: -12 }} animate={{ opacity: 1, scale: 1, rotate: 0 }}
                  exit={{ opacity: 0, scale: 0.7, rotate: 12 }} transition={pressSpring}>
                  <MotionButton type="button" onClick={() => void abort()}
                    title={t('composer.stopGenerating')} aria-label={t('composer.stopGenerating')}
                    className="flex h-[30px] w-[30px] items-center justify-center rounded-[var(--radius-control)] bg-primary text-canvas hover:opacity-90">
                    <Square size={10} strokeWidth={2} fill="currentColor" />
                  </MotionButton>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </form>
  )
}
