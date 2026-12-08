import { createHash } from 'node:crypto'
import type { ToolMessagePart } from '../contracts.js'

export function progressFingerprint(part: ToolMessagePart, output: string) {
  const scope = part.category === 'edit' ? part.filePath
    : part.category === 'explore' ? part.targetPath
    : part.category === 'web' ? part.label
    : part.category === 'command' ? part.command : ''
  return createHash('sha256').update(JSON.stringify([
    part.name, scope, part.status, output.replace(/\s+/g, ' ').trim(),
  ])).digest('base64url')
}
