import { parseEntities } from 'parse-entities'
import { publicWebUrl } from './web-network.js'
import type { WebDocument } from './web-network.js'

export interface Element { tag: string; attrs: Record<string, string>; children: Array<Element | string> }
const voidTags = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '))
const discard = new Set('script style noscript iframe svg template textarea title'.split(' '))
const noise = new Set('head header footer aside nav form button dialog'.split(' '))
const roles = new Set(['banner', 'navigation', 'complementary', 'contentinfo', 'search', 'dialog'])

export function decodeWebDocument({ bytes, type }: WebDocument) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(bytes)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  const charset = /charset\s*=\s*["']?([\w-]+)/i
  const prefix = bytes.subarray(0, 8192).toString('latin1')
  const declaration = charset.exec(type)?.[1] ?? prefix.match(/<meta\b[^>]*charset\s*=\s*["']?([\w-]+)/i)?.[1] ??
    prefix.match(/^\s*<\?xml\b[^>]*encoding\s*=\s*["']([\w-]+)/i)?.[1]
  if (declaration) {
    try {
      const label = /^(?:gb2312|gbk|x-gbk|gb18030)$/i.test(declaration) ? 'gb18030' : declaration
      return new TextDecoder(label).decode(bytes)
    } catch { /* Unknown charset; use heuristics. */ }
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { /* Try legacy CJK encodings. */ }
  const candidates = ['gb18030', 'big5'].map((name) => new TextDecoder(name).decode(bytes))
  const score = (text: string) => (text.match(/[的了一是在中有为文件网页搜索说明开发使用閱讀網站這個與測試]/g)?.length ?? 0) -
    (text.match(/\ufffd/g)?.length ?? 0) * 20
  return candidates[score(candidates[1]) > score(candidates[0]) ? 1 : 0]
}

// Bounded, inert HTML subset: never instantiates a browser, evaluates code or loads subresources.
export function parseWebHtml(source: string): Element {
  const root: Element = { tag: '#document', attrs: {}, children: [] }
  const stack = [root]
  const tags = /<!--(?:[\s\S]*?(?:-->|$))|<![^>]*>|<\/?([a-z][\w:-]*)(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi
  const attributes = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
  let count = 0
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = tags.exec(source)) && count++ < 35_000) {
    const parent = stack.at(-1)!
    if (cursor < match.index) parent.children.push(parseEntities(source.slice(cursor, match.index)))
    cursor = tags.lastIndex
    if (!match[1]) continue
    const tag = match[1].toLowerCase()
    if (match[0].startsWith('</')) {
      const index = stack.findLastIndex((item) => item.tag === tag)
      if (index > 0) stack.length = index
      continue
    }
    if (discard.has(tag)) {
      const end = new RegExp(`</${tag}\\s*>`, 'ig')
      end.lastIndex = cursor
      const close = end.exec(source)
      if (tag === 'title') parent.children.push({ tag, attrs: {}, children: [parseEntities(source.slice(cursor, close?.index ?? source.length)).slice(0, 512)] })
      tags.lastIndex = cursor = close ? end.lastIndex : source.length
      continue
    }
    if (['li', 'p', 'tr', 'td', 'th'].includes(tag) && (parent.tag === tag || ['td', 'th'].includes(tag) && ['td', 'th'].includes(parent.tag))) stack.pop()
    const attrs: Record<string, string> = Object.create(null)
    for (const attr of match[0].slice(tag.length + 1, -1).matchAll(attributes)) {
      const name = attr[1].toLowerCase()
      if (['id', 'class', 'href', 'role', 'hidden', 'aria-hidden', 'style', 'datetime', 'data-url', 'data-landurl'].includes(name) && !Object.hasOwn(attrs, name)) {
        attrs[name] = parseEntities((attr[2] ?? attr[3] ?? attr[4] ?? '').slice(0, 4096), { attribute: true })
      }
    }
    const element = { tag, attrs, children: [] }
    stack.at(-1)!.children.push(element)
    if (!voidTags.has(tag) && stack.length < 96) stack.push(element)
  }
  if (count < 35_000 && cursor < source.length) stack.at(-1)!.children.push(parseEntities(source.slice(cursor)))
  return root
}

export function* elements(root: Element): Generator<Element> {
  yield root
  for (const item of root.children) if (typeof item !== 'string') yield* elements(item)
}
export function findElement(root: Element, predicate: (element: Element) => boolean) {
  for (const element of elements(root)) if (predicate(element)) return element
}
export const hasClass = (element: Element, name: string) => (element.attrs.class ?? '').split(/\s+/).includes(name)
function hidden(element: Element) {
  return Object.hasOwn(element.attrs, 'hidden') || element.attrs['aria-hidden'] === 'true' ||
    /(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(element.attrs.style ?? '')
}
export function nodeText(root: Element, visibleOnly = false): string {
  if (visibleOnly && (hidden(root) || noise.has(root.tag) || discard.has(root.tag) || roles.has(root.attrs.role))) return ''
  if (root.tag === 'br') return '\n'
  return root.children.map((item) => typeof item === 'string' ? item : nodeText(item, visibleOnly)).join('')
}
export const compact = (text: string) => text.replace(/\s+/g, ' ').trim()

export function challengePage(root: Element) {
  const title = compact(nodeText(findElement(root, (el) => el.tag === 'title') ?? root).slice(0, 240))
  if (findElement(root, (el) => /^(?:captcha-form|challenge-form|anomaly-modal|b_captcha|cf-challenge-running|captcha)$/.test(el.attrs.id ?? '') || hasClass(el, 'anomaly-modal'))) return true
  return /(?:just a moment|attention required|verify (?:that )?you are human|unusual traffic|security verification|access denied|安全验证|人机验证|访问受限|请输入验证码)/i.test(title)
}

function markdown(root: Element, url: URL): string {
  if (hidden(root) || discard.has(root.tag) || noise.has(root.tag) || roles.has(root.attrs.role)) return ''
  if (root.tag === 'pre') {
    const code = (findElement(root, (el) => el.tag === 'code') ?? root)
    const language = /(?:^|\s)language-([\w+-]{1,30})/.exec(code.attrs.class ?? '')?.[1] ?? ''
    const body = nodeText(code).replace(/^\n|\n$/g, '')
    const maxFence = (body.match(/`{3,}/g) ?? []).reduce((length, run) => Math.max(length, run.length + 1), 3)
    const fence = maxFence <= 40 ? '`'.repeat(maxFence) : '~~~'
    return `\n\n${fence}${language}\n${body}\n${fence}\n\n`
  }
  if (root.tag === 'table') {
    const rows = [...elements(root)].filter((el) => el.tag === 'tr' && !hidden(el)).slice(0, 100).map((row) => row.children
      .filter((el): el is Element => typeof el !== 'string' && ['th', 'td'].includes(el.tag) && !hidden(el))
      .slice(0, 16).map((cell) => compact(markdown(cell, url)).replace(/\|/g, '\\|'))).filter((row) => row.length)
    const width = Math.max(0, ...rows.map((row) => row.length))
    if (!width) return ''
    rows.splice(1, 0, Array<string>(width).fill('---'))
    return '\n\n' + rows.map((row) => `| ${Array.from({ length: width }, (_, i) => row[i] ?? '').join(' | ')} |`).join('\n') + '\n\n'
  }
  const body = root.children.map((item) => typeof item === 'string' ? item.replace(/\s+/g, ' ') : markdown(item, url)).join('')
  const text = body.trim()
  if (/^h[1-6]$/.test(root.tag)) return text ? `\n\n${'#'.repeat(Number(root.tag[1]))} ${compact(text)}\n\n` : ''
  switch (root.tag) {
    case 'a': {
      if (!text || !root.attrs.href || root.attrs.href.startsWith('#')) return body
      try {
        const href = publicWebUrl(root.attrs.href, url).href.replace(/\(/g, '%28').replace(/\)/g, '%29')
        return `[${compact(text).replace(/[[\]]/g, '\\$&')}](${href})`
      } catch { return body }
    }
    case 'br': return '\n'
    case 'p': case 'div': case 'section': case 'article': case 'main': return text ? `\n\n${text}\n\n` : ''
    case 'ul': case 'ol': {
      const items = root.children.filter((el): el is Element => typeof el !== 'string' && el.tag === 'li' && !hidden(el))
      return '\n\n' + items.map((el, index) => `${root.tag === 'ul' ? '-' : `${index + 1}.`} ${markdown(el, url).trim().replace(/\n(?=\S)/g, '\n   ')}`).join('\n') + '\n\n'
    }
    case 'blockquote': return '\n\n' + text.split('\n').map((line) => `> ${line}`).join('\n') + '\n\n'
    case 'code': {
      if (!text) return ''
      const delimiter = '`'.repeat(1 + (text.match(/`+/g) ?? []).reduce((longest, run) => Math.max(longest, run.length), 0))
      return `${delimiter} ${text} ${delimiter}`
    }
    default: return body
  }
}

export function extractMarkdown(root: Element, url: URL) {
  const title = compact(nodeText(findElement(root, (el) => el.tag === 'title') ?? { tag: '', attrs: {}, children: [] })).slice(0, 180)
  const nodes = [...elements(root)]
  const main = nodes.filter((el) => !hidden(el) && (['main', 'article'].includes(el.tag) || el.attrs.role === 'main' ||
    /(?:^|\s)(?:article[-_]?body|article[-_]?content|post-content|entry-content|main-content|content-main)(?:\s|$)/i.test(`${el.attrs.id ?? ''} ${el.attrs.class ?? ''}`)))
  const body = findElement(root, (el) => el.tag === 'body') ?? root
  let selected = body
  let largest = 0
  for (const candidate of main.slice(0, 64)) {
    const size = compact(nodeText(candidate, true)).length
    if (size > largest) { largest = size; selected = candidate }
  }
  // Keep blank lines and indentation inside fenced code unmodified.
  const text = markdown(selected, url).split(/(\n(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?\n(?:`{3,}|~{3,})\n)/g)
    .map((fragment, i) => i % 2 ? fragment : fragment.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')).join('').trim()
  return { title, text }
}
