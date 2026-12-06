import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, FileJson, Plug, Plus, RefreshCw, Trash2 } from 'lucide-react'
import type { McpServerConfig, McpServerInfo, McpTransport } from '../../../../electron/engine/ecosystem/types'
import { useI18n } from '../../../i18n/useI18n'
import { cn } from '../../../lib/cn'
import { floatingSpring } from '../../../lib/motion'
import { getEngine } from '../../../services/zEngine'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Switch } from '../../ui/Controls'
import { MotionButton } from '../../ui/MotionButton'
import { SettingsCard, SettingsSegment } from '../SettingsUI'
import { actionClass, ExtensionDialog, ExtensionError, ExtensionField, ExtensionForm, fieldClass, iconClass, primaryClass, useExtensionPanel } from './ExtensionUI'

const mcp = () => getEngine().ecosystem.mcp
const loadMcp = () => mcp().list()
const transports: Record<McpTransport, string> = { stdio: 'stdio', http: 'HTTP', sse: 'SSE' }
const marker: Record<McpServerInfo['status'], string> = {
  online: 'bg-emerald-500', connecting: 'animate-pulse bg-amber-500 motion-reduce:animate-none',
  error: 'bg-[var(--danger)]', disabled: 'bg-ghost',
}

const presets = {
  Playwright: { name: 'playwright', type: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'] },
  Fetch: { name: 'fetch', type: 'stdio', command: 'uvx', args: ['mcp-server-fetch'] },
  Context7: { name: 'context7', type: 'http', url: 'https://mcp.context7.com/mcp', headers: {} },
  GitHub: { name: 'github', type: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ${env:GITHUB_PAT}' } },
} satisfies Record<string, { name: string } & (Omit<Extract<McpServerConfig, { type: 'stdio' }>, 'enabled'> | Omit<Extract<McpServerConfig, { type: 'http' | 'sse' }>, 'enabled'>)>

function ServerForm({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const [tab, setTab] = useState<'form' | 'json'>('form')
  const [name, setName] = useState('')
  const [type, setType] = useState<McpTransport>('stdio')
  const [command, setCommand] = useState('')
  const [args, setArgs] = useState('')
  const [environment, setEnvironment] = useState('')
  const [url, setUrl] = useState('')
  const [headers, setHeaders] = useState('')
  const [json, setJson] = useState('')

  function applyPreset(preset: typeof presets[keyof typeof presets]) {
    setName(preset.name)
    setType(preset.type)
    if (preset.type === 'stdio') {
      setCommand(preset.command)
      setArgs(JSON.stringify(preset.args))
      setEnvironment('')
    } else {
      setUrl(preset.url)
      setHeaders(Object.keys(preset.headers).length ? JSON.stringify(preset.headers, null, 2) : '')
    }
  }

  async function submit() {
    if (tab === 'json') return mcp().importJson(json)
    if (!name.trim() || !(type === 'stdio' ? command.trim() : url.trim())) throw new Error(t('settings.mcp.invalid'))
    const optionalJSON = (value: string, field: string) => {
      try { return value.trim() ? JSON.parse(value) : undefined }
      catch { throw new Error(t('settings.mcp.invalidJSON', { field })) }
    }
    const config: McpServerConfig = type === 'stdio' ? {
      type, enabled: true, command: command.trim(),
      args: optionalJSON(args, t('settings.mcp.args')),
      env: optionalJSON(environment, t('settings.mcp.env')),
    } : {
      type, enabled: true, url: url.trim(), headers: optionalJSON(headers, t('settings.mcp.headers')),
    }
    return mcp().save(name.trim(), config)
  }

  return (
    <div className="space-y-3">
      <SettingsSegment<'form' | 'json'> className="w-fit" value={tab} onChange={setTab} layoutId="mcp-add-segment"
        options={[{ value: 'form', label: t('settings.mcp.form') }, { value: 'json', label: t('settings.mcp.import') }]} />
      <ExtensionForm submitLabel={t(tab === 'json' ? 'settings.mcp.importAction' : 'common.save')} onSubmit={submit} onClose={onClose}>
        {tab === 'form' ? (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[12px] text-muted-fg">{t('settings.mcp.presets')}</span>
              {Object.entries(presets).map(([label, preset]) => (
                <MotionButton key={label} type="button" className={cn(actionClass, 'h-6 rounded-full px-2 text-[12px]')}
                  onClick={() => applyPreset(preset)}>{label}</MotionButton>
              ))}
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_100px] gap-2">
              <ExtensionField label={t('settings.mcp.name')}>
                <input className={fieldClass} value={name} onChange={(event) => setName(event.target.value)} required maxLength={128} />
              </ExtensionField>
              <ExtensionField label={t('settings.mcp.type')}>
                <select className={fieldClass} value={type} onChange={(event) => setType(event.target.value as McpTransport)}>
                  {Object.entries(transports).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </ExtensionField>
            </div>
            {type === 'stdio' ? (
              <>
                <ExtensionField label={t('settings.mcp.command')}>
                  <input className={cn(fieldClass, 'font-mono')} value={command} onChange={(event) => setCommand(event.target.value)} placeholder="npx" required />
                </ExtensionField>
                <ExtensionField label={t('settings.mcp.args')}>
                  <input className={cn(fieldClass, 'font-mono')} value={args} onChange={(event) => setArgs(event.target.value)} placeholder='["-y", "@playwright/mcp@latest"]' />
                </ExtensionField>
                <ExtensionField label={t('settings.mcp.env')}>
                  <textarea className={cn(fieldClass, 'font-mono')} rows={2} value={environment} onChange={(event) => setEnvironment(event.target.value)} placeholder="{}" spellCheck={false} />
                </ExtensionField>
              </>
            ) : (
              <>
                <ExtensionField label="URL">
                  <input className={cn(fieldClass, 'font-mono')} value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/mcp" required />
                </ExtensionField>
                <ExtensionField label={t('settings.mcp.headers')}>
                  <textarea className={cn(fieldClass, 'font-mono')} rows={3} value={headers} onChange={(event) => setHeaders(event.target.value)} placeholder="{}" spellCheck={false} />
                </ExtensionField>
              </>
            )}
          </>
        ) : (
          <ExtensionField label={t('settings.mcp.importHelp')}>
            <textarea className={cn(fieldClass, 'font-mono')} rows={10} value={json} onChange={(event) => setJson(event.target.value)}
              placeholder={'{\n  "mcpServers": {}\n}'} required spellCheck={false} />
          </ExtensionField>
        )}
        <p className="text-[12px] leading-5 text-muted-fg">{t('settings.mcp.runsOnSave')}</p>
      </ExtensionForm>
    </div>
  )
}

function ServerCard({ server, working, onToggle, onReconnect, onRemove }: {
  server: McpServerInfo
  working: boolean
  onToggle: (enabled: boolean) => void
  onReconnect: () => void
  onRemove: () => void
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  return (
    <article className="min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-elevated">
      <div className="space-y-2 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn('h-2 w-2 shrink-0 rounded-full', marker[server.status])} aria-hidden="true" />
          <h3 title={server.name} className="min-w-0 flex-1 truncate text-[14px] font-semibold text-primary">{server.name}</h3>
          <span className="text-[12px] text-secondary" role="status">{t(`settings.mcp.status.${server.status}`)}</span>
        </div>
        <p className="truncate font-mono text-[12px] text-muted-fg" title={server.endpoint}>{transports[server.transport]}{server.endpoint ? ` · ${server.endpoint}` : ''}</p>
        <ExtensionError>{server.error === 'Connection timed out.' ? t('settings.mcp.error.timeout')
          : server.error === 'Connection closed.' ? t('settings.mcp.error.closed') : server.error}</ExtensionError>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <MotionButton type="button" aria-expanded={expanded && Boolean(server.tools.length)} disabled={!server.tools.length}
            onClick={() => setExpanded(!expanded)}
            className="inline-flex items-center gap-1 rounded-full border border-line bg-muted px-2 py-0.5 text-[12px] text-secondary hover:bg-hover disabled:opacity-60">
            {t('settings.mcp.tools', { count: server.tools.length })}
            {Boolean(server.tools.length) && <ChevronDown size={12} className={cn('transition-transform', expanded && 'rotate-180')} />}
          </MotionButton>
          <div className="flex items-center gap-1">
            <Switch checked={server.enabled} disabled={working} onChange={onToggle} label={t('settings.mcp.toggle', { name: server.name })} />
            <MotionButton type="button" title={t('settings.mcp.reconnect')} aria-label={t('settings.mcp.reconnectNamed', { name: server.name })}
              disabled={working || !server.enabled || server.status === 'connecting'} className={iconClass} onClick={onReconnect}><RefreshCw size={13} /></MotionButton>
            <MotionButton type="button" title={t('settings.mcp.remove', { name: server.name })}
              aria-label={t('settings.mcp.remove', { name: server.name })} disabled={working} className={iconClass} onClick={onRemove}><Trash2 size={14} /></MotionButton>
          </div>
        </div>
      </div>
      <AnimatePresence initial={false}>
        {expanded && Boolean(server.tools.length) && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={floatingSpring} className="overflow-hidden">
            <ul className="max-h-56 space-y-2 overflow-y-auto border-t border-line px-3 py-2.5">
              {server.tools.map((tool) => (
                <li key={tool.qualifiedName} title={tool.qualifiedName} className="min-w-0">
                  <div className="flex items-start gap-2">
                    <code className="min-w-0 flex-1 break-all text-[12px] text-primary">{tool.name}</code>
                    {tool.readOnly && <span className="shrink-0 text-[11px] text-muted-fg">{t('settings.mcp.readOnly')}</span>}
                  </div>
                  {tool.description && <p className="mt-0.5 text-[12px] leading-5 text-secondary [overflow-wrap:anywhere]">{tool.description}</p>}
                </li>
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </article>
  )
}

export function McpPanel() {
  const { t } = useI18n()
  const { data, error, loading, working, refresh, run } = useExtensionPanel('mcp', loadMcp)
  const [adding, setAdding] = useState(false)
  const [remove, setRemove] = useState<string>()
  const closeAdd = () => setAdding(false)
  const closeRemove = () => setRemove(undefined)
  return (
    <SettingsCard icon={Plug} title={t('settings.mcp.serversTitle')} description={t('settings.mcp.serversDescription')}>
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <MotionButton type="button" className={primaryClass} onClick={() => setAdding(true)}><Plus size={14} />{t('settings.mcp.addServer')}</MotionButton>
          <MotionButton type="button" className={actionClass} onClick={() => void run(() => mcp().openConfig())}><FileJson size={14} />{t('settings.mcp.openConfig')}</MotionButton>
        </div>
        <ExtensionError>{error || data?.error}</ExtensionError>
        {loading ? <p role="status" className="py-2 text-[13px] text-muted-fg">{t('settings.extensions.loading')}</p>
          : data?.servers.length ? (
          <div className="grid items-start gap-2.5 min-[920px]:grid-cols-2">
            {data.servers.map((server) => (
              <ServerCard key={server.name} server={server} working={working}
                onToggle={(enabled) => void run(() => mcp().setEnabled(server.name, enabled))}
                onReconnect={() => void run(() => mcp().reconnect(server.name))}
                onRemove={() => setRemove(server.name)}
              />
            ))}
          </div>
        ) : data && !data.error && <p className="py-2 text-[13px] text-muted-fg">{t('settings.mcp.empty')}</p>}
      </div>
      <ExtensionDialog title={t('settings.mcp.addServer')} open={adding} onClose={closeAdd}>
        {adding && <ServerForm onClose={() => { closeAdd(); void refresh() }} />}
      </ExtensionDialog>
      <ConfirmDialog open={Boolean(remove)} danger title={t('settings.mcp.remove', { name: remove ?? '' })}
        description={t('settings.mcp.removeConfirm')} confirmLabel={t('settings.extensions.remove')} onCancel={closeRemove}
        onConfirm={() => { if (remove) void run(() => mcp().remove(remove)); closeRemove() }} />
    </SettingsCard>
  )
}
