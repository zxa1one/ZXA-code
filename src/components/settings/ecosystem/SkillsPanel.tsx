import { useCallback, useState } from 'react'
import { ExternalLink, Eye, FolderOpen, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import type { SkillDraft, SkillInfo } from '../../../../electron/engine/ecosystem/types'
import { useI18n } from '../../../i18n/useI18n'
import { cn } from '../../../lib/cn'
import { engineErrorMessage, getEngine } from '../../../services/zEngine'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Switch } from '../../ui/Controls'
import { MotionButton } from '../../ui/MotionButton'
import { SettingsCard } from '../SettingsUI'
import { actionClass, ExtensionDialog, ExtensionError, ExtensionField, ExtensionForm, fieldClass, iconClass, primaryClass, useExtensionPanel } from './ExtensionUI'

const skills = () => getEngine().ecosystem.skills
type Scope = SkillInfo['scope']

function SkillForm({ scope, directory, onClose }: {
  scope: Scope
  directory?: string
  onClose: () => void
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<SkillDraft>({ scope, name: '', description: '', instructions: '' })

  return (
    <ExtensionForm submitLabel={t('common.save')} onClose={onClose} onSubmit={() => skills().create(draft, directory)}>
      <ExtensionField label={t('settings.skills.scope')}>
        <select className={fieldClass} value={draft.scope} onChange={(event) => setDraft({ ...draft, scope: event.target.value as Scope })}>
          <option value="global">{t('settings.skills.global')}</option>
          <option value="project" disabled={!directory}>{t('settings.skills.project')}</option>
        </select>
      </ExtensionField>
      <ExtensionField label={t('settings.mcp.name')}>
        <input className={cn(fieldClass, 'font-mono')} value={draft.name}
          placeholder="code-review" maxLength={64} pattern="[a-z0-9]+(-[a-z0-9]+)*" required
          onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
      </ExtensionField>
      <ExtensionField label={t('settings.skills.description')}>
        <textarea className={fieldClass} rows={2} maxLength={1024} required
          value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
      </ExtensionField>
      <ExtensionField label={t('settings.skills.instructions')}>
        <textarea className={cn(fieldClass, 'font-mono')} rows={7} spellCheck={false} required
          value={draft.instructions} onChange={(event) => setDraft({ ...draft, instructions: event.target.value })} />
      </ExtensionField>
    </ExtensionForm>
  )
}

function SkillPreview({ skill, directory, editor }: { skill: SkillInfo; directory?: string; editor: string }) {
  const { t } = useI18n()
  const [error, setError] = useState('')
  const read = useCallback(() => skills().read(skill.id, directory), [skill.id, directory])
  const preview = useExtensionPanel('skills', read)
  const content = preview.data
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 truncate font-mono text-[12px] text-muted-fg" title={skill.path}>{skill.path}</span>
        <MotionButton type="button" className={actionClass} onClick={() => {
          void skills().open(skill.id, editor, directory).catch((error) => setError(engineErrorMessage(error)))
        }}><ExternalLink size={13} />{t('settings.skills.openEditor')}</MotionButton>
      </div>
      <ExtensionError>{error || preview.error}</ExtensionError>
      {preview.loading && <p role="status" className="text-[13px] text-muted-fg">{t('settings.extensions.loading')}</p>}
      {content && (
        <>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-surface p-2.5 font-mono text-[12px] leading-5 text-primary" tabIndex={0}>{content.text}</pre>
          {content.references.length > 0 && (
            <section aria-label={t('settings.skills.references')}>
              <h3 className="text-[12px] font-medium text-secondary">{t('settings.skills.references')}</h3>
              <ul className="mt-1 max-h-32 space-y-0.5 overflow-y-auto font-mono text-[12px] text-muted-fg">
                {content.references.map((file) => <li className="break-all" key={file}>{file}</li>)}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  )
}

export function SkillsPanel({ directory, projectName, editor }: { directory?: string; projectName?: string; editor: string }) {
  const { t } = useI18n()
  const read = useCallback(() => skills().list(directory), [directory])
  const { data, error, loading, working, refresh, run } = useExtensionPanel('skills', read)
  const [form, setForm] = useState<Scope>()
  const [preview, setPreview] = useState<SkillInfo>()
  const [remove, setRemove] = useState<SkillInfo>()
  const closeRemove = () => setRemove(undefined)
  const closePreview = () => setPreview(undefined)
  const closeForm = () => setForm(undefined)

  return (
    <div className="space-y-3">
      <ExtensionError>{error}</ExtensionError>
      {(['global', 'project'] as const).map((scope) => {
        const global = scope === 'global'
        const visible = global || Boolean(directory)
        const group = data?.filter((skill) => skill.scope === scope) ?? []
        return (
          <SettingsCard key={scope} icon={Sparkles}
            title={t(global ? 'settings.skills.global' : 'settings.skills.project')}
            description={global ? t('settings.skills.globalDescription')
              : directory ? t('settings.skills.projectDescription', { project: projectName ?? directory }) : t('settings.skills.noProject')}>
            {visible && (
              <div className="space-y-3 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <MotionButton type="button" className={primaryClass} onClick={() => setForm(scope)}><Plus size={14} />{t('settings.skills.create')}</MotionButton>
                  <MotionButton type="button" className={actionClass}
                    onClick={() => void run(() => skills().openFolder(scope, directory))}><FolderOpen size={14} />{t('settings.skills.openFolder')}</MotionButton>
                  <MotionButton type="button" className={actionClass} onClick={() => void refresh()}><RefreshCw size={13} />{t('settings.skills.refresh')}</MotionButton>
                </div>
                {loading ? <p role="status" className="text-[13px] text-muted-fg">{t('settings.extensions.loading')}</p>
                  : !group.length ? <p className="text-[13px] text-muted-fg">{t('settings.skills.empty')}</p>
                  : (
                  <ul className="space-y-2">
                    {group.map((skill) => (
                      <li key={skill.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-3 py-2.5">
                        <div className="min-w-[160px] flex-1">
                          <h3 className="break-all font-mono text-[13px] font-semibold text-primary">{skill.name}</h3>
                          <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-5 text-secondary">{skill.description}</p>
                          <p title={skill.path} className="mt-0.5 truncate font-mono text-[11.5px] text-muted-fg">{skill.path}</p>
                        </div>
                        <div className="flex items-center gap-1">
                          <Switch checked={skill.enabled} disabled={working} label={t('settings.skills.toggle', { name: skill.name })}
                            onChange={(enabled) => void run(() => skills().setEnabled(skill.id, enabled, directory))} />
                          <MotionButton type="button" className={iconClass} title={t('settings.skills.view')} aria-label={t('settings.skills.viewNamed', { name: skill.name })}
                            onClick={() => setPreview(skill)}><Eye size={14} /></MotionButton>
                          <MotionButton type="button" className={iconClass} title={t('settings.skills.openEditor')} aria-label={t('settings.skills.openEditorNamed', { name: skill.name })}
                            onClick={() => void run(() => skills().open(skill.id, editor, directory))}><ExternalLink size={13} /></MotionButton>
                          <MotionButton type="button" className={iconClass} title={t('settings.skills.removeNamed', { name: skill.name })}
                            aria-label={t('settings.skills.removeNamed', { name: skill.name })} disabled={working} onClick={() => setRemove(skill)}><Trash2 size={14} /></MotionButton>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </SettingsCard>
        )
      })}
      <ExtensionDialog title={t('settings.skills.create')} open={Boolean(form)} onClose={closeForm}>
        {form && <SkillForm scope={form} directory={directory} onClose={() => { closeForm(); void refresh() }} />}
      </ExtensionDialog>
      <ExtensionDialog title={preview?.name ?? ''} open={Boolean(preview)} onClose={closePreview}>
        {preview && <SkillPreview key={preview.id} skill={preview} directory={directory} editor={editor} />}
      </ExtensionDialog>
      <ConfirmDialog open={Boolean(remove)} danger title={t('settings.skills.removeNamed', { name: remove?.name ?? '' })}
        description={t('settings.skills.removeConfirm')} confirmLabel={t('settings.extensions.remove')} onCancel={closeRemove}
        onConfirm={() => { if (remove) void run(() => skills().remove(remove.id, directory)); closeRemove() }} />
    </div>
  )
}
