import type { PromptContent, PromptInput } from '../../electron/engine/contracts'

export type ComposerDraft = Required<PromptContent>

export interface QueuedMessage {
  id: string
  draft: ComposerDraft
  options: Pick<PromptInput, 'model' | 'thinking' | 'mode' | 'language' | 'replyStyle' | 'outputMode'>
  modelName: string
  error?: string
}

export interface DraftEdit {
  previous: ComposerDraft
  queueId?: string
}

export const emptyDraft: ComposerDraft = { text: '', pastes: [], references: [], files: [], skills: [] }
export const emptyQueue: QueuedMessage[] = []

export function composerKey(sessionId: string | null, projectId: string) {
  return sessionId ?? `new:${projectId}`
}

export function normalizeDraft(content: PromptContent): ComposerDraft {
  return { text: content.text, pastes: content.pastes ?? [], references: content.references ?? [], files: content.files ?? [], skills: content.skills ?? [] }
}

export function hasDraftContent(draft: ComposerDraft) {
  return Boolean(draft.text.trim() || draft.pastes.some(({ text }) => text.trim()) || draft.references.length || draft.files.length || draft.skills.length)
}

export function draftPreview(draft: ComposerDraft) {
  const text = draft.text.trim() || draft.pastes.find(({ text }) => text.trim())?.text ||
    draft.references[0] || draft.files[0]?.name || (draft.skills[0] ? `/${draft.skills[0].name}` : '')
  return text.slice(0, 200).replace(/\s+/g, ' ').trim()
}

export function fileName(file: string) {
  return file.split(/[/\\]/).at(-1) || file
}
