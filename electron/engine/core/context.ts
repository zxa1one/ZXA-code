export const TOOL_OUTPUT_LIMIT = 24_000

export function headTail(text: string, limit = TOOL_OUTPUT_LIMIT): string {
  if (text.length <= limit) return text
  const side = Math.floor((limit - 64) / 2)
  return `${text.slice(0, side)}\n[… ${text.length - side * 2} characters omitted …]\n${text.slice(-side)}`
}

export class OutputBuffer {
  #head = ''
  #tail = ''
  #length = 0

  append(chunk: string) {
    this.#length += chunk.length
    const first = Math.max(0, TOOL_OUTPUT_LIMIT / 2 - this.#head.length)
    this.#head += chunk.slice(0, first)
    this.#tail = (this.#tail + chunk.slice(first)).slice(-TOOL_OUTPUT_LIMIT / 2)
  }

  text() {
    const skipped = this.#length - this.#head.length - this.#tail.length
    return skipped > 0
      ? headTail(`${this.#head}\n[… ${skipped} characters omitted …]\n${this.#tail}`, TOOL_OUTPUT_LIMIT + 100)
      : this.#head + this.#tail
  }
}

export const defaultContextTokens = 128_000

export function estimateTextTokens(text: string) {
  const nonAscii = text.match(/[^\x00-\x7F]/gu)?.length ?? 0
  return Math.ceil(nonAscii + Math.max(0, text.length - nonAscii) / 4)
}
