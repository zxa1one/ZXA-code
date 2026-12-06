import { useState } from 'react'
import { FileJson, Plus, RefreshCw, Terminal, Trash2, Workflow } from 'lucide-react'
import type { HookEntry, HookEvent } from '../../../../electron/engine/ecosystem/types'
import { useI18n } from '../../../i18n/useI18n'
import { cn } from '../../../lib/cn'
import { getEngine } from '../../../services/zEngine'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Switch } from '../../ui/Controls'
import { MotionButton } from '../../ui/MotionButton'
import { SettingsCard, SettingsRow } from '../SettingsUI'
import { actionClass, ExtensionDialog, ExtensionError, ExtensionField, ExtensionForm, fieldClass, iconClass, primaryClass, useExtensionPanel } from './ExtensionUI'

const hooks = () => getEngine().ecosystem.hooks
const loadHooks = () => hooks().list()
const events: HookEvent[] = ['post_edit', 'pre_command', 'turn_finish']
const templates = {
  format: { event: 'post_edit', command: './node_modules/.bin/prettier --write "$ZCODE_FILE_PATH"' },
  notify: { event: 'turn_finish', command: `osascript -e 'display notification "Z Engine finished a turn" with title "ZXA code"'` },
} satisfies Record<string, { event: HookEvent; command: string }>

function HookForm({ initial, onClose }: { initial: { event: HookEvent; command: string }; onClose: () => void }) {
  const { t } = useI18n()
  const [event, setEvent] = useState(initial.event)
  const [command, setCommand] = useState(initial.command)
  const [timeout, setTimeoutValue] = useState('')
  return (
    <ExtensionForm submitLabel={t('common.save')} onClose={onClose}
      onSubmit={() => hooks().save(event, { command, enabled: true, timeoutMs: timeout ? Number(timeout) : undefined })}>
      <ExtensionField label={t('settings.hooks.event')}>
        <select className={fieldClass} value={event} onChange={(change) => setEvent(change.target.value as HookEvent)}>
          {events.map((item) => <option value={item} key={item}>{t(`settings.hooks.event.${item}`)}</option>)}
        </select>
      </ExtensionField>
      <p className="text-[12px] leading-5 text-muted-fg">{t(`settings.hooks.help.${event}`)}</p>
      <ExtensionField label={t('settings.mcp.command')}>
        <textarea className={cn(fieldClass, 'font-mono')} rows={4} required spellCheck={false}
          value={command} onChange={(change) => setCommand(change.target.value)} />
      </ExtensionField>
      <ExtensionField label={t('settings.hooks.timeout')}>
        <input className={fieldClass} type="number" min={1} max={600000} step={1} placeholder="15000" value={timeout}
          onChange={(change) => setTimeoutValue(change.target.value)} />
      </ExtensionField>
    </ExtensionForm>
  )
}

