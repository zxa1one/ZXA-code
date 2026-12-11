import { Fragment, isValidElement, useMemo } from 'react'
import type { ReactNode } from 'react'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Download, FileCode2, FileJson, FileText, Terminal } from 'lucide-react'
import type { FileLocation } from '../../electron/engine/contracts'
import { chartFence } from '../../electron/engine/core/chart'
import { replyLinkType } from '../../electron/engine/reply-links'
import { cn } from '../lib/cn'
import { fileName } from '../lib/composer'
import { useI18n } from '../i18n/useI18n'
import { getDesktopBridge } from '../services/zEngine'
import { useAppStore } from '../store/useAppStore'
import { CodeBlock } from './CodeBlock'
import { ChartBlock } from './chat/charts/ChatChartCard'

type OpenLocation = (location: FileLocation) => void
type InlineCodeKind = 'path' | 'command' | 'code' | 'success' | 'danger'

const PATH_EXTENSIONS = /\.(?:tsx?|jsx?|mjs|cjs|jsonc?|ya?ml|toml|md|mdx|txt|sh|zsh|bash|fish|css|scss|less|html|xml|svg|png|jpe?g|ico|icns|dmg|exe|app|py|rs|go|java|kt|c|cc|cpp|h|hpp|rb|php|sql|env|conf|cfg|ini|lock|log|csv|pdf|docx?|zip|tar|gz)$/i

const COMMAND_PREFIX = /^(?:npm|npx|pnpm|yarn|bun|node|deno|git|gh|cd|ls|ll|cat|head|tail|grep|rg|find|fd|sed|awk|echo|printf|export|chmod|chown|mkdir|rm|cp|mv|ln|touch|curl|wget|tar|zip|unzip|ssh|scp|rsync|docker|kubectl|brew|apt|yum|pip|pip3|python|python3|uv|cargo|rustc|go|make|cmake|jq|mdfind|tree|pbcopy|pbpaste|caffeinate|say|open|osascript|cal|history|yes|md5|dig|ping|lsof|ps|kill|sudo|vi|vim|nano|code|cursor|zed|hbase|hdfs|zkServer\.sh|start-dfs\.sh|start-hbase\.sh|stop-hbase\.sh)(?:\s|$)/

function parseLocation(text: string): FileLocation | undefined {
  const match = /^(?![a-z][\w+.-]*:\/\/)(.+?):([1-9]\d*)(?::([1-9]\d*))?$/iu.exec(text)
  if (!match || (!/[./\\]/.test(match[1]) && !/^[A-Z][\w-]*$/.test(match[1]))) return
  const line = Number(match[2])
  const column = match[3] ? Number(match[3]) : undefined
  if (!Number.isSafeInteger(line) || (column !== undefined && !Number.isSafeInteger(column))) return
  return { path: match[1], line, column }
}

function classifyInlineCode(raw: string): InlineCodeKind {
  const text = raw.trim()
  if (!text) return 'code'
  // Real errors & destructive operations (red)
  if (
    /^(?:ERROR|FATAL|FAILED|FAILURE|DENIED|EACCES|ENOENT|EPERM|ETIMEDOUT|PANIC|CRITICAL|ERR_[A-Z0-9_]+|HTTP\s+[45]\d\d)$/i.test(text) ||
    /\brm\s+-[a-z]*[rf][a-z]*\s+(?:\/|~|\$HOME|\*)/i.test(text) ||
    /\b(?:mkfs|wipefs|dd\s+if=|git\s+push\s+--force|DROP\s+TABLE)\b/i.test(text)
  ) {
    return 'danger'
  }
  // Explicit success states (green)
  if (/^(?:PASS|PASSED|SUCCESS|OK|VALID|DONE|200\s+OK|0\s+failed|0\s+errors?)$/i.test(text)) {
    return 'success'
  }
  // Shell commands, pipelines, flags, or keystrokes (purple)
  if (
    COMMAND_PREFIX.test(text) ||
    /(?:^|\s)--?[a-zA-Z][\w-]*$/.test(text) && text.startsWith('-') ||
    /\s(?:\||&&|\|\||>>?|<<?)\s/.test(text) ||
    /^[\^⌘⌥⇧⌃][A-Za-z0-9.,/]+$/.test(text)
  ) {
    return 'command'
  }
  // File paths, directories, dotfiles, or filenames with known extensions (blue)
  if (!/\s/.test(text)) {
    if (
      /^(?:~\/|\.{1,2}\/|\/[\w.@+-]|[A-Za-z]:\\)/.test(text) ||
      /^(?:[\w.@+-]+\/)+[\w.@*+-]*$/.test(text) ||
      PATH_EXTENSIONS.test(text) ||
      /^\.(?:gitignore|env|zcode|claude|codex|npmrc|eslintrc|prettierrc|DS_Store)/.test(text)
    ) {
      return 'path'
    }
  }
  return 'code'
}

