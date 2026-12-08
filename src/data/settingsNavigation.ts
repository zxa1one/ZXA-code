import type { LucideIcon } from 'lucide-react'
import {
  Archive,
  BookOpen,
  Bot,
  Cloud,
  Cpu,
  Database,
  FolderGit2,
  GitPullRequest,
  Info,
  Keyboard,
  Monitor,
  Palette,
  Plug,
  Puzzle,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react'
import type { SettingsPageId, Language } from '../types'
import type { MessageKey } from '../i18n/translations'
import { translate } from '../i18n/translations'

export interface SettingsNavItem {
  id: SettingsPageId
  labelKey: MessageKey
  descriptionKey: MessageKey
  icon: LucideIcon
}

export interface SettingsNavGroup {
  labelKey: MessageKey
  collapsible?: boolean
  items: SettingsNavItem[]
}

export const settingsNavGroups: SettingsNavGroup[] = [
  {
    labelKey: 'settings.group.basics',
    items: [
      {
        id: 'general',
        labelKey: 'settings.nav.general.label',
        descriptionKey: 'settings.nav.general.description',
        icon: SlidersHorizontal,
      },
      {
        id: 'appearance',
        labelKey: 'settings.nav.appearance.label',
        descriptionKey: 'settings.nav.appearance.description',
        icon: Palette,
      },
      {
        id: 'keyboard',
        labelKey: 'settings.nav.keyboard.label',
        descriptionKey: 'settings.nav.keyboard.description',
        icon: Keyboard,
      },
    ],
  },
  {
    labelKey: 'settings.group.modelsEngine',
    items: [
      {
        id: 'providers',
        labelKey: 'settings.nav.providers.label',
        descriptionKey: 'settings.nav.providers.description',
        icon: Cloud,
      },
      {
        id: 'models',
        labelKey: 'settings.nav.models.label',
        descriptionKey: 'settings.nav.models.description',
        icon: Cpu,
      },
    ],
  },
  {
    labelKey: 'settings.group.codeIntegrations',
    items: [
      {
        id: 'projects',
        labelKey: 'settings.nav.projects.label',
        descriptionKey: 'settings.nav.projects.description',
        icon: FolderGit2,
      },
      {
        id: 'github',
        labelKey: 'settings.nav.github.label',
        descriptionKey: 'settings.nav.github.description',
        icon: GitPullRequest,
      },
      {
        id: 'about',
        labelKey: 'settings.nav.about.label',
        descriptionKey: 'settings.nav.about.description',
        icon: Info,
      },
    ],
  },
  {
    labelKey: 'settings.group.advanced',
    collapsible: true,
    items: [
      {
        id: 'data-engine',
        labelKey: 'settings.nav.dataEngine.label',
        descriptionKey: 'settings.nav.dataEngine.description',
        icon: Database,
      },
      {
        id: 'permissions',
        labelKey: 'settings.nav.permissions.label',
        descriptionKey: 'settings.nav.permissions.description',
        icon: ShieldCheck,
      },
      {
        id: 'computer',
        labelKey: 'settings.nav.computer.label',
        descriptionKey: 'settings.nav.computer.description',
        icon: Monitor,
      },
      {
        id: 'extensions',
        labelKey: 'settings.nav.extensions.label',
        descriptionKey: 'settings.nav.extensions.description',
        icon: Puzzle,
      },
      {
        id: 'mcp-skills',
        labelKey: 'settings.nav.mcp.label',
        descriptionKey: 'settings.nav.mcp.description',
        icon: Plug,
      },
      {
        id: 'subagents',
        labelKey: 'settings.nav.subagents.label',
        descriptionKey: 'settings.nav.subagents.description',
        icon: Bot,
      },
      {
        id: 'knowledge',
        labelKey: 'settings.nav.knowledge.label',
        descriptionKey: 'settings.nav.knowledge.description',
        icon: BookOpen,
      },
      {
        id: 'privacy',
        labelKey: 'settings.nav.privacy.label',
        descriptionKey: 'settings.nav.privacy.description',
        icon: Archive,
      },
    ],
  },
]

export const settingsNavItems = settingsNavGroups.flatMap((group) => group.items)

export interface LocalizedSettingsNavItem extends Omit<
  SettingsNavItem,
  'labelKey' | 'descriptionKey'
> {
  label: string
  description: string
}

export interface LocalizedSettingsNavGroup {
  label: string
  collapsible?: boolean
  items: LocalizedSettingsNavItem[]
}

export function localizeSettingsNavGroups(language: Language): LocalizedSettingsNavGroup[] {
  return settingsNavGroups.map((group) => ({
    label: translate(language, group.labelKey),
    collapsible: group.collapsible,
    items: group.items.map((item) => ({
      id: item.id,
      icon: item.icon,
      label: translate(language, item.labelKey),
      description: translate(language, item.descriptionKey),
    })),
  }))
}

export function getSettingsPageLabel(page: SettingsPageId, language: Language) {
  const item = settingsNavItems.find((entry) => entry.id === page)
  return item ? translate(language, item.labelKey) : translate(language, 'common.settings')
}
