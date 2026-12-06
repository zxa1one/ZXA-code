import { useId, useRef, useState } from 'react'
import { Clipboard, FileCode2, Paperclip, Sparkles, X } from 'lucide-react'
import type { PastedText } from '../../../electron/engine/contracts'
import type { SkillSelection } from '../../../electron/engine/ecosystem/types'
import { lineCount } from '../../../electron/engine/composer'
import { useI18n } from '../../i18n/useI18n'
import { fileName } from '../../lib/composer'
import { cn } from '../../lib/cn'
import { MotionButton } from '../ui/MotionButton'
import { Popover } from '../ui/Popover'

const pill = 'flex min-w-0 max-w-[240px] items-center rounded-full border border-line-strong bg-[var(--chat-pill-surface)] text-[12px] text-secondary'
const removeButton = 'mr-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-fg hover:bg-hover hover:text-primary'

function PastePill({ paste, onChange, onRemove }: {
  paste: PastedText
  onChange?: (text: string) => void
  onRemove?: () => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(paste.text)
  const button = useRef<HTMLButtonElement>(null)
  const previewId = useId()
  const lines = lineCount(paste.text)
  const label = lines === 1 ? t('composer.pasteSingle') : t('composer.paste', { count: lines })

  const close = () => {
    setOpen(false)
    button.current?.focus()
  }

  return (
    <span className={cn(pill, 'relative')}>
      <MotionButton
        ref={button} type="button" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => { setText(paste.text); setOpen(true) }}
        className="flex h-6 min-w-0 items-center gap-1.5 rounded-full px-2.5 hover:bg-hover hover:text-primary"
      >
        <Clipboard size={12} aria-hidden="true" />
        <span className="truncate">{label}</span>
      </MotionButton>
      {onRemove && (
        <MotionButton type="button" aria-label={t('composer.removePaste')} onClick={onRemove} className={removeButton}>
          <X size={11} />
        </MotionButton>
      )}
      <Popover open={open} onClose={close} side={onChange ? 'top' : 'bottom'} padded={false}
        className="w-[min(520px,calc(100vw-20px))] p-3">
        <div role="dialog" aria-modal="false" aria-labelledby={previewId}>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span id={previewId} className="text-[13px] font-medium text-primary">{label}</span>
            <MotionButton type="button" onClick={close} aria-label={t('app.close')} className={removeButton}>
              <X size={12} />
            </MotionButton>
          </div>
          {onChange ? (
            <>
              <textarea
                autoFocus aria-label={t('composer.editPaste')} value={text}
                onChange={(event) => setText(event.target.value)}
                className="block h-[min(240px,45vh)] w-full resize-y rounded-lg border border-line-strong bg-muted p-2.5 font-mono text-[12px] leading-[1.6] text-primary outline-none focus:border-line-focus"
              />
              <div className="mt-2 flex justify-end gap-2">
                <MotionButton type="button" onClick={close} className="rounded-md px-2.5 py-1 text-[12px] text-secondary hover:bg-hover">{t('common.cancel')}</MotionButton>
                <MotionButton type="button" onClick={() => { onChange(text); close() }} className="rounded-md bg-primary px-2.5 py-1 text-[12px] text-canvas">{t('common.save')}</MotionButton>
              </div>
            </>
          ) : (
            <pre tabIndex={0} className="max-h-[min(320px,55vh)] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-2.5 font-mono text-[12px] leading-[1.6] text-primary">{paste.text}</pre>
          )}
        </div>
      </Popover>
    </span>
  )
}

export function PromptPills({
  pastes = [], references = [], attachments = [], skills = [], onChangePaste, onRemovePaste, onRemoveReference, onRemoveAttachment, onRemoveSkill, className,
}: {
  pastes?: PastedText[]
  references?: string[]
  attachments?: string[]
  skills?: SkillSelection[]
  onRemoveSkill?: (id: string) => void
  onChangePaste?: (id: string, text: string) => void
  onRemovePaste?: (id: string) => void
  onRemoveReference?: (path: string) => void
  onRemoveAttachment?: (index: number) => void
  className?: string
}) {
  const { t } = useI18n()
  if (!pastes.length && !references.length && !attachments.length && !skills.length) return null
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {skills.map(({ id, name }) => (
        <span key={id} className={pill} title={name}>
          <Sparkles size={12} className="ml-2.5 shrink-0 text-muted-fg" aria-hidden="true" />
          <span className="min-w-0 truncate py-0.5 pl-1.5 pr-2">/ {name}</span>
          {onRemoveSkill && (
            <MotionButton type="button" className={removeButton} onClick={() => onRemoveSkill(id)}
              aria-label={t('composer.removeSkill', { name })}><X size={11} /></MotionButton>
          )}
        </span>
      ))}
      {references.map((reference) => (
        <span key={reference} className={pill} title={reference}>
          <FileCode2 size={12} className="ml-2.5 shrink-0 text-muted-fg" aria-hidden="true" />
          <span className="min-w-0 truncate py-0.5 pl-1.5 pr-2">@ {fileName(reference)}</span>
          {onRemoveReference && (
            <MotionButton type="button" className={removeButton} onClick={() => onRemoveReference(reference)}
              aria-label={t('composer.removeAttachment', { name: reference })}><X size={11} /></MotionButton>
          )}
        </span>
      ))}
      {pastes.map((paste) => (
        <PastePill key={paste.id} paste={paste}
          onChange={onChangePaste ? (text) => onChangePaste(paste.id, text) : undefined}
          onRemove={onRemovePaste ? () => onRemovePaste(paste.id) : undefined}
        />
      ))}
      {attachments.map((name, index) => (
        <span key={`${name}-${index}`} className={pill} title={name}>
          <Paperclip size={12} className="ml-2.5 shrink-0 text-muted-fg" aria-hidden="true" />
          <span className="min-w-0 truncate py-0.5 pl-1.5 pr-2">{name}</span>
          {onRemoveAttachment && (
            <MotionButton type="button" className={removeButton} onClick={() => onRemoveAttachment(index)}
              aria-label={t('composer.removeAttachment', { name })}><X size={11} /></MotionButton>
          )}
        </span>
      ))}
    </div>
  )
}