const inlineChipStyles: Record<InlineCodeKind, string> = {
  path: 'border-[var(--chat-inline-path-border)] bg-[var(--chat-inline-path-bg)] text-[var(--chat-inline-path)]',
  command: 'border-[var(--chat-inline-cmd-border)] bg-[var(--chat-inline-cmd-bg)] text-[var(--chat-inline-cmd)]',
  code: 'border-[var(--chat-inline-code-border)] bg-[var(--chat-inline-code-bg)] text-[var(--chat-inline-code)]',
  success: 'border-[var(--chat-inline-success-border)] bg-[var(--chat-inline-success-bg)] text-[var(--chat-inline-success)]',
  danger: 'border-[var(--chat-inline-danger-border)] bg-[var(--chat-inline-danger-bg)] text-[var(--chat-inline-danger)]',
}

function InlineCodeChip({ code, onOpenLocation }: { code: string; onOpenLocation?: OpenLocation }) {
  const { t } = useI18n()
  const location = onOpenLocation && parseLocation(code)
  if (location) {
    const name = fileName(location.path)
    const Icon = /\.(jsonc?|ya?ml|toml)$/i.test(name) ? FileJson
      : /\.(sh|zsh|bash|fish)$/i.test(name) ? Terminal
      : /\.(mdx?|txt|rst)$/i.test(name) ? FileText : FileCode2
    return (
      <button
        type="button"
        onClick={() => onOpenLocation?.(location)}
        title={t('markdown.openLocation', { location: code })}
        aria-label={t('markdown.openLocation', { location: code })}
        data-inline-code
        className="mx-[1px] inline-flex max-w-full items-center gap-1 rounded-[5px] border border-[var(--chat-inline-path-border)] bg-[var(--chat-inline-path-bg)] px-1.5 py-[1px] align-baseline font-mono text-[0.84em] leading-[1.45] text-[var(--chat-inline-path)] transition-colors hover:border-line-focus hover:bg-hover"
      >
        <Icon size={11.5} className="shrink-0 opacity-85" aria-hidden="true" />
        <span className="min-w-0 max-w-[200px] truncate">{name}</span>
        <span className="shrink-0 text-muted-fg">{t('markdown.locationLine', { line: location.line })}</span>
      </button>
    )
  }

  const kind = classifyInlineCode(code)
  return (
    <code
      data-code-kind={kind}
      className={`mx-[1px] rounded-[5px] border px-[5px] py-[1px] font-mono text-[0.85em] leading-[1.45] [overflow-wrap:anywhere] ${inlineChipStyles[kind]}`}
    >
      {code}
    </code>
  )
}

export function InlineText({ text, onOpenLocation }: { text: string; onOpenLocation?: OpenLocation }) {
  const tokens = useMemo(
    () => text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g).filter(Boolean),
    [text],
  )

  return (
    <>
      {tokens.map((token, index) => {
        if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
          return <InlineCodeChip key={`${token}-${index}`} code={token.slice(1, -1)} onOpenLocation={onOpenLocation} />
        }
        if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
          return (
            <strong key={`${token}-${index}`} className="font-semibold text-[var(--chat-strong)]">
              {token.slice(2, -2)}
            </strong>
          )
        }
        if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
          return (
            <em key={`${token}-${index}`} className="italic">
              {token.slice(1, -1)}
            </em>
          )
        }
        return <Fragment key={`${token}-${index}`}>{token}</Fragment>
      })}
    </>
  )
}

function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children)
  return ''
}

