import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { checkServerIdentity } from 'node:tls'
import { Agent, ProxyAgent, fetch as undiciFetch } from 'undici'
import ipaddr from 'ipaddr.js'

const maxBytes = 2 * 1024 * 1024
const redirectStatuses = new Set([301, 302, 303, 307, 308])
export const credentialsInUrl = /^(?:api[_-]?key|key|secret|password|passwd|token|access[_-]?token|auth|auth[_-]?token|signature|sig|x-amz-.+|x-goog-.+)$/i

export interface WebRequestPolicy {
  headers?: Record<string, string>
  checkTarget?: (target: URL) => void
}
const extraV4 = ipaddr.IPv4.parseCIDR('198.18.0.0/15')
const globalV6 = ipaddr.IPv6.parseCIDR('2000::/3')
const specialV6 = ['2001::/23', '3fff::/20'].map((range) => ipaddr.IPv6.parseCIDR(range))

export type ResolveSystemProxy = (url: string) => Promise<string>
export type DnsLookup = (hostname: string, options: { all: true }) => Promise<Array<{ address: string; family: number }>>
export type WebFetcher = (url: string, options: RequestInit) => Promise<Response>
export interface WebNetworkOptions {
  fetcher?: WebFetcher
  dnsLookup?: DnsLookup
  resolveSystemProxy?: ResolveSystemProxy
  env?: NodeJS.ProcessEnv
}

export class WebError extends Error {}

// Race DNS, proxy selection, mock transports and body reads against the same deadline.
export function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
    void work.then((value) => {
      signal.removeEventListener('abort', stop)
      resolve(value)
    }, (error) => {
      signal.removeEventListener('abort', stop)
      reject(error)
    })
  })
}

function hostname(url: URL) {
  return url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
}

export function publicWebUrl(value: string, base?: URL) {
  let url: URL
  try { url = new URL(value, base) } catch { throw new WebError('Expected a valid public HTTP or HTTPS URL.') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 4096) {
    throw new WebError('Only public HTTP(S) URLs without embedded credentials are supported.')
  }
  if (url.port && url.port !== '80' && url.port !== '443') throw new WebError('Public web requests only support ports 80 and 443.')
  const host = hostname(url)
  if (isIP(host) ? !publicIp(host) : (!host.includes('.') || /(?:^|\.)(?:localhost|local|internal|localdomain|home\.arpa|onion)$/.test(host))) {
    throw new WebError('Blocked a local, private, or reserved web destination.')
  }
  url.hash = ''
  return url
}

function isFakeIp(value: string): boolean {
  if (isIP(value) !== 4 || value.includes('%')) return false
  const address = ipaddr.process(value)
  return address instanceof ipaddr.IPv4 && address.match(extraV4)
}

function publicIp(value: string): boolean {
  if (!isIP(value) || value.includes('%')) return false
  const address = ipaddr.process(value)
  if (address.range() !== 'unicast') return false
  return address instanceof ipaddr.IPv4
    ? !address.match(extraV4)
    : address.match(globalV6) && !specialV6.some((range) => address.match(range))
}

async function resolvePublic(url: URL, dnsLookup: DnsLookup, signal: AbortSignal): Promise<{ addresses: string[]; fakeIp: boolean }> {
  const host = hostname(url)
  const family = isIP(host)
  if (family) {
    if (!publicIp(host)) throw new WebError('Blocked DNS resolution to a local, private, or reserved destination.')
    return { addresses: [host], fakeIp: false }
  }
  const addresses = await abortable(dnsLookup(host, { all: true }), signal)
  if (!addresses.length || addresses.some(({ address, family }) => isIP(address) !== family || (!publicIp(address) && !isFakeIp(address)))) {
    throw new WebError('Blocked DNS resolution to a local, private, or reserved destination.')
  }
  const fakeIp = addresses.some(({ address }) => isFakeIp(address))
  return { addresses: [...new Set(addresses.map(({ address }) => address))], fakeIp }
}

