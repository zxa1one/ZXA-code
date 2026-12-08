import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { Download } from 'lucide-react'
import { chartCsv, chartTypes, parseChatChart } from '../../../../electron/engine/core/chart'
import type { ChatChart, ChartType } from '../../../../electron/engine/core/chart'
import { useI18n } from '../../../i18n/useI18n'
import { CodeBlock } from '../../CodeBlock'
import { chartPalettes, drawChart, plotBounds, plotIndex, plotPosition } from './chartCanvas'
import type { PlotRange } from './chartCanvas'

const control = 'rounded-md border border-line-muted bg-surface px-2 py-1 text-[12px] text-secondary outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-line-focus'
const rootTheme = (): keyof typeof chartPalettes => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'

export function ChartBlock({ source, streaming }: { source: string; streaming: boolean }) {
  const { t } = useI18n()
  const chart = useMemo(() => streaming ? undefined : parseChatChart(source), [source, streaming])
  if (streaming) return <p role="status" className="my-3 text-[13px] text-secondary">{t('chart.streaming')}</p>
  if (!chart) return (
    <details className="my-3 text-[13px] text-secondary">
      <summary className="cursor-pointer">{t('chart.invalid')}</summary>
      <CodeBlock language="json" code={source} />
    </details>
  )
  return <ChartCard chart={chart} />
}

