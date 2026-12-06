import { Fragment, isValidElement, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, Code2, Copy, FileCode2, FileJson, FileText, Terminal } from 'lucide-react'
import { Highlight } from 'prism-react-renderer'
import type { Language, PrismTheme } from 'prism-react-renderer'
import type { FileLocation } from '../../electron/engine/contracts'
import { fileName } from '../lib/composer'
import { useI18n } from '../i18n/useI18n'
import { MotionButton } from './ui/MotionButton'

type OpenLocation = (location: FileLocation) => void
type InlineCodeKind = 'path' | 'command' | 'code'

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
  // Shell commands, pipelines, flags, or keystrokes
  if (
    COMMAND_PREFIX.test(text) ||
    /(?:^|\s)--?[a-zA-Z][\w-]*$/.test(text) && text.startsWith('-') ||
    /\s(?:\||&&|\|\||>>?|<<?)\s/.test(text) ||
    /^[\^⌘⌥⇧⌃][A-Za-z0-9.,/]+$/.test(text)
  ) {
    return 'command'
  }
  // File paths, directories, dotfiles, or filenames with known extensions (no spaces)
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

const codeTheme: PrismTheme = {
  plain: {
    color: 'var(--text-code)',
    backgroundColor: 'transparent',
  },
  styles: [
    {
      types: ['comment', 'prolog', 'doctype', 'cdata'],
      style: { color: 'var(--syntax-comment)', fontStyle: 'italic' },
    },
    {
      types: ['punctuation'],
      style: { color: 'var(--syntax-punctuation)' },
    },
    {
      types: ['namespace'],
      style: { opacity: 0.78 },
    },
    {
      types: ['property', 'tag', 'constant', 'symbol', 'deleted'],
      style: { color: 'var(--syntax-tag)' },
    },
    {
      types: ['boolean', 'number'],
      style: { color: 'var(--syntax-number)' },
    },
    {
      types: ['selector', 'attr-name', 'string', 'char', 'builtin', 'inserted'],
      style: { color: 'var(--syntax-string)' },
    },
    {
      types: ['operator', 'entity', 'url', 'variable'],
      style: { color: 'var(--syntax-punctuation)' },
    },
    {
      types: ['atrule', 'attr-value', 'function', 'class-name'],
      style: { color: 'var(--syntax-function)' },
    },
    {
      types: ['keyword'],
      style: { color: 'var(--syntax-keyword)' },
    },
    {
      types: ['regex', 'important'],
      style: { color: 'var(--syntax-number)' },
    },
  ],
}

const languageAliases: Record<string, Language> = {
  ts: 'tsx',
  typescript: 'tsx',
  js: 'jsx',
  javascript: 'jsx',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  jsonc: 'json',
  yml: 'yaml',
  text: 'plain',
  '': 'plain',
}

