import type { ToolActivity } from '../contracts.js'
import { sanitizeToolOutput } from '../safety/prompt-guard.js'
import { redactSecrets } from '../safety/redaction.js'
import { challengePage, compact, decodeWebDocument, elements, extractMarkdown, findElement, hasClass, nodeText, parseWebHtml } from './web-html.js'
import type { Element } from './web-html.js'
import { abortable, credentialsInUrl, publicWebUrl, readWebDocument, WebError } from './web-network.js'
import type { WebNetworkOptions } from './web-network.js'

const cacheTtl = 5 * 60_000
const cacheCapacity = 128
const regions = ['auto', 'cn', 'global'] as const
const recencies = ['day', 'week', 'month', 'year'] as const
const tracking = /^(?:utm_.+|gclid|fbclid|msclkid|yclid|dclid|_hsenc|_hsmi)$/i
const channelHosts = { 'bing-cn': 'cn.bing.com', 'bing-global': 'www.bing.com', sogou: 'www.sogou.com', duckduckgo: 'html.duckduckgo.com', brave: 'api.search.brave.com' } as const
type Channel = keyof typeof channelHosts
type Recency = typeof recencies[number]
type WebActivity = Extract<ToolActivity, { category: 'web' }>
interface SearchResult { title: string; url: string; domain: string; snippet?: string; date?: string }
interface WebResult { output: string; error?: string; activity: WebActivity }
interface SearchOptions {
  query: string
  limit: number
  region: typeof regions[number]
  recency?: Recency
  domains: string[]
}
export interface WebOptions extends WebNetworkOptions {
  searchTimeoutMs?: number
  fetchTimeoutMs?: number
  fallbackDelayMs?: number
  clock?: () => number
  braveKey?: () => Promise<string | undefined>
}

type Secrets = readonly string[]

function choose<T extends string>(value: unknown, allowed: readonly T[], label: string): T | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !allowed.includes(value as T)) throw new WebError(`Invalid web tool parameter: ${label}.`)
  return value as T
}
function integer(value: unknown, fallback: number, min: number, max: number) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new WebError(`Expected a whole number from ${min} to ${max}.`)
  return value
}
function cleanLabel(text: string, secrets: Secrets, limit: number) {
  return compact(redactSecrets(text, secrets)).slice(0, limit)
}
export function webActivity(name: 'web_search' | 'web_fetch', input: Record<string, unknown>, secrets: Secrets = []): WebActivity {
  if (name === 'web_search') return { category: 'web', kind: name, label: typeof input.query === 'string' ? cleanLabel(input.query, secrets, 180) : '' }
  let label = ''
  if (typeof input.url === 'string') {
    try { label = cleanLabel(publicWebUrl(input.url).hostname, secrets, 180) } catch { /* Never display raw URLs or credentials. */ }
  }
  return { category: 'web', kind: name, label }
}

function parseSearch(input: Record<string, unknown>): SearchOptions {
  if (typeof input.query !== 'string' || input.query.length > 500 || !input.query.trim()) throw new WebError('Search query must contain 1 to 500 characters.')
  if (input.domains !== undefined && (!Array.isArray(input.domains) || input.domains.length > 10)) throw new WebError('Provide at most 10 search domains.')
  const domains = (input.domains ?? []) as unknown[]
  const hosts = domains.map((value) => {
    if (typeof value !== 'string' || !/^[\p{L}\p{N}.\p{M}-]{1,253}$/u.test(value.trim())) throw new WebError('Search domains must be hostnames without paths or credentials.')
    const host = publicWebUrl(`https://${value.trim()}`).hostname.replace(/\.$/, '')
    if (!/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(host)) throw new WebError('Invalid search domain.')
    return host
  })
  return { query: compact(input.query.normalize('NFC')), limit: integer(input.max_results, 6, 1, 10),
    region: choose(input.region, regions, 'region') ?? 'auto', recency: choose(input.recency, recencies, 'recency'), domains: [...new Set(hosts)].sort() }
}

function queryUrl(channel: Channel, input: SearchOptions, cn: boolean) {
  const host = channelHosts[channel]
  const limit = input.limit
  const scope = input.domains.map((domain) => `site:${domain}`).join(' OR ')
  const query = scope ? `${input.query} (${scope})` : input.query
  const url = new URL(`https://${host}${channel === 'brave' ? '/res/v1/web/search' : channel === 'duckduckgo' ? '/html/' : channel === 'sogou' ? '/web' : '/search'}`)
  url.searchParams.set(channel === 'sogou' ? 'query' : 'q', query)
  if (channel === 'brave') {
    url.searchParams.set('count', String(limit))
    if (cn) url.searchParams.set('search_lang', 'zh-hans')
    if (input.recency) url.searchParams.set('freshness', { day: 'pd', week: 'pw', month: 'pm', year: 'py' }[input.recency])
  } else if (channel === 'duckduckgo') {
    url.searchParams.set('kl', cn ? 'cn-zh' : 'wt-wt')
    if (input.recency) url.searchParams.set('df', { day: 'd', week: 'w', month: 'm', year: 'y' }[input.recency])
  } else if (channel.startsWith('bing-')) {
    url.searchParams.set('count', String(limit))
    url.searchParams.set('setlang', cn ? 'zh-cn' : 'en-us')
    if (input.recency) url.searchParams.set('filters', `ex1:"ez${{ day: '1', week: '2', month: '3', year: '5' }[input.recency]}"`)
  } else if (input.recency) {
    url.searchParams.set('tsn', { day: '1', week: '2', month: '3', year: '5' }[input.recency])
  }
  return url
}

