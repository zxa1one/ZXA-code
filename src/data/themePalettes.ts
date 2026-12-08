export const themePalettes = [
  { id: 'zxa', name: 'ZXA', accent: '#6B6CEB', dark: ['#111112', '#141415'], light: ['#FFFFFF', '#F4F4F6'] },
  { id: 'vscode', name: 'VS Code', accent: '#007ACC', dark: ['#1E1E1E', '#252526'], light: ['#FFFFFF', '#F3F3F3'] },
  { id: 'github', name: 'GitHub', accent: '#0969DA', dark: ['#0D1117', '#161B22'], light: ['#FFFFFF', '#F6F8FA'] },
  { id: 'nord', name: 'Nord', accent: '#4E708E', dark: ['#2E3440', '#3B4252'], light: ['#ECEFF4', '#E5E9F0'] },
  { id: 'paper', name: 'Paper', accent: '#946336', dark: ['#201C19', '#2A2420'], light: ['#FBF7EE', '#F2EBDE'] },
] as const

export type ThemePaletteId = typeof themePalettes[number]['id']

export function themePalette(id: unknown) {
  return themePalettes.find((palette) => palette.id === id) ?? themePalettes[0]
}