function noProxy(url: URL, exceptions: string) {
  const name = hostname(url)
  const port = url.port || (url.protocol === 'https:' ? '443' : '80')
  return exceptions.split(/[,\s]+/).some((entry) => {
    if (entry === '*') return true
    const match = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(entry)
    const suffix = (match?.[1] ?? entry).toLowerCase().replace(/^\*?\.|^\[|\]$|\.$/g, '')
    return Boolean(suffix && (!match?.[2] || port === match[2]) && (name === suffix || name.endsWith(`.${suffix}`)))
  })
}

function proxyUri(value: string) {
  let url: URL
  try { url = new URL(value.includes('://') ? value : `http://${value}`) } catch { throw new WebError('Invalid web proxy configuration.') }
  if (!['http:', 'https:', 'socks5:', 'socks:'].includes(url.protocol) || !url.hostname ||
    url.pathname !== '/' && url.pathname !== '' || url.search || url.hash) throw new WebError('Unsupported web proxy configuration.')
  return url.href
}

export async function webProxyRoutes(url: URL, options: WebNetworkOptions, signal: AbortSignal): Promise<Array<string | undefined>> {
  const env = options.env ?? process.env
  if (noProxy(url, env.no_proxy ?? env.NO_PROXY ?? '')) return [undefined]
  const http = env.http_proxy ?? env.HTTP_PROXY
  const proxy = url.protocol === 'https:' ? env.https_proxy ?? env.HTTPS_PROXY ?? http : http
  if (proxy) return [proxyUri(proxy)]
  if (!options.resolveSystemProxy) return [undefined]
  // Chromium PAC returns an ordered list such as "PROXY host:port; DIRECT".
  const resolution = await abortable(options.resolveSystemProxy(url.href), signal)
  const routes = resolution.split(';').flatMap<string | undefined>((entry) => {
    if (entry.trim() === 'DIRECT') return [undefined]
    const match = /^\s*(PROXY|HTTPS|SOCKS5)\s+(\S+)\s*$/.exec(entry)
    if (!match) return []
    const scheme = { PROXY: 'http', HTTPS: 'https', SOCKS5: 'socks5' }[match[1]]
    return [proxyUri(`${scheme}://${match[2]}`)]
  })
  if (!routes.length) throw new WebError('The system did not provide a supported web proxy route.')
  return [...new Set(routes)].slice(0, 4)
}

export function pinnedWebTarget(url: URL, address: string) {
  const target = new URL(url)
  target.hostname = isIP(address) === 6 ? `[${address}]` : address
  return { target, host: url.host, tlsName: hostname(url) }
}

async function pinnedRequest(url: URL, resolution: { addresses: string[]; fakeIp: boolean }, init: RequestInit, options: WebNetworkOptions) {
  const signal = init.signal!
  const routes = await webProxyRoutes(url, options, signal)
  const timeout = 6000
  const tlsName = hostname(url)
  for (const proxy of routes) {
    // When using an HTTP/SOCKS proxy or a local TUN Fake-IP (198.18.0.0/15), send the validated
    // public hostname so proxy routing rules and TLS SNI work normally.
    if (proxy || resolution.fakeIp) {
      signal.throwIfAborted()
      const requestTls = { servername: isIP(tlsName) ? '' : tlsName, timeout }
      const agent = proxy
        ? new ProxyAgent({ uri: proxy, proxyTunnel: true, requestTls, proxyTls: { timeout } })
        : new Agent({ connect: requestTls, connections: 1 })
      try {
        const response = await abortable(undiciFetch(url, {
          method: 'GET', redirect: 'manual', headers: init.headers as Record<string, string>, signal, dispatcher: agent,
          referrerPolicy: 'no-referrer', credentials: 'omit',
        }), signal)
        return { response: response as unknown as Response, dispose: () => { void agent.destroy().catch(() => {}) } }
      } catch {
        void agent.destroy().catch(() => {})
        signal.throwIfAborted()
      }
      continue
    }
    // Direct connection with real public IPs: pin literal IP to prevent DNS rebinding while keeping TLS hostname verification.
    const ordered = [...resolution.addresses].sort((a, b) => isIP(a) - isIP(b)).slice(0, 4)
    for (const address of ordered) {
      signal.throwIfAborted()
      const { target, host } = pinnedWebTarget(url, address)
      const requestTls = { servername: isIP(tlsName) ? '' : tlsName, timeout,
        checkServerIdentity: (_name: string, cert: Parameters<typeof checkServerIdentity>[1]) => checkServerIdentity(tlsName, cert),
      }
      const agent = new Agent({ connect: requestTls, connections: 1 })
      const dispatcher = agent.compose((dispatch) => (request, handler) => dispatch({
        ...request, headers: { ...request.headers, host },
      }, handler))
      try {
        const response = await abortable(undiciFetch(target, {
          method: 'GET', redirect: 'manual', headers: init.headers as Record<string, string>, signal, dispatcher,
          referrerPolicy: 'no-referrer', credentials: 'omit',
        }), signal)
        return { response: response as unknown as Response, dispose: () => { void agent.destroy().catch(() => {}) } }
      } catch {
        void agent.destroy().catch(() => {})
        signal.throwIfAborted()
      }
    }
  }
  throw new WebError('Could not connect to the public website via the available network routes.')
}