function ChartCard({ chart }: { chart: ChatChart }) {
  const { language, t } = useI18n()
  const titleId = useId()
  const keyboardId = useId()
  const canvas = useRef<HTMLCanvasElement>(null)
  const last = chart.labels.length - 1
  const [type, setType] = useState(chart.type)
  const [visible, setVisible] = useState(() => chart.series.map((_, index) => index))
  const [range, setRange] = useState<PlotRange>([0, last])
  const [active, setActive] = useState<number | null>(null)
  const [keyboard, setKeyboard] = useState(false)
  const [table, setTable] = useState(false)
  const [theme, setTheme] = useState(rootTheme)
  const [start, end] = range
  const points = chart.labels.slice(start, end + 1)
  const series = useMemo(() => visible.map((index) => ({ ...chart.series[index], color: chartPalettes[theme][index] })), [chart.series, theme, visible])
  const hasValues = series.some(({ values }) => values.slice(start, end + 1).some((value) => value !== null))
  const axis = useMemo(() => new Intl.NumberFormat(language, { notation: 'compact', maximumSignificantDigits: 4 }), [language])
  const numbers = useMemo(() => new Intl.NumberFormat(language, { maximumSignificantDigits: 17 }), [language])
  const print = (value: number | null) => value === null ? '—' : numbers.format(value)

  useLayoutEffect(() => {
    const root = document.documentElement
    const observer = new MutationObserver(() => setTheme(rootTheme()))
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const element = canvas.current
    const ctx = element?.getContext('2d')
    if (!element || !ctx) return
    const redraw = () => {
      const { width, height } = element.getBoundingClientRect()
      if (width < 1 || height < 1) return
      const dpi = Math.min(2.5, Math.max(1, window.devicePixelRatio))
      const pixelWidth = Math.round(width * dpi)
      const pixelHeight = Math.round(height * dpi)
      if (element.width !== pixelWidth) element.width = pixelWidth
      if (element.height !== pixelHeight) element.height = pixelHeight
      ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0)
      const style = getComputedStyle(element)
      drawChart(ctx, {
        width, height, type, labels: chart.labels, series, range, active,
        ink: style.getPropertyValue('--text-secondary').trim(),
        grid: style.getPropertyValue('--border-color-muted').trim(),
        format: axis.format,
      })
    }
    redraw()
    const observer = new ResizeObserver(redraw)
    observer.observe(element)
    return () => observer.disconnect()
  }, [active, axis, chart.labels, hasValues, range, series, table, type])

  function updateRange(next: PlotRange) {
    setRange(next)
    setActive(null)
  }

  function pointAt(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const { left, top, right, bottom } = plotBounds(rect.width, rect.height)
    if (right <= left) return
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    setKeyboard(false)
    setActive(x < left - 5 || x > right + 5 || y < top || y > bottom
      ? null : plotIndex((x - left) / (right - left), range, type))
  }

  function moveWithKeys(event: KeyboardEvent<HTMLCanvasElement>) {
    const current = active ?? start
    switch (event.key) {
      case 'ArrowLeft': setActive(active === null ? start : Math.max(start, current - 1)); break
      case 'ArrowRight': setActive(active === null ? start : Math.min(end, current + 1)); break
      case 'Home': setActive(start); break
      case 'End': setActive(end); break
      case 'Escape': setActive(null); break
      default: return
    }
    setKeyboard(true)
    event.preventDefault()
  }

  function toggleSeries(index: number) {
    setVisible((current) => {
      if (!current.includes(index)) return [...current, index].sort((a, b) => a - b)
      return current.length > 1 ? current.filter((item) => item !== index) : current
    })
  }

  function exportCsv() {
    const csv = chartCsv(chart, visible, start, end, t('chart.category'))
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'ZXA-chart.csv'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const cursor = active === null ? null : {
    label: chart.labels[active],
    entries: series.map(({ color, name, values }) => ({ color, name, value: print(values[active]) })),
    left: Math.min(78, Math.max(22, 12 + 82 * plotPosition(active, range, type))),
  }

  return (
    <section data-zxa-chart aria-labelledby={titleId} className="my-4 min-w-0 rounded-xl border border-line-muted bg-surface p-3 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={titleId} className="break-words text-[15px] font-semibold text-primary">{chart.title}</h3>
          {chart.unit && <p className="text-[12px] text-secondary">{chart.unit}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <select aria-label={t('chart.type')} className={control} data-chart-type value={type}
            onChange={(event) => setType(event.target.value as ChartType)}>
            {chartTypes.map((item) => <option key={item} value={item}>{t(`chart.${item}`)}</option>)}
          </select>
          <button type="button" data-chart-view className={control} onClick={() => { setTable(!table); setActive(null) }}>
            {t(table ? 'chart.showChart' : 'chart.showData')}
          </button>
          <button type="button" data-chart-export title={t('chart.exportCsv')} aria-label={t('chart.exportCsv')}
            className={control + ' inline-flex items-center gap-1'} onClick={exportCsv}>
            <Download size={12} aria-hidden="true" /> CSV
          </button>
        </div>
      </div>

      {chart.series.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {chart.series.map(({ name }, index) => {
            const selected = visible.includes(index)
            return (
              <button type="button" data-chart-series key={name} aria-pressed={selected}
                aria-disabled={selected && visible.length === 1} onClick={() => toggleSeries(index)}
                className={control + (selected ? ' bg-hover' : ' opacity-70')}>
                <span aria-hidden="true" className="mr-1.5 inline-block size-2 rounded-full" style={{ backgroundColor: chartPalettes[theme][index] }} />
                {name}
              </button>
            )
          })}
        </div>
      )}

      {table ? (
        <div className="mt-3 max-h-[250px] overflow-auto rounded-md border border-line-muted">
          <table className="w-full border-collapse text-left text-[12px] text-secondary tabular-nums">
            <thead className="sticky top-0 bg-surface text-primary">
              <tr>
                <th scope="col" className="px-2 py-1.5">{t('chart.category')}</th>
                {series.map(({ name }) => <th scope="col" key={name} className="px-2 py-1.5">{name}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-line-muted">
              {points.map((label, index) => (
                <tr key={start + index}>
                  <th scope="row" className="px-2 py-1 font-medium">{label}</th>
                  {series.map(({ name, values }) => <td key={name} className="whitespace-nowrap px-2 py-1">{print(values[start + index])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : hasValues ? (
        <div className="relative mt-2">
          <p id={keyboardId} className="sr-only">{t('chart.keyboard')}</p>
          <canvas ref={canvas} tabIndex={0} data-chart-canvas role="img" aria-labelledby={titleId} aria-describedby={keyboardId}
            className="block h-[240px] w-full rounded-md outline-none focus-visible:ring-1 focus-visible:ring-line-focus"
            onPointerMove={pointAt} onPointerLeave={() => { if (!keyboard) setActive(null) }}
            onKeyDown={moveWithKeys} onBlur={() => setActive(null)} />
          {cursor && (
            <div data-chart-tooltip aria-hidden="true"
              className="pointer-events-none absolute top-3 z-10 w-max max-w-[42%] -translate-x-1/2 break-words rounded-md border border-line-muted bg-surface px-2.5 py-1.5 text-[12px] text-primary shadow-sm"
              style={{ left: cursor.left + '%' }}>
              <div className="mb-0.5 font-semibold">{cursor.label}</div>
              {cursor.entries.map(({ color, name, value }) => (
                <div key={name} className="flex items-baseline gap-1.5">
                  <span className="inline-block size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                  <span className="min-w-0 flex-1 text-secondary">{name}</span>
                  <span className="shrink-0 tabular-nums">{value}</span>
                </div>
              ))}
            </div>
          )}
          <div aria-live="polite" className="sr-only">
            {keyboard && cursor && [cursor.label, ...cursor.entries.map(({ name, value }) => name + ' ' + value)].join(', ')}
          </div>
        </div>
      ) : <p className="my-5 text-center text-[13px] text-secondary">{t('chart.empty')}</p>}

      {last > 0 && (
        <div className="mt-2 flex flex-wrap items-end gap-x-3 gap-y-1 border-t border-line-muted pt-2">
          <label className="grid min-w-[106px] flex-1 gap-0.5 text-[12px] text-secondary">
            <span className="truncate" title={chart.labels[start]}>{t('chart.start', { label: chart.labels[start] })}</span>
            <input type="range" data-chart-range-start min={0} max={last} value={start} aria-valuetext={chart.labels[start]}
              className="w-full accent-[var(--accent)]" onChange={(event) => updateRange([Math.min(Number(event.target.value), end), end])} />
          </label>
          <label className="grid min-w-[106px] flex-1 gap-0.5 text-[12px] text-secondary">
            <span className="truncate" title={chart.labels[end]}>{t('chart.end', { label: chart.labels[end] })}</span>
            <input type="range" data-chart-range-end min={0} max={last} value={end} aria-valuetext={chart.labels[end]}
              className="w-full accent-[var(--accent)]" onChange={(event) => updateRange([start, Math.max(Number(event.target.value), start)])} />
          </label>
          <button type="button" data-chart-reset className={control + ' disabled:opacity-50'} disabled={start === 0 && end === last}
            onClick={() => updateRange([0, last])}>{t('chart.reset')}</button>
        </div>
      )}
    </section>
  )
}
