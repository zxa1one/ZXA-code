import { Fragment, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronDown, ChevronUp, Code2, Copy, FileText, Terminal } from 'lucide-react'
import { Highlight } from 'prism-react-renderer'
import type { Language, PrismTheme } from 'prism-react-renderer'
import { useI18n } from '../i18n/useI18n'
import { MotionButton } from './ui/MotionButton'

const COLLAPSE_LINE_THRESHOLD = 28

const codeTheme: PrismTheme = {
  plain: {
    color: 'var(--text-code)',
    backgroundColor: 'transparent',
  },
  styles: [
    { types: ['comment', 'prolog', 'doctype', 'cdata'], style: { color: 'var(--syntax-comment)', fontStyle: 'italic' } },
    { types: ['punctuation'], style: { color: 'var(--syntax-punctuation)' } },
    { types: ['namespace'], style: { opacity: 0.78 } },
    { types: ['property', 'tag', 'constant', 'symbol', 'deleted'], style: { color: 'var(--syntax-tag)' } },
    { types: ['boolean', 'number'], style: { color: 'var(--syntax-number)' } },
    { types: ['selector', 'attr-name', 'string', 'char', 'builtin', 'inserted'], style: { color: 'var(--syntax-string)' } },
    { types: ['operator', 'entity', 'url', 'variable'], style: { color: 'var(--syntax-punctuation)' } },
    { types: ['atrule', 'attr-value', 'function', 'class-name'], style: { color: 'var(--syntax-function)' } },
    { types: ['keyword'], style: { color: 'var(--syntax-keyword)' } },
    { types: ['regex', 'important'], style: { color: 'var(--syntax-number)' } },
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
  py: 'python',
  rs: 'rust',
  kt: 'kotlin',
  'c++': 'cpp',
  text: 'plain',
  txt: 'plain',
  plaintext: 'plain',
  log: 'plain',
  '': 'plain',
}

const languageLabels: Record<string, string> = {
  bash: 'Bash',
  sh: 'Shell',
  shell: 'Shell',
  zsh: 'Zsh',
  fish: 'Fish',
  text: 'Text',
  txt: 'Text',
  plain: 'Plain Text',
  plaintext: 'Plain Text',
  log: 'Log',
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
  java: 'Java',
  c: 'C',
  cpp: 'C++',
  'c++': 'C++',
  go: 'Go',
  rust: 'Rust',
  rs: 'Rust',
  sql: 'SQL',
  css: 'CSS',
  html: 'HTML',
  xml: 'XML',
  md: 'Markdown',
  markdown: 'Markdown',
  diff: 'Diff',
}

interface ShellToken {
  kind: 'command' | 'flag' | 'string' | 'variable' | 'path' | 'operator' | 'comment' | 'plain'
  text: string
}

const SHELL_TOKEN_RE = /(#.*$)|("(?:\\.|[^"\\])*"|'(?:[^']*)'|`[^`]*`)|(\$\{[^}]+\}|\$[A-Za-z_][A-Za-z0-9_]*|\$[0-9?*@#])|(&&|\|\||;;|[|;<>]+)|((?:^|\s)--?[A-Za-z0-9][\w=-]*)|((?:~\/|\.{1,2}\/|\/)[^\s"'|;&<>]+)|([^\s"'|;&<>#]+)/g

function tokenizeShellLine(line: string): ShellToken[] {
  const tokens: ShellToken[] = []
  let lastIndex = 0
  let expectCommand = true
  SHELL_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = SHELL_TOKEN_RE.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'plain', text: line.slice(lastIndex, match.index) })
    }
    const [full, comment, str, variable, operator, flag, pathTok, word] = match
    if (comment) {
      tokens.push({ kind: 'comment', text: comment })
    } else if (str) {
      tokens.push({ kind: 'string', text: str })
      expectCommand = false
    } else if (variable) {
      tokens.push({ kind: 'variable', text: variable })
      expectCommand = false
    } else if (operator) {
      tokens.push({ kind: 'operator', text: operator })
      expectCommand = true
    } else if (flag) {
      const leading = flag.match(/^\s+/)?.[0] ?? ''
      if (leading) tokens.push({ kind: 'plain', text: leading })
      tokens.push({ kind: 'flag', text: flag.slice(leading.length) })
      expectCommand = false
    } else if (pathTok) {
      tokens.push({ kind: 'path', text: pathTok })
      expectCommand = false
    } else if (word) {
      if (expectCommand) {
        // Assignment like NODE_ENV=production keeps command expectation for next token
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
          tokens.push({ kind: 'variable', text: word })
        } else {
          tokens.push({ kind: 'command', text: word })
          expectCommand = word === 'sudo' || word === 'env' || word === 'nohup'
        }
      } else {
        tokens.push({ kind: 'plain', text: word })
      }
    } else {
      tokens.push({ kind: 'plain', text: full })
    }
    lastIndex = match.index + full.length
  }
  if (lastIndex < line.length) {
    tokens.push({ kind: 'plain', text: line.slice(lastIndex) })
  }
  return tokens
}

