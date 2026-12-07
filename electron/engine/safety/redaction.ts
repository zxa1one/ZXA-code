// Unified secret detection and redaction for logs, tool outputs, errors, and crash reports.

const SECRET_PATTERNS: Array<{ name: string; regex: RegExp; replacement: string }> = [
  {
    name: 'pem-private-key',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED:PRIVATE_KEY]',
  },
  {
    name: 'github-pat-fine',
    regex: /\bgithub_pat_[A-Za-z0-9_]{20,255}\b/g,
    replacement: '[REDACTED:GITHUB_PAT]',
  },
  {
    name: 'github-token',
    regex: /\bgh[pousr]_[A-Za-z0-9]{20,255}\b/g,
    replacement: '[REDACTED:GITHUB_TOKEN]',
  },
  {
    name: 'openai-anthropic-key',
    regex: /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,255}\b/g,
    replacement: '[REDACTED:API_KEY]',
  },
  {
    name: 'aws-access-key',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: '[REDACTED:AWS_KEY]',
  },
  {
    name: 'google-api-key',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    replacement: '[REDACTED:GOOGLE_API_KEY]',
  },
  {
    name: 'bearer-token',
    regex: /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
    replacement: '$1 [REDACTED]',
  },
  {
    name: 'basic-auth-url',
    regex: /(https?:\/\/[^:\s/@]+:)([^@\s/]+)(@)/gi,
    replacement: '$1[REDACTED]$3',
  },
  {
    name: 'kv-secret',
    regex: /((?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key|password|passwd)\s*[:=]\s*["']?)([A-Za-z0-9._~+/=-]{12,})(["']?)/gi,
    replacement: '$1[REDACTED]$3',
  },
]

export function redactSecrets(text: string, extraSecrets?: Iterable<string>): string {
  if (!text) return text
  let result = text
  if (extraSecrets) {
    for (const secret of extraSecrets) {
      if (typeof secret === 'string' && secret.length >= 6) {
        result = result.replaceAll(secret, '[REDACTED]')
      }
    }
  }
  for (const { regex, replacement } of SECRET_PATTERNS) {
    regex.lastIndex = 0
    result = result.replace(regex, replacement)
  }
  return result
}

export function detectSecretPatterns(text: string): string[] {
  if (!text) return []
  const matched: string[] = []
  for (const { name, regex } of SECRET_PATTERNS) {
    regex.lastIndex = 0
    if (regex.test(text)) matched.push(name)
  }
  return matched
}

export function containsSecret(text: string): boolean {
  return detectSecretPatterns(text).length > 0
}