const languageLabels: Record<string, string> = {
  bash: 'Bash',
  sh: 'Shell',
  shell: 'Shell',
  zsh: 'Zsh',
  ts: 'TypeScript',
  tsx: 'TSX',
  typescript: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JSX',
  javascript: 'JavaScript',
  json: 'JSON',
  jsonc: 'JSON',
  yaml: 'YAML',
  yml: 'YAML',
  py: 'Python',
  python: 'Python',
  sql: 'SQL',
  css: 'CSS',
  html: 'HTML',
  xml: 'XML',
  md: 'Markdown',
  markdown: 'Markdown',
  diff: 'Diff',
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const resetTimer = useRef<number | null>(null)
  const normalizedLanguage = language.toLowerCase()
  const isShell = ['bash', 'sh', 'shell', 'zsh', 'fish'].includes(normalizedLanguage)
  const displayLanguage = languageLabels[normalizedLanguage] ?? (language || t('markdown.code'))

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      if (resetTimer.current) window.clearTimeout(resetTimer.current)
      resetTimer.current = window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="my-4 overflow-hidden rounded-[var(--radius-control)] border border-line-strong bg-sidebar">
      <div className="flex h-[34px] items-center justify-between border-b border-line bg-surface pl-3 pr-2">
        <span className="flex items-center gap-1.5 font-mono text-[12px] tracking-[0.02em] text-muted-fg">
          {isShell ? <Terminal size={12.5} aria-hidden="true" /> : <Code2 size={12.5} aria-hidden="true" />}
          {displayLanguage}
        </span>
        <MotionButton
          type="button"
          onClick={copyCode}
          aria-label={t('markdown.copyCode')}
          className="flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary"
        >
          {copied ? <Check size={11.5} /> : <Copy size={11.5} />}
          {copied ? t('chat.copied') : t('chat.copy')}
        </MotionButton>
      </div>
      <Highlight
        theme={codeTheme}
        code={code}
        language={languageAliases[normalizedLanguage] ?? (normalizedLanguage as Language)}
      >
        {({ className, style, tokens, getLineProps, getTokenProps }) => (
          <pre
            className={`${className} overflow-x-auto p-3.5 font-mono text-[13px] leading-[1.72]`}
            style={{ ...style, background: 'transparent' }}
          >
            {tokens.map((line, lineIndex) => (
              <div key={lineIndex} {...getLineProps({ line })}>
                {line.map((token, tokenIndex) => (
                  <span key={tokenIndex} {...getTokenProps({ token })} />
                ))}
              </div>
            ))}
          </pre>
        )}
      </Highlight>
    </div>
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

export function MarkdownMessage({ content, onOpenLocation }: { content: string; onOpenLocation?: OpenLocation }) {
  const components = useMemo<Components>(() => ({
    h1: ({ children }) => (
      <h1 className="mt-6 mb-2.5 text-[19px] font-semibold leading-[1.35] tracking-[-0.02em] text-[var(--chat-heading)] first:mt-0">
        {children}
      </h1>
    ),
    h2: ({ children }) => (
      <h2 className="mt-5 mb-2 text-[16.5px] font-semibold leading-[1.4] tracking-[-0.015em] text-[var(--chat-heading)] first:mt-0">
        {children}
      </h2>
    ),
    h3: ({ children }) => (
      <h3 className="mt-[18px] mb-1.5 text-[15px] font-semibold leading-[1.45] tracking-[-0.01em] text-[var(--chat-heading)] first:mt-0">
        {children}
      </h3>
    ),
    h4: ({ children }) => (
      <h4 className="mt-3.5 mb-1 text-[14.5px] font-semibold leading-[1.5] text-[var(--chat-heading)] first:mt-0">
        {children}
      </h4>
    ),
    p: ({ children }) => (
      <p className="mt-3 whitespace-pre-wrap break-words text-[14.5px] leading-[1.78] text-[var(--chat-prose)] first:mt-0">
        {children}
      </p>
    ),
    strong: ({ children }) => (
      <strong className="font-semibold text-[var(--chat-strong)]">{children}</strong>
    ),
    em: ({ children }) => (
      <em className="italic text-[var(--chat-prose)]">{children}</em>
    ),
    del: ({ children }) => (
      <del className="line-through text-muted-fg">{children}</del>
    ),
    a: ({ href, children }) => (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="text-[var(--chat-link)] underline decoration-[var(--chat-link)]/40 underline-offset-[3px] transition-colors hover:decoration-[var(--chat-link)]"
      >
        {children}
      </a>
    ),
    ul: ({ children }) => (
      <ul className="mt-2.5 list-disc space-y-2 pl-5 text-[14.5px] leading-[1.75] text-[var(--chat-prose)] marker:text-[var(--chat-bullet)] first:mt-0 [&_ul]:mt-1.5 [&_ul]:list-[circle] [&_ul]:space-y-1.5 [&_ol]:mt-1.5">
        {children}
      </ul>
    ),
    ol: ({ children }) => (
      <ol className="mt-2.5 list-decimal space-y-2 pl-5 text-[14.5px] leading-[1.75] text-[var(--chat-prose)] marker:font-mono marker:text-[13px] marker:text-muted-fg first:mt-0 [&_ul]:mt-1.5 [&_ol]:mt-1.5 [&_ol]:space-y-1.5">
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
        return <CodeBlock language={match?.[1] ?? ''} code={code} />
      }
      return <CodeBlock language="" code={nodeText(children).replace(/\n$/, '')} />
    },
    code: ({ children }) => (
      <InlineCodeChip code={nodeText(children)} onOpenLocation={onOpenLocation} />
    ),
  }), [onOpenLocation])

  return (
    <div data-answer-copy="" className="min-w-0">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  )
}
