export function replyLinkType(href: string): 'web' | 'file' | undefined {
  if (!href || href.length > 4096 || /[\x00-\x1f\x7f]/.test(href) || /^[/\\]{2}/.test(href)) return
  if (/^https?:\/\//i.test(href)) return 'web'
  if (/^(?:zxa-file:|sandbox:\/|file:\/|[a-z]:[/\\])/i.test(href)) return 'file'
  if (/^[a-z][a-z\d+.-]*:/i.test(href) || /^[#?]/.test(href)) return
  return 'file'
}