async function responseBytes(response: Response, signal: AbortSignal) {
  if (Number(response.headers.get('content-length')) > maxBytes) throw new WebError('Web response exceeds the 2 MiB limit.')
  const reader = response.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let size = 0
  let complete = false
  try {
    while (true) {
      const { done, value } = await abortable(reader.read(), signal)
      if (done) { complete = true; break }
      size += value.byteLength
      if (size > maxBytes) throw new WebError('Web response exceeds the 2 MiB limit.')
      chunks.push(value)
    }
    return Buffer.concat(chunks, size)
  } finally {
    if (!complete) void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export interface WebDocument { url: URL; type: string; bytes: Buffer }

export async function readWebDocument(
  target: URL, signal: AbortSignal, options: WebNetworkOptions,
  policy: WebRequestPolicy = {},
): Promise<WebDocument> {
  let url = target
  for (let hop = 0; hop <= 5; hop++) {
    signal.throwIfAborted()
    policy.checkTarget?.(url)
    const resolution = await resolvePublic(url, options.dnsLookup ?? lookup, signal)
    const init: RequestInit = { method: 'GET', redirect: 'manual', signal, headers: {
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      accept: 'text/html, text/markdown, text/plain, application/json, application/xml;q=0.9',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      ...policy.headers,
    } }
    const { response, dispose } = options.fetcher
      ? { response: await abortable(options.fetcher(url.href, init), signal), dispose: () => {} }
      : await pinnedRequest(url, resolution, init, options)
    try {
      if (redirectStatuses.has(response.status)) {
        const location = response.headers.get('location')
        if (policy.headers) throw new WebError('Search API redirects are not followed.')
        if (hop === 5 || !location) throw new WebError('Web redirect limit exceeded or redirect has no destination.')
        url = publicWebUrl(location, url)
        continue
      }
      if (response.status !== 200) throw new WebError(response.status === 403 || response.status === 429
        ? `HTTP ${response.status}: website blocked or rate-limited automated access.`
        : `Website returned HTTP ${response.status}.`)
      const type = response.headers.get('content-type') ?? ''
      if (type && !/^(?:text\/(?:html|plain|markdown|xml)|application\/(?:json|xml|[\w.+-]+\+(?:json|xml)))(?:\s*;|$)/i.test(type)) {
        throw new WebError('Unsupported web response type. Only HTML, Markdown, plain text, JSON and XML are supported.')
      }
      return { url, type, bytes: await responseBytes(response, signal) }
    } finally {
      if (response.body && !response.body.locked && !response.bodyUsed) void response.body.cancel().catch(() => {})
      dispose()
    }
  }
  throw new WebError('Web redirect limit exceeded.')
}
