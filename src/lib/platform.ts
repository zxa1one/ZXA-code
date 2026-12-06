// Shortcut hints follow the host platform: macOS prints glyphs, Windows prints key names.
function detectPlatform(): string {
  if (typeof document === 'undefined') return 'darwin'
  const explicit = document.documentElement.dataset.platform
  if (explicit) return explicit
  const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent
  if (/windows/i.test(agent)) return 'win32'
  if (/mac os|macintosh/i.test(agent)) return 'darwin'
  return 'linux'
}

export const platform = detectPlatform()
export const isMacPlatform = platform === 'darwin'

export const modKey = isMacPlatform ? '⌘' : 'Ctrl'
export const shiftKey = isMacPlatform ? '⇧' : 'Shift'
export const enterKey = isMacPlatform ? '↵' : 'Enter'
export const backspaceKey = isMacPlatform ? '⌫' : 'Backspace'