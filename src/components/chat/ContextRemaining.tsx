import { useMemo } from 'react'
import { defaultContextTokens, estimateTextTokens } from '../../../electron/engine/core/context'
import type { ChatMessage } from '../../types'
import { useI18n } from '../../i18n/useI18n'
import { composerKey, emptyDraft } from '../../lib/composer'
import { useAppStore } from '../../store/useAppStore'

const noMessages: ChatMessage[] = []
const messageTokens = (message: ChatMessage) => estimateTextTokens(message.content) +
  (message.pastes ?? []).reduce((total, paste) => total + estimateTextTokens(paste.text), 0)

export function ContextRemaining({ messages = noMessages }: { messages?: ChatMessage[] }) {
  const { language, t } = useI18n()
  const model = useAppStore((state) => state.models.find(({ id }) => id === state.selectedModelId))
  const draft = useAppStore((state) => state.drafts[composerKey(state.activeSessionId, state.selectedProjectId)] ?? emptyDraft)
  const { used, metrics } = useMemo(() => {
    const index = model ? messages.findLastIndex(({ metrics }) =>
      metrics?.context?.providerId === model.providerID && metrics.context.modelId === model.modelID) : -1
    const metrics = messages[index]?.metrics
    const snapshot = metrics?.context
    const preceding = snapshot ? snapshot.inputTokens + snapshot.outputTokens : 0
    const used = messages.slice(index + 1).reduce((total, message) => total + messageTokens(message), preceding)
    return { used, metrics }
  }, [messages, model])
  if (!model) return null
  const contextLimit = model.contextLimit && model.contextLimit > 0 ? model.contextLimit : undefined
  const capacity = contextLimit ?? defaultContextTokens
  const carried = metrics?.history
  const hint = t(contextLimit ? 'workspace.contextHelp' : 'workspace.contextFallback') + (carried
    ? '\n' + t('workspace.historyCarried', { included: carried.included, total: carried.total }) : '')
  const draftTokens = estimateTextTokens(draft.text) + draft.pastes.reduce((total, paste) => total + estimateTextTokens(paste.text), 0)
  const available = Math.max(0, capacity - used - draftTokens)
  const number = new Intl.NumberFormat(language)
  const snapshot = metrics?.context
  const cacheRead = snapshot?.cacheReadTokens
  const input = snapshot?.inputTokens ?? 0
  const hasCacheData = cacheRead !== undefined && input > 0
  return <>
    <span className="mx-2 text-ghost" aria-hidden="true">·</span>
    <span className="shrink-0 tabular-nums" data-context-remaining="" title={hint}>
      {t('workspace.contextRemaining', { available: number.format(available), capacity: number.format(capacity) })}
    </span>
    <span className="inline-flex shrink-0 items-center">
      <span className="mx-2 text-ghost" aria-hidden="true">·</span>
      <span className="tabular-nums" data-cache-hit="" title={hasCacheData
        ? t('workspace.cacheHitHelp', { cached: number.format(cacheRead), input: number.format(input) })
        : t('workspace.cacheHitUnavailable')}>
        {t('workspace.cacheHit', { rate: hasCacheData
          ? new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 }).format(cacheRead / input) : '—' })}
      </span>
    </span>
  </>
}
