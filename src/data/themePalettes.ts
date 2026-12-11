export const themePalettes = [
  { id: 'github', name: 'GitHub', accent: '#0969DA', dark: ['#0D1117', '#161B22'], light: ['#FFFFFF', '#F6F8FA'] },
  { id: 'claude', name: 'Claude', accent: '#C26745', dark: ['#242220', '#2B2824'], light: ['#FAF7F0', '#F1EBDF'] },
] as const

export type ThemePaletteId = typeof themePalettes[number]['id']

export const defaultThemePalette = themePalettes[0]

export function themePalette(id: unknown) {
  return themePalettes.find((palette) => palette.id === id) ?? defaultThemePalette
}

const legacyPalettes = new Map<unknown, { id: ThemePaletteId; accent: string }>([
  ['zxa', { id: 'github', accent: '#6B6CEB' }],
  ['vscode', { id: 'github', accent: '#007ACC' }],
  ['nord', { id: 'github', accent: '#4E708E' }],
  ['paper', { id: 'claude', accent: '#946336' }],
])

export function restoreTheme(paletteId: unknown, accentColor: unknown) {
  const legacy = legacyPalettes.get(paletteId)
  const palette = themePalette(legacy?.id ?? paletteId)
  const accent = typeof accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(accentColor)
    ? accentColor.toUpperCase() : undefined

  return {
    themePalette: palette.id,
    accentColor: accent && accent !== legacy?.accent ? accent : palette.accent,
  }
}
