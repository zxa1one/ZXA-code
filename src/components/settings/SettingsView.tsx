import { lazy, Suspense } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useI18n } from '../../i18n/useI18n'
import { useAppStore } from '../../store/useAppStore'
import { AppearanceSettingsPage } from './AppearanceSettingsPage'
import { DataEngineSettingsPage } from './DataEngineSettingsPage'
import { GeneralSettingsPage } from './GeneralSettingsPage'
import { GitHubSettingsPage } from './GitHubSettingsPage'
import { KeyboardSettingsPage } from './KeyboardSettingsPage'
import { ModelsSettingsPage } from './ModelsSettingsPage'
import { PermissionsSettingsPage } from './PermissionsSettingsPage'
import { ProjectsSettingsPage } from './ProjectsSettingsPage'

const ProvidersSettingsPage = lazy(() => import('./ProvidersSettingsPage').then((module) => ({ default: module.ProvidersSettingsPage })))
const McpSkillsSettingsPage = lazy(() => import('./McpSkillsSettingsPage').then((module) => ({ default: module.McpSkillsSettingsPage })))

export function SettingsView() {
  const { t } = useI18n()
  const settingsPage = useAppStore((state) => state.settingsPage)

  return (
    <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
      <div className="workspace-ambient pointer-events-none absolute inset-0" aria-hidden="true" />

      <div className="relative z-10 min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[960px] px-8 pb-16 pt-10 lg:px-12">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={settingsPage}
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -3 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              {settingsPage === 'general' && <GeneralSettingsPage />}
              {settingsPage === 'appearance' && <AppearanceSettingsPage />}
              {settingsPage === 'keyboard' && <KeyboardSettingsPage />}
              {settingsPage === 'providers' && (
                <Suspense fallback={<p role="status" className="text-[13px] text-muted-fg">{t('settings.providers.status.loading')}</p>}>
                  <ProvidersSettingsPage />
                </Suspense>
              )}
              {settingsPage === 'models' && <ModelsSettingsPage />}
              {settingsPage === 'permissions' && <PermissionsSettingsPage />}
              {settingsPage === 'mcp-skills' && (
                <Suspense fallback={<p role="status" className="text-[13px] text-muted-fg">{t('settings.extensions.loading')}</p>}>
                  <McpSkillsSettingsPage />
                </Suspense>
              )}
              {settingsPage === 'projects' && <ProjectsSettingsPage />}
              {settingsPage === 'github' && <GitHubSettingsPage />}
              {settingsPage === 'data-engine' && <DataEngineSettingsPage />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </main>
  )
}