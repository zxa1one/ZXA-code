import { Fragment, useMemo, useRef, useState } from 'react'
import { Check, Copy, FileCode2, FileJson, FileText, Terminal } from 'lucide-react'
import { Highlight } from 'prism-react-renderer'
import type { Language, PrismTheme } from 'prism-react-renderer'
import type { FileLocation } from '../../electron/engine/contracts'
import { fileName } from '../lib/composer'
import { useI18n } from '../i18n/useI18n'
import { MotionButton } from './ui/MotionButton'

type OpenLocation = (location: FileLocation) => void

type Block =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'unordered-list'; items: string[] }
  | { type: 'ordered-list'; items: string[] }
  | { type: 'quote'; text: string }
  | { type: 'code'; language: string; code: string }
  | { type: 'rule' }

function parseMarkdown(source: string): Block[] {
  const lines = source.split('\n')
  const blocks: Block[] = []
  let index = 0
  let paragraph: string[] = []

  const flushParagraph = () => {
    if (!paragraph.length) return
    blocks.push({ type: 'paragraph', text: paragraph.join('\n') })
    paragraph = []
  }

  while (index < lines.length) {
    const line = lines[index]

    if (line.trimStart().startsWith('```')) {
      flushParagraph()
      const language = line.trim().replace(/^```/, '').trim()
      const codeLines: string[] = []
      index += 1
      while (index < lines.length && !lines[index].trimStart().startsWith('```')) {
        codeLines.push(lines[index])
        index += 1
      }
      if (index < lines.length) index += 1
      blocks.push({ type: 'code', language, code: codeLines.join('\n') })
      continue
    }

    if (!line.trim()) {
      flushParagraph()
      index += 1
      continue
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.*)$/)
    if (headingMatch) {
      flushParagraph()
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2],
      })
      index += 1
      continue
    }

    if (/^[-*]\s+/.test(line)) {
      flushParagraph()
      const items: string[] = []
      while (index < lines.length && /^[-*]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^[-*]\s+/, ''))
        index += 1
      }
      blocks.push({ type: 'unordered-list', items })
      continue
    }

    if (/^\d+\.\s+/.test(line)) {
      flushParagraph()
      const items: string[] = []
      while (index < lines.length && /^\d+\.\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\d+\.\s+/, ''))
        index += 1
      }
      blocks.push({ type: 'ordered-list', items })
      continue
    }

    if (/^>\s?/.test(line)) {
      flushParagraph()
      const quoteLines: string[] = []
      while (index < lines.length && /^>\s?/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^>\s?/, ''))
        index += 1
      }
      blocks.push({ type: 'quote', text: quoteLines.join('\n') })
      continue
    }

    if (/^---+$/.test(line.trim())) {
      flushParagraph()
      blocks.push({ type: 'rule' })
      index += 1
      continue
    }

    paragraph.push(line)
    index += 1
  }

  flushParagraph()
  return blocks
}

function parseLocation(text: string): FileLocation | undefined {
  const match = /^(?![a-z][\w+.-]*:\/\/)(.+?):([1-9]\d*)(?::([1-9]\d*))?$/iu.exec(text)
  if (!match || !/[./\\]/.test(match[1]) && !/^[A-Z][\w-]*$/.test(match[1])) return
  const line = Number(match[2])
  const column = match[3] ? Number(match[3]) : undefined
  if (!Number.isSafeInteger(line) || (column !== undefined && !Number.isSafeInteger(column))) return
  return { path: match[1], line, column }
}