export function HooksPanel() {
  const { t, language } = useI18n()
  const { data, error, loading, working, refresh, run } = useExtensionPanel('hooks', loadHooks)
  const [form, setForm] = useState<{ event: HookEvent; command: string }>()
  const [remove, setRemove] = useState<{ event: HookEvent; hook: HookEntry }>()
  const closeForm = () => setForm(undefined)
  const closeRemove = () => setRemove(undefined)
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'medium' })

  return (
    <div className="space-y-3">
      <SettingsCard icon={Workflow} title={t('settings.hooks.tab')} description={t('settings.hooks.description')}>
        <SettingsRow title={t('settings.hooks.toggle')} description={t('settings.hooks.plan')}>
          <Switch checked={Boolean(data?.config.enabled)} disabled={working || !data || Boolean(data.error)}
            onChange={(value) => void run(() => hooks().setEnabled(value))} label={t('settings.hooks.toggle')} />
        </SettingsRow>
        <div className="space-y-3 border-t border-line p-4">
          <div className="flex flex-wrap items-center gap-2">
            <MotionButton type="button" className={primaryClass} disabled={Boolean(data?.error)}
              onClick={() => setForm({ event: 'post_edit', command: '' })}><Plus size={14} />{t('settings.hooks.add')}</MotionButton>
            <MotionButton type="button" className={actionClass} onClick={() => void run(() => hooks().openConfig())}><FileJson size={14} />{t('settings.hooks.openConfig')}</MotionButton>
            <MotionButton type="button" className={iconClass} onClick={() => void refresh()} title={t('settings.extensions.refresh')} aria-label={t('settings.extensions.refresh')}><RefreshCw size={14} /></MotionButton>
          </div>
          <ExtensionError>{error || data?.error}</ExtensionError>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[12.5px] text-muted-fg">{t('settings.mcp.presets')}</span>
            <MotionButton type="button" className={cn(actionClass, 'h-7 rounded-full text-[12px]')}
              disabled={Boolean(data?.error)} onClick={() => setForm(templates.format)}>{t('settings.hooks.templateFormat')}</MotionButton>
            {window.zcode?.platform === 'darwin' && (
              <MotionButton type="button" className={cn(actionClass, 'h-7 rounded-full text-[12px]')}
                disabled={Boolean(data?.error)} onClick={() => setForm(templates.notify)}>{t('settings.hooks.templateNotify')}</MotionButton>
            )}
          </div>
          {loading && <p role="status" className="text-[13px] text-muted-fg">{t('settings.extensions.loading')}</p>}
          {data && !data.error && events.map((event) => (
            <section key={event} className="overflow-hidden rounded-[var(--radius-control)] border border-line bg-elevated">
              <h3 className="border-b border-line bg-muted px-3 py-1.5 text-[13px] font-medium text-primary">{t(`settings.hooks.event.${event}`)}</h3>
              <ul className="divide-y divide-line">
                {data.config.hooks[event]?.map((hook) => (
                  <li key={hook.id} className="flex min-w-0 items-center gap-2 px-3 py-2">
                    <Terminal size={13} className="shrink-0 text-muted-fg" />
                    <code className="min-w-0 flex-1 truncate text-[12.5px] text-secondary" title={hook.command}>{hook.command}</code>
                    <Switch checked={hook.enabled} disabled={working}
                      label={t('settings.hooks.toggleCommand', { command: hook.command })}
                      onChange={(enabled) => void run(() => hooks().setHookEnabled(event, hook.id, enabled))} />
                    <MotionButton type="button" className={iconClass} title={t('settings.extensions.remove')}
                      aria-label={t('settings.hooks.removeCommand', { command: hook.command })} disabled={working}
                      onClick={() => setRemove({ event, hook })}><Trash2 size={14} /></MotionButton>
                  </li>
                ))}
                {!data.config.hooks[event]?.length && <li className="px-3 py-2 text-[12px] text-muted-fg">{t('settings.hooks.empty')}</li>}
              </ul>
            </section>
          ))}
        </div>
      </SettingsCard>
      {Boolean(data?.recent.length) && (
        <SettingsCard title={t('settings.hooks.recent')}>
          <ul className="max-h-72 divide-y divide-line overflow-y-auto">
            {data?.recent.map((log, index) => (
              <li key={`${log.time}-${log.hookId}-${index}`} className="px-4 py-2">
                <div className="flex flex-wrap items-center gap-x-2 text-[12px]">
                  <span className="font-medium text-primary">{t(`settings.hooks.event.${log.event}`)}</span>
                  <span className={log.status === 'passed' ? 'text-muted-fg' : 'text-warning'}>{t(`settings.hooks.status.${log.status}`)}</span>
                  <time dateTime={log.time} className="ml-auto text-muted-fg">{date.format(new Date(log.time))}</time>
                </div>
                {log.stderr && <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px] text-secondary">{log.stderr}</pre>}
              </li>
            ))}
          </ul>
        </SettingsCard>
      )}
      <ExtensionDialog title={t('settings.hooks.add')} open={Boolean(form)} onClose={closeForm}>
        {form && <HookForm initial={form} onClose={() => { closeForm(); void refresh() }} />}
      </ExtensionDialog>
      <ConfirmDialog open={Boolean(remove)} danger title={t('settings.extensions.remove')} description={remove?.hook.command ?? ''}
        confirmLabel={t('settings.extensions.remove')} onCancel={closeRemove}
        onConfirm={() => { if (remove) void run(() => hooks().remove(remove.event, remove.hook.id)); closeRemove() }} />
    </div>
  )
}
