import { useEffect, useState } from 'react'
import { FolderPlus, Plug, Plus, Sparkles, Trash2 } from 'lucide-react'
import { useI18n } from '../../i18n/useI18n'
import { localConfigApi } from '../../services/opencode'
import { SettingsCard, SettingsPageHeader } from './SettingsUI'

interface McpServerEntry {
  name: string
  type: string
  command?: string
  url?: string
}

function parseMcpServers(value: unknown): McpServerEntry[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(value as Record<string, unknown>).map(([name, config]) => {
    const record =
      config && typeof config === 'object' && !Array.isArray(config)
        ? (config as Record<string, unknown>)
        : {}
    const command = Array.isArray(record.command)
      ? record.command.map(String).join(' ')
      : typeof record.command === 'string'
        ? record.command
        : undefined
    return {
      name,
      type: typeof record.type === 'string' ? record.type : 'local',
      command,
      url: typeof record.url === 'string' ? record.url : undefined,
    }
  })
}

function parseSkillPaths(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string')
  }
  if (value && typeof value === 'object' && Array.isArray((value as { paths?: unknown }).paths)) {
    return (value as { paths: unknown[] }).paths.filter(
      (item): item is string => typeof item === 'string',
    )
  }
  return []
}

export function McpSkillsSettingsPage() {
  const { t } = useI18n()
  const [configPath, setConfigPath] = useState('~/.config/opencode/opencode.json')
  const [servers, setServers] = useState<McpServerEntry[]>([])
  const [skills, setSkills] = useState<string[]>([])
  const [name, setName] = useState('')
  const [type, setType] = useState<'local' | 'remote'>('local')
  const [command, setCommand] = useState('')
  const [url, setUrl] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'saving' | 'saved' | 'error'>('loading')
  const [message, setMessage] = useState('')

  const load = async () => {
    try {
      const snapshot = await localConfigApi.read()
      setConfigPath(snapshot.path)
      setServers(parseMcpServers(snapshot.data.mcp))
      setSkills(parseSkillPaths(snapshot.data.skills))
      setStatus('idle')
    } catch (error) {
      setStatus('error')
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const persist = async (patch: { mcp?: unknown; skills?: unknown }) => {
    setStatus('saving')
    try {
      await localConfigApi.update(patch)
      await load()
      setStatus('saved')
      window.setTimeout(() => setStatus('idle'), 1600)
    } catch (error) {
      setStatus('error')
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  const addServer = () => {
    const trimmedName = name.trim()
    if (!trimmedName || (type === 'local' ? !command.trim() : !url.trim())) {
      setStatus('error')
      setMessage(t('settings.mcp.invalid'))
      return
    }
    const entry =
      type === 'local'
        ? {
            type: 'local',
            command: command.trim().split(/\s+/),
            enabled: true,
          }
        : {
            type: 'remote',
            url: url.trim(),
            enabled: true,
          }
    void persist({
      mcp: {
        ...Object.fromEntries(
          servers.map((server) => [
            server.name,
            {
              type: server.type,
              ...(server.command ? { command: server.command.split(/\s+/) } : {}),
              ...(server.url ? { url: server.url } : {}),
              enabled: true,
            },
          ]),
        ),
        [trimmedName]: entry,
      },
    })
    setName('')
    setCommand('')
    setUrl('')
  }

  const removeServer = (serverName: string) => {
    const next = Object.fromEntries(
      servers
        .filter((server) => server.name !== serverName)
        .map((server) => [
          server.name,
          {
            type: server.type,
            ...(server.command ? { command: server.command.split(/\s+/) } : {}),
            ...(server.url ? { url: server.url } : {}),
            enabled: true,
          },
        ]),
    )
    void persist({ mcp: next })
  }

  const addSkill = async () => {
    try {
      const directory = await window.zcode?.selectDirectory?.({
        title: t('settings.mcp.addSkill'),
      })
      if (!directory) return
      const next = [...new Set([...skills, directory])]
      setSkills(next)
      await persist({ skills: { paths: next } })
    } catch (error) {
      setStatus('error')
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  const removeSkill = (path: string) => {
    const next = skills.filter((item) => item !== path)
    setSkills(next)
    void persist({ skills: { paths: next } })
  }

  return (
    <div>
      <SettingsPageHeader
        title={t('settings.mcp.title')}
        description={t('settings.mcp.description')}
      />

      <div className="space-y-4">
        <SettingsCard icon={Plug} title={t('settings.mcp.serversTitle')} description={t('settings.mcp.serversDescription')}>
          <div className="p-4">
            <div className="mb-3 rounded-[var(--radius-control)] border border-line bg-muted px-3 py-2 font-mono text-[13px] text-muted-fg">
              {t('settings.mcp.configPath')}: {configPath}
            </div>

            {servers.length === 0 ? (
              <div className="py-4 text-center text-[14px] text-muted-fg">
                {t('settings.mcp.empty')}
              </div>
            ) : (
              <div className="space-y-2">
                {servers.map((server) => (
                  <div
                    key={server.name}
                    className="flex items-center gap-3 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 py-2.5"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-line bg-surface text-muted-fg">
                      <Plug size={13} strokeWidth={1.8} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-medium text-primary">
                        {server.name}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[13px] text-muted-fg">
                        {server.type} · {server.command ?? server.url ?? '—'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeServer(server.name)}
                      aria-label={t('settings.mcp.remove', { name: server.name })}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-fg hover:bg-hover hover:text-primary"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-4 rounded-[var(--radius-control)] border border-line bg-surface p-3">
              <div className="mb-2 text-[13px] font-medium text-secondary">
                {t('settings.mcp.addServer')}
              </div>
              <div className="grid gap-2 sm:grid-cols-[1fr_110px]">
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('settings.mcp.name')}
                  className="h-9 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[14px] text-primary outline-none placeholder:text-placeholder focus:border-line-focus"
                />
                <select
                  value={type}
                  onChange={(event) => setType(event.target.value as 'local' | 'remote')}
                  className="h-9 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2 text-[14px] text-primary outline-none focus:border-line-focus"
                >
                  <option value="local">{t('settings.mcp.local')}</option>
                  <option value="remote">{t('settings.mcp.remote')}</option>
                </select>
              </div>
              <div className="mt-2">
                {type === 'local' ? (
                  <input
                    value={command}
                    onChange={(event) => setCommand(event.target.value)}
                    placeholder={t('settings.mcp.commandPlaceholder')}
                    className="h-9 w-full rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 font-mono text-[13.5px] text-primary outline-none placeholder:font-sans placeholder:text-placeholder focus:border-line-focus"
                  />
                ) : (
                  <input
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    placeholder="https://example.com/mcp"
                    className="h-9 w-full rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 font-mono text-[13.5px] text-primary outline-none placeholder:font-sans placeholder:text-placeholder focus:border-line-focus"
                  />
                )}
              </div>
              <div className="mt-2 flex items-center justify-between gap-3">
                <span className="text-[13.5px] text-muted-fg">
                  {status === 'saved'
                    ? t('settings.mcp.saved')
                    : status === 'saving'
                      ? t('settings.mcp.saving')
                      : status === 'error'
                        ? message
                        : t('settings.mcp.reloadNote')}
                </span>
                <button
                  type="button"
                  onClick={addServer}
                  disabled={status === 'saving'}
                  className="flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] bg-primary px-3 text-[13px] font-medium text-canvas disabled:opacity-50"
                >
                  <Plus size={13} strokeWidth={2} />
                  {t('settings.mcp.save')}
                </button>
              </div>
            </div>
          </div>
        </SettingsCard>

        <SettingsCard icon={Sparkles} title={t('settings.mcp.skillsTitle')} description={t('settings.mcp.skillsDescription')}>
          <div className="p-4">
            {skills.length === 0 ? (
              <div className="py-4 text-center text-[14px] text-muted-fg">
                {t('settings.mcp.skillEmpty')}
              </div>
            ) : (
              <div className="space-y-2">
                {skills.map((path) => (
                  <div
                    key={path}
                    className="flex items-center gap-3 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 py-2.5"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-line bg-surface text-muted-fg">
                      <Sparkles size={13} strokeWidth={1.8} />
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[13.5px] text-secondary">
                      {path}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeSkill(path)}
                      aria-label={t('settings.mcp.removeSkill', { path })}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-fg hover:bg-hover hover:text-primary"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => void addSkill()}
              className="mt-3 flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 text-[14px] text-secondary transition-colors hover:bg-hover hover:text-primary"
            >
              <FolderPlus size={14} strokeWidth={1.8} />
              {t('settings.mcp.addSkill')}
            </button>
          </div>
        </SettingsCard>

        {status === 'error' && message && (
          <p className="px-1 text-[13px] text-warning">{message}</p>
        )}
      </div>
    </div>
  )
}