const shellTokenClass: Record<ShellToken['kind'], string> = {
  command: 'font-medium text-[var(--chat-inline-cmd)]',
  flag: 'text-[var(--chat-inline-code)]',
  string: 'text-[var(--syntax-string)]',
  variable: 'text-[var(--syntax-tag)]',
  path: 'text-[var(--chat-inline-path)]',
  operator: 'text-[var(--syntax-punctuation)] font-semibold',
  comment: 'italic text-[var(--syntax-comment)]',
  plain: 'text-[var(--text-code)]',
}

const LOG_TOKEN_RE = /(\b(?:ERROR|FATAL|FAIL(?:ED)?|CRITICAL|EXCEPTION|DENIED)\b|\b(?:WARN(?:ING)?|DEPRECATED)\b|\b(?:INFO|DEBUG|TRACE)\b|\b(?:PASS(?:ED)?|SUCCESS|OK|VALID|DONE)\b)/g

function renderPlainTextLine(line: string) {
  const parts = line.split(LOG_TOKEN_RE)
  if (parts.length === 1) return line || '\u00A0'
  return parts.map((part, idx) => {
    if (!part) return null
    if (/^(?:ERROR|FATAL|FAIL(?:ED)?|CRITICAL|EXCEPTION|DENIED)$/.test(part)) {
      return <span key={idx} className="font-semibold text-[var(--chat-inline-danger)]">{part}</span>
    }
    if (/^(?:WARN(?:ING)?|DEPRECATED)$/.test(part)) {
      return <span key={idx} className="font-medium text-[var(--chat-inline-code)]">{part}</span>
    }
    if (/^(?:INFO|DEBUG|TRACE)$/.test(part)) {
      return <span key={idx} className="font-medium text-[var(--chat-inline-path)]">{part}</span>
    }
    if (/^(?:PASS(?:ED)?|SUCCESS|OK|VALID|DONE)$/.test(part)) {
      return <span key={idx} className="font-semibold text-[var(--chat-inline-success)]">{part}</span>
    }
    return <Fragment key={idx}>{part}</Fragment>
  })
}

