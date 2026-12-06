import type { MessageKey } from '../i18n/translations'
import type { GitHubIssue } from '../types'

const issueKeys = {
  'project-required': 'settings.github.error.project-required',
  'project-unavailable': 'settings.github.error.project-unavailable',
  'no-remote': 'settings.github.error.no-remote',
  'git-unavailable': 'settings.github.error.git-unavailable',
  'token-format': 'settings.github.error.token-format',
  'invalid-token': 'settings.github.error.invalid-token',
  forbidden: 'settings.github.error.forbidden',
  'repo-access': 'settings.github.error.repo-access',
  'rate-limit': 'settings.github.error.rate-limit',
  timeout: 'settings.github.error.timeout',
  network: 'settings.github.error.network',
  service: 'settings.github.error.service',
  response: 'settings.github.error.response',
  'keychain-read': 'settings.github.error.keychain-read',
  'keychain-write': 'settings.github.error.keychain-write',
  'keychain-delete': 'settings.github.error.keychain-delete',
  'gh-command': 'settings.github.error.gh-command',
  'not-connected': 'sidebar.pullRequestsUnavailable',
  'open-url': 'settings.github.error.open-url',
  unavailable: 'settings.github.error.unavailable',
} as const satisfies Record<GitHubIssue, MessageKey>

export function githubIssue(error: unknown): GitHubIssue {
  const code = /\[github:([a-z-]+)\]/.exec(error instanceof Error ? error.message : String(error))?.[1]
  return code && Object.hasOwn(issueKeys, code) ? code as GitHubIssue : 'unavailable'
}

export function githubIssueKey(issue: GitHubIssue): MessageKey {
  return issueKeys[issue]
}