function normalizeResultUrl(value: string, base: URL): URL | undefined {
  try {
    let url = publicWebUrl(value, base)
    for (let hop = 0; hop < 3; hop++) {
      const host = url.hostname.replace(/\.$/, '')
      let destination: string | null | undefined
      if (/(?:^|\.)bing\.com$/.test(host) && /^\/(?:ck\/a|aclick|alink\/link)/.test(url.pathname)) {
        destination = url.searchParams.get('u') ?? url.searchParams.get('url')
        if (destination?.startsWith('a1')) destination = Buffer.from(destination.slice(2), 'base64url').toString('utf8')
      } else if (/(?:^|\.)duckduckgo\.com$/.test(host) && /^\/l\/?$/.test(url.pathname)) {
        destination = url.searchParams.get('uddg')
      } else if (/(?:^|\.)(?:baidu|sogou)\.com$/.test(host) && /^\/(?:link|url|websearch\/art\.jsp)\b/.test(url.pathname)) {
        destination = url.searchParams.get('url') ?? url.searchParams.get('target') ?? url.searchParams.get('u')
      } else {
        if (url.href.length > 700) return
        for (const key of [...url.searchParams.keys()]) {
          if (tracking.test(key)) url.searchParams.delete(key)
          else if (credentialsInUrl.test(key)) return
        }
        return url
      }
      if (destination?.startsWith('http%')) destination = decodeURIComponent(destination)
      if (!destination || !/^https?:\/\//i.test(destination)) return // Do not follow opaque click trackers.
      url = publicWebUrl(destination)
    }
  } catch { /* Discard non-public or invalid result links. */ }
}

function normalizedResult(value: string, title: string, snippet: string, date: string, base: URL): SearchResult | undefined {
  const url = normalizeResultUrl(value, base)
  if (!url || !title.trim()) return
  return { url: url.href, domain: url.hostname, title: compact(title).slice(0, 180), snippet: compact(snippet).slice(0, 310) || undefined,
    date: date.match(/\b\d{4}-\d\d-\d\d\b/)?.[0] }
}

function htmlResults(channel: Channel, html: string, base: URL): SearchResult[] {
  const root = parseWebHtml(html)
  if (challengePage(root)) return []
  const bing = channel.startsWith('bing-')
  const ddg = channel === 'duckduckgo'
  const matches = [...elements(root)].filter((el) => bing ? hasClass(el, 'b_algo') : ddg
    ? hasClass(el, 'result') : ['vrwrap', 'rb', 'results', 'vrResult'].some((name) => hasClass(el, name)))
  const result: SearchResult[] = []
  const extract = (container: Element, link: Element, snippet: string) => {
    const time = findElement(container, (el) => el.tag === 'time' || hasClass(el, 'news_dt'))
    const date = time?.attrs.datetime || (time ? nodeText(time, true) : snippet.slice(0, 40))
    const item = normalizedResult(link.attrs['data-url'] || link.attrs['data-landurl'] || container.attrs['data-url'] || link.attrs.href || '',
      nodeText(link, true), snippet, date, base)
    if (item) result.push(item)
  }
  for (const container of matches.slice(0, 60)) {
    const headings = findElement(container, (el) => /^h[23]$/.test(el.tag))
    const link = ddg ? findElement(container, (el) => el.tag === 'a' && hasClass(el, 'result__a'))
      : headings && findElement(headings, (el) => el.tag === 'a' && Boolean(el.attrs.href))
    const summary = findElement(container, (el) => ddg ? hasClass(el, 'result__snippet') : el.tag === 'p' ||
      ['text-layout', 'str-text-info', 'ft', 'space-txt', 'text-layout2'].some((name) => hasClass(el, name)))
    if (link) extract(container, link, summary ? nodeText(summary, true) : '')
  }
  if (!result.length && ddg) {
    for (const link of [...elements(root)].filter((el) => el.tag === 'a' && hasClass(el, 'result__a')).slice(0, 30)) extract(link, link, '')
  }
  return result
}

function braveResults(text: string, base: URL): SearchResult[] {
  const response = JSON.parse(text) as { web?: { results?: Array<{ url?: unknown; title?: unknown; description?: unknown; page_age?: unknown }> } }
  if (!Array.isArray(response?.web?.results)) return []
  return response.web.results.slice(0, 40).flatMap((item) => {
    if (typeof item?.url !== 'string' || typeof item.title !== 'string') return []
    const clean = (value: string) => nodeText(parseWebHtml(value.slice(0, 4096)), true)
    return normalizedResult(item.url, clean(item.title), typeof item.description === 'string' ? clean(item.description) : '',
      typeof item.page_age === 'string' ? item.page_age : '', base) ?? []
  })
}

function filterResults(results: SearchResult[], input: SearchOptions, now: number) {
  const seen = new Set<string>()
  const maxAge = input.recency ? { day: 1, week: 7, month: 31, year: 366 }[input.recency] * 86_400_000 : undefined
  return results.filter(({ url, domain, date }) => {
    if (input.domains.length && !input.domains.some((host) => domain === host || domain.endsWith(`.${host}`))) return false
    const timestamp = date ? Date.parse(date) : NaN
    if (maxAge && Number.isFinite(timestamp) && timestamp < now - maxAge - 86_400_000) return false
    const canonical = new URL(url)
    canonical.searchParams.sort()
    const key = canonical.host.replace(/\.$/, '') + canonical.pathname.replace(/\/$/, '') + canonical.search
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, input.limit)
}

function delay(ms: number, signal: AbortSignal) {
  let timer: ReturnType<typeof setTimeout>
  return abortable(new Promise<void>((resolve) => { timer = setTimeout(resolve, ms) }), signal).finally(() => clearTimeout(timer))
}
async function withDeadline<T>(ms: number, parent: AbortSignal, run: (signal: AbortSignal) => Promise<T>) {
  parent.throwIfAborted()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new WebError('Web request timed out.')), ms)
  try { return await run(AbortSignal.any([parent, controller.signal])) } finally { clearTimeout(timer) }
}

