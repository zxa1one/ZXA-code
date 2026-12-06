import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useI18n } from '../../i18n/useI18n'
import { floatingSpring } from '../../lib/motion'
import { useAppStore } from '../../store/useAppStore'
import { HooksPanel } from './ecosystem/HooksPanel'
import { McpPanel } from './ecosystem/McpPanel'
import { SkillsPanel } from './ecosystem/SkillsPanel'
import { SettingsPageHeader, SettingsSegment } from './SettingsUI'

type Tab = 'mcp' | 'skills' | 'hooks'

export function McpSkillsSettingsPage() {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('mcp')
  const project = useAppStore((state) => state.projects.find((item) => item.id === state.selectedProjectId))
  const editor = useAppStore((state) => state.preferences.defaultEditor)
  return (
    <div>
      <SettingsPageHeader title={t('settings.mcp.title')} description={t('settings.mcp.description')} />
      <SettingsSegment<Tab>
        className="mb-4 w-fit max-w-full" value={tab} onChange={setTab} layoutId="ecosystem-tabs"
        options={[
          { value: 'mcp', label: t('settings.mcp.serversTitle') },
          { value: 'skills', label: t('settings.skills.tab') },
          { value: 'hooks', label: t('settings.hooks.tab') },
        ]}
      />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={floatingSpring}>
          {tab === 'mcp' && <McpPanel />}
          {tab === 'skills' && <SkillsPanel directory={project?.path} projectName={project?.name} editor={editor} />}
          {tab === 'hooks' && <HooksPanel />}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
