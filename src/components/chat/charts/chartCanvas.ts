import type { ChartSeries, ChartType } from '../../../../electron/engine/core/chart'

export const chartPalettes = {
  light: ['#594bc8', '#137b86', '#a34c16', '#a83e78', '#376ab3', '#317a42', '#7c4da7', '#9c4d4d'],
  dark: ['#ac9dff', '#5cc8cd', '#f2aa69', '#ef8abc', '#7fb1ff', '#8bd49a', '#d3a0f9', '#ffa2a0'],
} as const

interface PlotSeries extends ChartSeries { color: string }
export type PlotRange = [start: number, end: number]

function domain(series: PlotSeries[], [start, end]: PlotRange, includesZero: boolean) {
  const values = series.flatMap(({ values }) => values.slice(start, end + 1)).filter((value) => value !== null)
  if (!values.length) return
  let min = Math.min(...values, ...(includesZero ? [0] : []))
  let max = Math.max(...values, ...(includesZero ? [0] : []))
  if (min === max) {
    if (min === 0 && includesZero) return { min: 0, max: 1, step: 0.25 }
    const padding = Math.abs(min) * 0.15 || 1
    min -= padding
    max += padding
  }
  const raw = (max - min) / 4
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const step = (raw / magnitude <= 1 ? 1 : raw / magnitude <= 2 ? 2 : raw / magnitude <= 5 ? 5 : 10) * magnitude
  return { min: Math.floor(min / step) * step, max: Math.ceil(max / step) * step, step }
}

export function plotBounds(width: number, height: number) {
  return { left: width < 440 ? 56 : 64, top: 18, right: width - 18, bottom: height - 29 }
}

export function plotPosition(index: number, range: PlotRange, type: ChartType) {
  const offset = index - range[0]
  const count = range[1] - range[0] + 1
  return type === 'bar' ? (offset + 0.5) / count : count === 1 ? 0.5 : offset / (count - 1)
}

export function plotIndex(fraction: number, [start, end]: PlotRange, type: ChartType) {
  const index = type === 'bar' ? Math.floor(fraction * (end - start + 1)) : Math.round(fraction * (end - start))
  return Math.min(end, Math.max(start, start + index))
}

function fitLabel(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  if (ctx.measureText(text).width <= maxWidth) return text
  const characters = Array.from(text)
  while (characters.length > 1 && ctx.measureText(characters.join('') + '…').width > maxWidth) characters.pop()
  return characters.join('') + '…'
}

interface PlotOptions {
  width: number
  height: number
  type: ChartType
  labels: string[]
  series: PlotSeries[]
  range: PlotRange
  active: number | null
  ink: string
  grid: string
  format: (value: number) => string
}

export function drawChart(ctx: CanvasRenderingContext2D, options: PlotOptions) {
  const { width, height, series, range, type, active, ink, grid, labels, format } = options
  const size = plotBounds(width, height)
  const plotWidth = size.right - size.left
  const plotHeight = size.bottom - size.top
  const scale = domain(series, range, type !== 'line')
  ctx.clearRect(0, 0, width, height)
  if (!scale || plotWidth < 40) return
  const x = (index: number) => size.left + plotPosition(index, range, type) * plotWidth
  const y = (value: number) => size.bottom - ((value - scale.min) / (scale.max - scale.min)) * plotHeight
  const [start, end] = range
  const count = end - start + 1
  ctx.lineWidth = 1
  ctx.font = '11px system-ui, sans-serif'
  ctx.fillStyle = ink
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  for (let tick = 0; tick <= Math.round((scale.max - scale.min) / scale.step); tick++) {
    const value = Number((scale.min + tick * scale.step).toPrecision(12))
    const py = y(value)
    ctx.strokeStyle = value === 0 ? ink : grid
    ctx.beginPath()
    ctx.moveTo(size.left, py)
    ctx.lineTo(size.right, py)
    ctx.stroke()
    ctx.fillText(format(value), size.left - 9, py, size.left - 12)
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  const tickCount = Math.min(count, Math.max(2, Math.floor(plotWidth / 95)))
  for (let index = 0; index < tickCount; index++) {
    const row = tickCount === 1 ? start : start + Math.round(index * (count - 1) / (tickCount - 1))
    const content = fitLabel(ctx, labels[row], Math.min(85, plotWidth / tickCount - 5))
    const half = ctx.measureText(content).width / 2
    ctx.fillText(content, Math.max(half + 3, Math.min(width - half - 3, x(row))), size.bottom + 10)
  }
  if (active !== null && active >= start && active <= end) {
    ctx.beginPath()
    ctx.strokeStyle = ink
    ctx.setLineDash([4, 4])
    ctx.moveTo(x(active), size.top)
    ctx.lineTo(x(active), size.bottom)
    ctx.stroke()
    ctx.setLineDash([])
  }
  series.forEach(({ color, values }, index) => {
    ctx.fillStyle = color
    ctx.strokeStyle = color
    ctx.lineWidth = 2
    ctx.lineJoin = 'round'
    if (type === 'bar') {
      const availableWidth = plotWidth / count
      const barWidth = Math.min(36, (availableWidth * 0.76) / series.length)
      for (let item = start; item <= end; item++) {
        const value = values[item]
        if (value === null) continue
        const px = x(item) + (index - (series.length - 1) / 2) * barWidth
        const baseline = y(0)
        ctx.globalAlpha = active === null || active === item ? 1 : 0.68
        ctx.fillRect(px - barWidth / 2, Math.min(baseline, y(value)), Math.max(0.6, barWidth - 1), Math.max(1, Math.abs(baseline - y(value))))
      }
      ctx.globalAlpha = 1
      return
    }
    let first = -1
    let last = -1
    const finish = () => {
      if (first === -1) return
      ctx.stroke()
      if (type === 'area') {
        ctx.lineTo(x(last), y(0))
        ctx.lineTo(x(first), y(0))
        ctx.closePath()
        ctx.globalAlpha = 0.18
        ctx.fill()
        ctx.globalAlpha = 1
      }
      if (first === last) {
        ctx.beginPath()
        ctx.arc(x(first), y(values[first]!), 3, 0, Math.PI * 2)
        ctx.fill()
      }
      first = -1
    }
    for (let item = start; item <= end; item++) {
      const value = values[item]
      if (value === null) { finish(); continue }
      if (first === -1) {
        first = item
        ctx.beginPath()
        ctx.moveTo(x(item), y(value))
      } else ctx.lineTo(x(item), y(value))
      last = item
    }
    finish()
    const value = active === null ? null : values[active]
    if (active !== null && active >= start && active <= end && value !== null) {
      ctx.beginPath()
      ctx.arc(x(active), y(value), 4, 0, Math.PI * 2)
      ctx.fill()
    }
  })
}
