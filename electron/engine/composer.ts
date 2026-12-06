import type { PastedText } from './contracts.js'

export const MAX_PROMPT_LENGTH = 160_000
export const MAX_FILE_REFERENCES = 16

export function lineCount(text: string) {
  return text.split(/\r\n|\r|\n/).length
}

export function isLongPaste(text: string) {
  return text.length > 600 || lineCount(text) > 10
}

export function assemblePromptText(text: string, pastes: PastedText[] = []) {
  if (!pastes.length) return text
  const segments: string[] = []
  let cursor = 0
  for (const paste of [...pastes].sort((a, b) => a.offset - b.offset)) {
    segments.push(text.slice(cursor, paste.offset), paste.text)
    cursor = paste.offset
  }
  return segments.join('') + text.slice(cursor)
}

export function movePasteOffsets(pastes: PastedText[], start: number, end: number, inserted: number) {
  return pastes.map((paste) => {
    if (paste.offset <= start) return paste
    const offset = Math.max(start, paste.offset - (end - start)) + inserted
    return { ...paste, offset: paste.offset < end ? start : offset }
  })
}

// Recover the changed range from the textarea and prefer the native insertion
// data when equivalent text before and after the caret would be ambiguous.
export function textChange(before: string, after: string, caret: number, insertedText?: string | null) {
  if (insertedText) {
    const start = caret - insertedText.length
    const end = caret + before.length - after.length
    if (start >= 0 && end >= start && before.slice(0, start) + insertedText + before.slice(end) === after) {
      return { start, end, length: insertedText.length }
    }
  }
  let start = 0
  let end = before.length
  let newEnd = after.length
  while (start < Math.min(caret, end, newEnd) && before[start] === after[start]) start++
  while (end > start && newEnd > start && before[end - 1] === after[newEnd - 1]) {
    end--
    newEnd--
  }
  return { start, end, length: newEnd - start }
}

export function skillMention(text: string, cursor: number) {
  const match = /(?:^|\s)\/([\p{L}\p{N}_-]{0,128})$/u.exec(text.slice(0, cursor))
  if (!match || /[\p{L}\p{N}_/.-]/u.test(text.charAt(cursor))) return null
  return { query: match[1], start: cursor - match[1].length - 1, end: cursor }
}

export function fileMention(text: string, cursor: number) {
  const match = /(?:^|[\s([{])@([^\s@]{0,128})$/u.exec(text.slice(0, cursor))
  if (!match) return null
  return { query: match[1], start: cursor - match[1].length - 1, end: cursor }
}