export function CodeBlock({ language, code }: { language: string; code: string }) {
  const { language: uiLang, t } = useI18n()
  const [copied, setCopied] = useState(false)
  const resetTimer = useRef<number | null>(null)
  const normalizedLanguage = language.trim().toLowerCase()
  const isShell = ['bash', 'sh', 'shell', 'zsh', 'fish'].includes(normalizedLanguage)
  const isPlainText = ['', 'text', 'txt', 'plain', 'plaintext', 'log'].includes(normalizedLanguage)
  const displayLanguage = languageLabels[normalizedLanguage] ?? (language || (uiLang === 'zh-CN' ? 'Text' : 'Plain Text'))

  const lines = useMemo(() => code.split('\n'), [code])
  const collapsible = lines.length > COLLAPSE_LINE_THRESHOLD
  const [collapsed, setCollapsed] = useState(false)

  const copyCode = async () => {
    try {
      // Copy exact raw code without any transformation or truncation
      await navigator.clipboard.writeText(code)
      setCopied(true)
      if (resetTimer.current) window.clearTimeout(resetTimer.current)
      resetTimer.current = window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div
      data-codeblock-kind={isShell ? 'shell' : isPlainText ? 'text' : 'code'}
      className="my-4 overflow-hidden rounded-[var(--radius-control)] border border-[var(--codeblock-border)] transition-colors duration-200"
      style={{ backgroundColor: isPlainText ? 'var(--codeblock-text-bg)' : 'var(--codeblock-bg)' }}
    >
      <div
        className="flex h-[34px] items-center justify-between border-b border-[var(--codeblock-border)] pl-3 pr-2 transition-colors duration-200"
        style={{ backgroundColor: 'var(--codeblock-header-bg)' }}
      >
        <span className="flex items-center gap-1.5 font-mono text-[12px] font-medium tracking-[0.02em] text-secondary">
          {isShell ? (
            <Terminal size={12.5} aria-hidden="true" className="text-[var(--chat-inline-cmd)]" />
          ) : isPlainText ? (
            <FileText size={12.5} aria-hidden="true" className="text-muted-fg" />
          ) : (
            <Code2 size={12.5} aria-hidden="true" className="text-[var(--chat-inline-path)]" />
          )}
          <span>{displayLanguage}</span>
          {lines.length > 1 && (
            <span className="font-normal text-muted-fg">· {lines.length}</span>
          )}
        </span>

        <div className="flex items-center gap-1">
          {collapsible && (
            <MotionButton
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              className="flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary"
            >
              {collapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
              {collapsed
                ? (uiLang === 'zh-CN' ? '展开' : 'Expand')
                : (uiLang === 'zh-CN' ? '折叠' : 'Collapse')}
            </MotionButton>
          )}
          <MotionButton
            type="button"
            onClick={copyCode}
            aria-label={t('markdown.copyCode')}
            className="flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={copied ? 'copied' : 'copy'}
                initial={{ opacity: 0, scale: 0.82 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.82 }}
                transition={{ duration: 0.14 }}
                className="flex items-center gap-1"
              >
                {copied ? <Check size={11.5} className="text-[var(--chat-inline-success)]" /> : <Copy size={11.5} />}
                <span className={copied ? 'text-[var(--chat-inline-success)]' : undefined}>
                  {copied ? t('chat.copied') : t('chat.copy')}
                </span>
              </motion.span>
            </AnimatePresence>
          </MotionButton>
        </div>
      </div>

      <motion.div
        initial={false}
        animate={{ maxHeight: collapsed ? 220 : 10000 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className="relative overflow-hidden"
      >
        {isShell ? (
          <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-[1.72] whitespace-pre">
            {lines.map((line, lineIndex) => (
              <div key={lineIndex} className="min-h-[1.72em]">
                {line
                  ? tokenizeShellLine(line).map((tok, i) => (
                      <span key={i} className={shellTokenClass[tok.kind]}>
                        {tok.text}
                      </span>
                    ))
                  : '\u00A0'}
              </div>
            ))}
          </pre>
        ) : isPlainText ? (
          <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-[1.72] text-[var(--text-code)] whitespace-pre">
            {lines.map((line, lineIndex) => (
              <div key={lineIndex} className="min-h-[1.72em]">
                {renderPlainTextLine(line)}
              </div>
            ))}
          </pre>
        ) : (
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
        )}

        {collapsed && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-14"
            style={{ background: 'linear-gradient(to top, var(--codeblock-bg), transparent)' }}
          />
        )}
      </motion.div>
    </div>
  )
}