function safeOutput(label: string, raw: string, secrets: Secrets, max: number) {
  const { content } = sanitizeToolOutput('web-content', label, raw, secrets)
  const marker = '\n\n[Web output truncated]'
  return content.length <= max ? content : content.slice(0, max - marker.length) + marker
}
function safeError(error: unknown, secrets: Secrets) {
  // Do not forward transport exceptions (URLs, proxy authorization, headers, etc.).
  return redactSecrets(error instanceof WebError ? error.message : 'Public web request failed.', secrets)
}

export class WebTools {
  readonly #cache = new Map<string, { expires: number; results: SearchResult[]; channel: Channel }>()
  constructor(private readonly options: WebOptions = {}) {}

  #now() { return (this.options.clock ?? Date.now)() }

  async search(input: Record<string, unknown>, signal: AbortSignal, extraSecrets: Secrets = []): Promise<WebResult> {
    let secrets = extraSecrets
    let activity = webActivity('web_search', input, secrets)
    try {
      signal.throwIfAborted()
      const args = parseSearch(input)
      const key = this.options.braveKey && await withDeadline(this.options.searchTimeoutMs ?? 6000, signal,
        (attempt) => abortable(this.options.braveKey!(), attempt)).catch(() => undefined)
      if (key) secrets = [...secrets, key]
      activity = webActivity('web_search', input, secrets)
      if (redactSecrets(args.query, secrets) !== args.query) throw new WebError('Search blocked because the query contains possible credentials. Remove sensitive data before searching.')
      signal.throwIfAborted()
      const cacheKey = JSON.stringify(args)
      let result = this.#cache.get(cacheKey)
      this.#cache.delete(cacheKey)
      if (result && result.expires <= this.#now()) result = undefined
      if (!result) {
        const cn = args.region === 'cn' || args.region === 'auto' && /\p{Script=Han}/u.test(args.query)
        const fetchChannel = (channel: Channel, parent: AbortSignal) => withDeadline(this.options.searchTimeoutMs ?? 6000, parent, async (attempt) => {
          const target = queryUrl(channel, args, cn)
          const page = await readWebDocument(target, attempt, this.options, channel === 'brave' && key
            ? { headers: { 'x-subscription-token': key, accept: 'application/json' } } : undefined)
          const text = decodeWebDocument(page)
          const rows = channel === 'brave' ? braveResults(text, page.url) : htmlResults(channel, text, page.url)
          const results = filterResults(rows, args, this.#now())
          if (!results.length) throw new WebError('Search channel returned no usable results.')
          return { expires: this.#now() + cacheTtl, results, channel }
        })
        if (key) result = await fetchChannel('brave', signal).catch(() => undefined)
        if (!result) {
          const stop = new AbortController()
          const race = AbortSignal.any([signal, stop.signal])
          // Chinese queries prefer mainland endpoints; other queries prefer the international
          // Bing index so results keep the requested language, with DuckDuckGo as a backup.
          const primary: Channel[] = cn ? ['bing-cn', 'sogou'] : ['bing-global', 'duckduckgo']
          const fallback: Channel[] = cn ? ['bing-global', 'duckduckgo'] : ['bing-cn', 'duckduckgo']
          const first = Promise.any(primary.map((channel) => fetchChannel(channel, race)))
          const stagger = Promise.race([delay(this.options.fallbackDelayMs ?? 350, race), first.then(() => race.throwIfAborted(), () => {})])
          try {
            result = await Promise.any([first, stagger.then(() => {
              race.throwIfAborted()
              return Promise.any(fallback.map((channel) => fetchChannel(channel, race)))
            })])
          } catch {
            signal.throwIfAborted()
            throw new WebError('No usable search results from the available channels. They may be unreachable, rate-limited, or require verification; try a different query or an official search key.')
          } finally { stop.abort() }
        }
      }
      this.#cache.set(cacheKey, result)
      if (this.#cache.size > cacheCapacity) this.#cache.delete(this.#cache.keys().next().value!)
      activity = { ...activity, resultCount: result.results.length }
      const filter = args.recency ? `, recency=${args.recency} (provider filter; dates are shown only when available)` : ''
      const raw = `Public web search (${channelHosts[result.channel]}${filter}): ${result.results.length} result(s)\n\n` + result.results
        .map((row, index) => `${index + 1}. ${row.title}\n   URL: ${row.url}\n   Source: ${row.domain}${row.date ? ` · ${row.date}` : ''}${row.snippet ? `\n   ${row.snippet}` : ''}`).join('\n\n')
      return { activity, output: safeOutput('web_search', raw, secrets, 13_500) }
    } catch (error) {
      signal.throwIfAborted()
      return { activity, output: '', error: safeError(error, secrets) }
    }
  }

  async fetch(input: Record<string, unknown>, signal: AbortSignal, extraSecrets: Secrets = []): Promise<WebResult> {
    const key = this.options.braveKey && await withDeadline(this.options.searchTimeoutMs ?? 6000, signal,
      (attempt) => abortable(this.options.braveKey!(), attempt)).catch(() => undefined)
    const secrets = key ? [...extraSecrets, key] : extraSecrets
    let activity = webActivity('web_fetch', input, secrets)
    try {
      if (typeof input.url !== 'string' || input.url.length > 4096) throw new WebError('Expected a public HTTP or HTTPS URL.')
      const max = integer(input.max_chars, 12_000, 1000, 30_000)
      const target = publicWebUrl(input.url)
      const checkTarget = (url: URL) => {
        if (redactSecrets(url.href, secrets) !== url.href || [...url.searchParams].some(([key, value]) =>
          credentialsInUrl.test(key) || redactSecrets(value, secrets) !== value)) {
          throw new WebError('Web fetch does not send URLs containing possible credentials.')
        }
      }
      const page = await withDeadline(this.options.fetchTimeoutMs ?? 15_000, signal,
        (attempt) => readWebDocument(target, attempt, this.options, { checkTarget }))
      const source = decodeWebDocument(page)
      let title = ''
      let text = source.trim()
      const html = /^(?:text\/html|application\/xhtml\+xml)\b/i.test(page.type) ||
        (!page.type && /^\s*(?:<!doctype\s+html|<(?:html|head|body|main|article|div|p)\b)/i.test(source))
      if (html) {
        const root = parseWebHtml(source)
        if (challengePage(root)) throw new WebError('This page requires human verification or blocks automated access. Try another public source.')
        ;({ title, text } = extractMarkdown(root, page.url))
        if (!text || text.length < 100 && /(?:enable javascript|requires javascript|javascript is required|启用\s*javascript|开启\s*javascript)/i.test(source)) {
          throw new WebError('No readable HTML body was found. This site may require JavaScript or serve an empty page; try another public source.')
        }
      }
      if (!text) throw new WebError('The website returned no readable content.')
      const finalUrl = new URL(page.url)
      for (const name of [...finalUrl.searchParams.keys()]) if (credentialsInUrl.test(name)) finalUrl.searchParams.delete(name)
      activity = { ...activity, label: cleanLabel(finalUrl.hostname, secrets, 180), title: title ? cleanLabel(title, secrets, 180) : undefined }
      return { activity, output: safeOutput('web_fetch', `Source: ${finalUrl.href}${title ? `\nTitle: ${title}` : ''}\n\n${text}`, secrets, max) }
    } catch (error) {
      signal.throwIfAborted()
      return { activity, output: '', error: safeError(error, secrets) }
    }
  }
}
