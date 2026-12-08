export const chartFence = 'zxa-chart'
export const chartTypes = ['line', 'bar', 'area'] as const
export type ChartType = typeof chartTypes[number]
export interface ChartSeries { name: string; values: (number | null)[] }
export interface ChatChart {
  type: ChartType
  title: string
  unit?: string
  labels: string[]
  series: ChartSeries[]
}
export const chartLimit = 300
const maxSourceLength = 128 * 1024
const maxSeries = 8

export const chartPrompt = [
  'Use a chart when it makes the answer easier to understand, even when the user does not explicitly ask for one. For comparable scores, quantities, or options with numeric data, use a bar chart. For change over time, use a line chart, or an area chart when the magnitude over time matters.',
  'When the user asks you to rate their software, lead with the overall score if evidence supports one and chart the scored dimensions on a shared scale. State the scale and briefly explain what the scores are based on. Mark dimensions without enough evidence as not assessed and use null for their values. Do not invent scores, measurements, or precision.',
  'Skip automatic charts for a lone number, a qualitative answer without comparable values, or a reply the user requests in text only. Prefer one focused chart and a short takeaway over repeating every plotted value in prose. Honor explicit requests for a chart or a specific supported type when the available data can support it.',
  'Render each chart as a fenced zxa-chart block in the final answer. The application renders it locally.',
  'Use JSON only inside the block, with this shape: {"type":"line","title":"Monthly revenue","unit":"CNY","labels":["Jan","Feb"],"series":[{"name":"Sales","values":[1250,1400]}]}.',
  'Types: line for trends, bar for comparisons, area for quantities over time. Use 1–300 category labels and 1–8 distinctly named series, each with one finite number or null per label, in label order. The unit is optional and applies to all series.',
  'Keep source data accurate, preserve units and represent missing values as null. Label illustrative data as such. Use separate charts for incompatible units. Do not put HTML, JavaScript, or external resources inside the block.',
].join(' ')

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function label(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= limit && !/[\u0000-\u001f\u007f]/.test(value)
}

export function parseChatChart(source: string): ChatChart | undefined {
  if (!source || source.length > maxSourceLength) return
  let data: unknown
  try { data = JSON.parse(source) } catch { return }
  if (!object(data) || !Object.hasOwn(data, 'type') || !Object.hasOwn(data, 'title') ||
      !Object.hasOwn(data, 'labels') || !Object.hasOwn(data, 'series') ||
      Object.keys(data).some((key) => !['type', 'title', 'unit', 'labels', 'series'].includes(key))) return
  const { type, title, unit, labels, series } = data
  if (type !== 'line' && type !== 'bar' && type !== 'area') return
  if (!label(title, 160) || (unit !== undefined && !label(unit, 48))) return
  if (!Array.isArray(labels) || !labels.length || labels.length > chartLimit || !labels.every((item) => label(item, 100))) return
  if (!Array.isArray(series) || !series.length || series.length > maxSeries) return

  const normalized: ChartSeries[] = []
  const names = new Set<string>()
  for (const item of series) {
    if (!object(item) || Object.keys(item).length !== 2 || !Object.hasOwn(item, 'name') || !Object.hasOwn(item, 'values') ||
        !label(item.name, 90) || !Array.isArray(item.values) || item.values.length !== labels.length) return
    const name = item.name.trim()
    if (names.has(name)) return
    const values: (number | null)[] = []
    for (const value of item.values) {
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e15 ||
          (value !== 0 && Math.abs(value) < 1e-12))) return
      values.push(value)
    }
    if (!values.some((value) => value !== null)) return
    names.add(name)
    normalized.push({ name, values })
  }
  return { type, title: title.trim(), unit: unit?.trim(), labels: labels.map((item: string) => item.trim()), series: normalized }
}

function csvCell(text: string) {
  const safe = /^\s*[=+\-@]/.test(text) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function chartCsv(chart: ChatChart, indexes: number[], start: number, end: number, categoryName: string) {
  const series = indexes.map((index) => chart.series[index])
  const lines = [[csvCell(categoryName), ...series.map(({ name }) => csvCell(name))].join(',')]
  for (let index = start; index <= end; index++) {
    lines.push([csvCell(chart.labels[index]), ...series.map(({ values }) => values[index] ?? '')].join(','))
  }
  return '\ufeff' + lines.join('\r\n') + '\r\n'
}