export function answerPlainText(content: string) {
  return content
    .replace(/\r\n/g, '\n')
    .replace(/^```[^\n]*\n([\s\S]*?)^```\s*$/gm, (_, code: string) => code.replace(/\n$/, ''))
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^---+\s*$/gm, '')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/(^|[^\w])\*([^*\n]+)\*(?!\w)/g, '$1$2')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function MarkdownMessage({ content, onOpenLocation, onSaveReplyFile, assistantProse = false, interactiveCharts = false, streaming = false }: {
  content: string
  onOpenLocation?: OpenLocation
  onSaveReplyFile?: (href: string) => Promise<void>
  assistantProse?: boolean
  interactiveCharts?: boolean
  streaming?: boolean
}) {
  const { t } = useI18n()
  const linkStyle = 'text-[var(--chat-link)] underline decoration-[var(--chat-link)]/40 underline-offset-[3px] transition-colors hover:decoration-[var(--chat-link)]'
  const components = useMemo<Components>(() => ({
    h1: ({ children }) => (
      <h1 className="mb-3 mt-7 text-[1.45em] font-bold leading-[1.35] text-[var(--chat-heading)] first:mt-0">
        {children}
      </h1>
    ),
    h2: ({ children }) => (
      <h2 className="mb-2.5 mt-6 text-[1.28em] font-bold leading-[1.4] text-[var(--chat-heading)] first:mt-0">
        {children}
      </h2>
    ),
    h3: ({ children }) => (
      <h3 className="mb-2 mt-5 text-[1.16em] font-bold leading-[1.45] text-[var(--chat-heading)] first:mt-0">
        {children}
      </h3>
    ),
    h4: ({ children }) => (
      <h4 className="mb-1.5 mt-4 text-[1.08em] font-bold leading-[1.5] text-[var(--chat-heading)] first:mt-0">
        {children}
      </h4>
    ),
    p: ({ children, node }) => {
      const content = node?.children.filter((child) => child.type !== 'text' || child.value.trim())
      const wholeParagraphBold = content?.length === 1 && content[0].type === 'element' &&
        (content[0].tagName === 'strong' || content[0].tagName === 'b')
      return (
        <p className={cn('whitespace-pre-wrap break-words text-[14.5px] text-[var(--chat-prose)] first:mt-0',
          assistantProse ? 'leading-[1.75]' : 'leading-[1.78]',
          wholeParagraphBold ? 'markdown-bold-paragraph mt-5' : assistantProse ? 'mt-4' : 'mt-3')}>
          {children}
        </p>
      )
    },
    em: ({ children }) => (
      <em className="italic text-[var(--chat-prose)]">{children}</em>
    ),
    del: ({ children }) => (
      <del className="line-through text-muted-fg">{children}</del>
    ),
    a: ({ href, children }) => {
      if (!href) return <span>{children}</span>
      const kind = replyLinkType(href)
      if (kind === 'file' && onSaveReplyFile) {
        return (
          <button type="button" title={t('markdown.saveFile')} className={linkStyle + ' text-left'}
            onClick={() => { void onSaveReplyFile(href) }}>
            <Download aria-hidden="true" size={13} className="mr-1 inline align-[-2px]" />{children}
          </button>
        )
      }
      return (
        <a href={href} target="_blank" rel="noreferrer" className={linkStyle}
          onClick={kind === 'web' ? (event) => {
            const desktop = getDesktopBridge()
            if (!desktop) return
            event.preventDefault()
            void desktop.openExternal(href).catch(() => useAppStore.getState().reportError(t('markdown.openLinkFailed')))
          } : undefined}>
          {children}
        </a>
      )
    },
    ul: ({ children }) => (
      <ul className="mt-2.5 list-disc space-y-2 pl-5 text-[14.5px] leading-[1.75] text-[var(--chat-prose)] marker:text-[var(--chat-bullet)] first:mt-0 [&_ul]:mt-1.5 [&_ul]:list-[circle] [&_ul]:space-y-1.5 [&_ol]:mt-1.5">
        {children}
      </ul>
    ),
    ol: ({ children }) => (
      <ol className="mt-2.5 list-decimal space-y-2 pl-5 text-[14.5px] leading-[1.75] text-[var(--chat-prose)] marker:text-[13px] marker:text-muted-fg first:mt-0 [&_ul]:mt-1.5 [&_ol]:mt-1.5 [&_ol]:space-y-1.5">
        {children}
      </ol>
    ),
    li: ({ children }) => (
      <li className="min-w-0 break-words pl-0.5 [&>p]:mt-1.5 [&>p:first-child]:mt-0">
        {children}
      </li>
    ),
    blockquote: ({ children }) => (
      <blockquote className="my-3.5 rounded-r-[6px] border-l-2 border-line-muted bg-muted px-3.5 py-2 text-[14px] leading-[1.75] text-secondary [&>p]:mt-1.5 [&>p:first-child]:mt-0">
        {children}
      </blockquote>
    ),
    hr: () => <hr className="my-5 border-0 border-t border-line" />,
    table: ({ children }) => (
      <div className="my-4 overflow-x-auto rounded-[var(--radius-control)] border border-line-strong">
        <table className="w-full border-collapse text-left text-[13.5px] leading-[1.6] text-[var(--chat-prose)]">
          {children}
        </table>
      </div>
    ),
    thead: ({ children }) => (
      <thead className="border-b border-line-strong bg-surface text-[12.5px] font-semibold text-[var(--chat-heading)]">
        {children}
      </thead>
    ),
    tbody: ({ children }) => <tbody className="divide-y divide-line">{children}</tbody>,
    tr: ({ children }) => <tr className="transition-colors hover:bg-soft/60">{children}</tr>,
    th: ({ children }) => <th className="px-3 py-2 font-semibold">{children}</th>,
    td: ({ children }) => <td className="px-3 py-2 align-top">{children}</td>,
    pre: ({ children }) => {
      const child = Array.isArray(children) ? children[0] : children
      if (isValidElement<{ className?: string; children?: ReactNode }>(child)) {
        const match = /language-([\w-]+)/.exec(child.props.className ?? '')
        const code = nodeText(child.props.children).replace(/\n$/, '')
        if (interactiveCharts && match?.[1] === chartFence) return <ChartBlock source={code} streaming={streaming} />
        return <CodeBlock language={match?.[1] ?? ''} code={code} />
      }
      return <CodeBlock language="" code={nodeText(children).replace(/\n$/, '')} />
    },
    code: ({ children }) => (
      <InlineCodeChip code={nodeText(children)} onOpenLocation={onOpenLocation} />
    ),
  }), [assistantProse, interactiveCharts, onOpenLocation, onSaveReplyFile, streaming, t])

  return (
    <div data-answer-copy="" className="min-w-0 text-[14.5px]">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} urlTransform={(href, key) =>
        key === 'href' && onSaveReplyFile && replyLinkType(href) === 'file' ? href : defaultUrlTransform(href)}>
        {content}
      </ReactMarkdown>
    </div>
  )
}
