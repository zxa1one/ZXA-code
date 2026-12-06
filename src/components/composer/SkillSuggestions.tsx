import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import type { SkillInfo } from '../../../electron/engine/ecosystem/types'
import { useI18n } from '../../i18n/useI18n'
import { cn } from '../../lib/cn'
import { floatingSpring } from '../../lib/motion'
import { getEngine } from '../../services/zEngine'

function scoreSkill(skill: SkillInfo, query: string) {
  const name = skill.name.toLocaleLowerCase()
  if (!query || name.startsWith(query)) return 0
  if (name.includes(query)) return 1
  let cursor = 0
  for (const char of name) if (char === query[cursor]) cursor++
  if (cursor === query.length) return 2
  return skill.description.toLocaleLowerCase().includes(query) ? 3 : Infinity
}

export function useSkillSuggestions(directory: string | undefined, query: string | undefined) {
  const open = query !== undefined
  const [result, setResult] = useState<{ directory?: string; skills: SkillInfo[]; failed: boolean }>()
  useEffect(() => {
    if (!open) {
      setResult(undefined)
      return
    }
    let generation = 0
    const refresh = () => {
      const request = ++generation
      void Promise.resolve().then(() => getEngine().ecosystem.skills.list(directory)).then(
        (skills) => { if (request === generation) setResult({ directory, skills: skills.filter(({ enabled }) => enabled), failed: false }) },
        () => { if (request === generation) setResult({ directory, skills: [], failed: true }) },
      )
    }
    refresh()
    const off = window.zEngine?.onEvent((event) => {
      if (event.type === 'ecosystem-change' && event.area === 'skills') refresh()
    })
    return () => { generation++; off?.() }
  }, [directory, open])

  const current = open && result?.directory === directory ? result : undefined
  const text = query?.toLocaleLowerCase() ?? ''
  const skills = (current?.skills ?? []).map((skill) => ({ skill, score: scoreSkill(skill, text) }))
    .filter(({ score }) => Number.isFinite(score)).sort((a, b) => a.score - b.score)
    .slice(0, 14).map(({ skill }) => skill)
  return { skills, loading: open && !current, failed: Boolean(current?.failed) }
}

export function SkillSuggestions({ id, skills, loading, failed, selected, onHighlight, onChoose }: {
  id: string
  skills: SkillInfo[]
  loading: boolean
  failed: boolean
  selected: number
  onHighlight: (index: number) => void
  onChoose: (skill: SkillInfo) => void
}) {
  const { t } = useI18n()
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected, skills.length])

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }}
      transition={floatingSpring}
      className="absolute bottom-full left-2 z-30 mb-2 w-[min(440px,calc(100%-16px))] overflow-hidden rounded-[var(--radius-card)] border border-line-strong bg-elevated shadow-[var(--shadow-popover)]"
    >
      <div className="border-b border-line px-2.5 py-1.5 text-[11.5px] text-muted-fg">{t('composer.skillsSearch')}</div>
      <div ref={list} role="listbox" id={id} aria-label={t('composer.skillsSearch')} aria-busy={loading}
        className="max-h-56 overflow-y-auto p-1">
        {skills.map((skill, index) => (
          <div key={skill.id} id={`${id}-${index}`} role="option" aria-selected={index === selected}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => { if (index !== selected) onHighlight(index) }}
            onClick={() => onChoose(skill)}
            className={cn('flex cursor-default items-start gap-2 rounded-md px-2 py-1.5 text-[12px] text-secondary',
              index === selected && 'bg-hover text-primary')}>
            <Sparkles size={13} className="mt-0.5 shrink-0 text-muted-fg" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-mono font-medium">/{skill.name}</span>
              <span className="block truncate text-[11.5px] text-muted-fg" title={skill.description}>{skill.description}</span>
            </span>
            <span className="shrink-0 text-[11.5px] text-muted-fg">{t(skill.scope === 'global' ? 'settings.skills.global' : 'settings.skills.project')}</span>
          </div>
        ))}
        {!skills.length && <div role="status" className="px-2.5 py-2 text-[12px] text-muted-fg">
          {t(failed ? 'composer.skillsFailed' : loading ? 'composer.skillsLoading' : 'composer.skillsEmpty')}
        </div>}
      </div>
    </motion.div>
  )
}