export function InlineText({ text, onOpenLocation }: { text: string; onOpenLocation?: OpenLocation }) {
  const { t } = useI18n()
  const tokens = useMemo(
    () => text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).filter(Boolean),
    [text],
  )

  return (
    <>
      {tokens.map((token, index) => {
        if (token.startsWith('`') && token.endsWith('`')) {
          const code = token.slice(1, -1)
          const location = onOpenLocation && parseLocation(code)
          if (location) {
            const name = fileName(location.path)
            const Icon = /\.(jsonc?|ya?ml|toml)$/i.test(name) ? FileJson
              : /\.(sh|zsh|bash|fish)$/i.test(name) ? Terminal
              : /\.(mdx?|txt|rst)$/i.test(name) ? FileText : FileCode2
            return (
              <button
                key={index} type="button" onClick={() => onOpenLocation?.(location)}
                title={t('markdown.openLocation', { location: code })}
                aria-label={t('markdown.openLocation', { location: code })}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-line bg-[var(--chat-pill-surface)] px-1.5 py-px align-middle font-mono text-[0.86em] leading-5 text-[var(--chat-link)] transition-colors hover:border-line-focus hover:bg-hover"
              >
                <Icon size={12} className="shrink-0" aria-hidden="true" />
                <span className="min-w-0 max-w-[180px] truncate">{name}</span>
                <span className="shrink-0 text-muted-fg">{t('markdown.locationLine', { line: location.line })}</span>
              </button>
            )
          }
          return (
            <code
              key={`${token}-${index}`}
              className="rounded-[4px] bg-[var(--chat-pill-surface)] px-1.5 py-[1px] font-mono text-[0.91em] text-primary [overflow-wrap:anywhere]"
            >
              {code}
            </code>
          )
        }
        if (token.startsWith('**') && token.endsWith('**')) {
          return (
            <strong key={`${token}-${index}`} className="font-semibold text-primary">
              {token.slice(2, -2)}
            </strong>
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
      style: { opacity: 0.75 },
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

function CodeBlock({ language, code }: { language: string; code: string }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const resetTimer = useRef<number | null>(null)
  const normalizedLanguage = language.toLowerCase()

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
    <div className="my-3 overflow-hidden rounded-[var(--radius-control)] border border-line-strong bg-sidebar">
      <div className="flex h-[31px] items-center justify-between border-b border-line bg-surface pl-3 pr-1.5">
        <span className="font-mono text-[12.5px] uppercase tracking-[0.08em] text-muted-fg">
          {language || t('markdown.code')}
        </span>
        <MotionButton
          type="button"
          onClick={copyCode}
          aria-label={t('markdown.copyCode')}
          className="flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-primary"
        >
          {copied ? <Check size={10.5} /> : <Copy size={10.5} />}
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
            className={`${className} overflow-x-auto p-3.5 font-mono text-[13px] leading-[1.75]`}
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

export function answerPlainText(content: string) {
  const inline = (text: string) => text.replace(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/g, (_, code, bold) => code ?? bold)
  return parseMarkdown(content).map((block) => {
    if (block.type === 'code') return block.code
    if (block.type === 'rule') return ''
    if (block.type === 'ordered-list' || block.type === 'unordered-list') {
      return block.items.map((item, index) => `${block.type === 'ordered-list' ? `${index + 1}.` : '•'} ${inline(item)}`).join('\n')
    }
    return inline(block.text)
  }).filter(Boolean).join('\n\n')
}

export function MarkdownMessage({ content, onOpenLocation }: { content: string; onOpenLocation?: OpenLocation }) {
  const blocks = useMemo(() => parseMarkdown(content), [content])

  return (
    <div data-answer-copy="" className="min-w-0 text-[14px] leading-[1.72] text-primary">
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'heading': {
            const className =
              block.level === 1
                ? 'mt-4 text-[16px] font-semibold tracking-[-0.015em] text-primary'
                : block.level === 2
                  ? 'mt-4 text-[14px] font-semibold text-primary'
                  : 'mt-3 text-[13px] font-semibold text-primary'
            return (
              <p key={index} className={className}>
                <InlineText text={block.text} onOpenLocation={onOpenLocation} />
              </p>
            )
          }
          case 'paragraph':
            return (
              <p key={index} className="mt-2 whitespace-pre-wrap break-words first:mt-0">
                <InlineText text={block.text} onOpenLocation={onOpenLocation} />
              </p>
            )
          case 'unordered-list':
            return (
              <ul key={index} className="mt-2 space-y-1.5 first:mt-0">
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex} className="flex gap-2.5">
                    <span className="mt-[9px] h-[3px] w-[3px] shrink-0 rounded-full bg-faint" />
                    <span className="min-w-0 break-words">
                      <InlineText text={item} onOpenLocation={onOpenLocation} />
                    </span>
                  </li>
                ))}
              </ul>
            )
          case 'ordered-list':
            return (
              <ol key={index} className="mt-2 space-y-1.5 first:mt-0">
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex} className="flex gap-2.5">
                    <span className="mt-[1px] w-4 shrink-0 font-mono text-[12.5px] text-muted-fg">
                      {itemIndex + 1}.
                    </span>
                    <span className="min-w-0 break-words">
                      <InlineText text={item} onOpenLocation={onOpenLocation} />
                    </span>
                  </li>
                ))}
              </ol>
            )
          case 'quote':
            return (
              <blockquote
                key={index}
                className="my-3 rounded-r-[6px] border-l-2 border-line-strong bg-muted px-3 py-2 text-[13.5px] leading-[1.75] text-secondary"
              >
                <InlineText text={block.text} onOpenLocation={onOpenLocation} />
              </blockquote>
            )
          case 'code':
            return <CodeBlock key={index} language={block.language} code={block.code} />
          case 'rule':
            return <div key={index} className="my-4 h-px bg-line" />
          default:
            return null
        }
      })}
    </div>
  )
}
