import type { ChatMessagePart } from './contracts.js'

type TurnNotice = Extract<ChatMessagePart, { type: 'error' | 'notice' }>
type ProcessPart = Exclude<ChatMessagePart, TurnNotice>

export function partitionReply(parts: readonly ChatMessagePart[], streaming = false) {
  const lastTool = parts.findLastIndex((part) => part.type === 'tool')
  const process: ProcessPart[] = []
  const notices: TurnNotice[] = []
  const answer: string[] = []

  for (const [index, part] of parts.entries()) {
    if (part.type === 'error' || part.type === 'notice') {
      notices.push(part)
    } else if (part.type === 'text') {
      // Old sessions did not label prose. Text before the last tool belongs to the process.
      if (!part.text.trim()) continue
      if (part.phase === 'answer' || (!part.phase && !streaming && index > lastTool)) answer.push(part.text)
      else process.push(part)
    } else {
      process.push(part)
    }
  }

  return { process, notices, answer: answer.join('\n\n') }
}
