import assert from 'node:assert/strict'
import test from 'node:test'
import { chartCsv, chartPrompt, parseChatChart } from '../dist-electron/core/chart.js'
import { systemPrompt } from '../dist-electron/core/system-prompt.js'

const sample = {
  title: '季度收入',
  unit: '万元',
  labels: ['一月', '二月', '三月'],
  series: [{ name: '收入', values: [12, null, 18] }],
}

test('chat chart accepts line, bar and area data while preserving units and missing points', () => {
  for (const type of ['line', 'bar', 'area']) {
    const data = { ...sample, type }
    assert.deepEqual(parseChatChart(JSON.stringify(data)), data)
  }
})

test('chat chart rejects foreign instructions, malformed data and oversized input', () => {
  const chart = { ...sample, type: 'line' }
  for (const input of [
    '',
    '[1,2,3]',
    '{"type":"line"',
    JSON.stringify({ ...chart, script: 'alert(1)' }),
    JSON.stringify({ ...chart, title: '\u0001' }),
    JSON.stringify({ ...chart, labels: [1, 2, 3] }),
    JSON.stringify({ ...chart, series: [{ name: '收入', values: [3, 4] }] }),
    JSON.stringify({ ...chart, series: [{ ...chart.series[0], url: 'https://example.test' }] }),
    JSON.stringify({ ...chart, series: [{ name: '收入', values: [null, null, null] }] }),
    JSON.stringify({ ...chart, series: [chart.series[0], { ...chart.series[0], name: ' 收入 ' }] }),
    JSON.stringify({ ...chart, series: [{ name: '收入', values: [1, 2, '3'] }] }),
    JSON.stringify(chart).replace('18]', '1e999]'),
    JSON.stringify({ ...chart, labels: Array.from({ length: 301 }, () => 'A') }),
    ' '.repeat(128 * 1024) + JSON.stringify(chart),
  ]) assert.equal(parseChatChart(input), undefined, input.slice(0, 140))
})

test('CSV exports only the selected range and series and protects formula-like labels', () => {
  const chart = parseChatChart(JSON.stringify({
    ...sample, type: 'bar', labels: ['Skipped', '=2+2', 'He said "Hi"'], series: [
      { name: 'Hidden', values: [1, 2, 3] },
      { name: '@Revenue', values: [0, -2, null] },
    ],
  }))
  assert.equal(chartCsv(chart, [1], 1, 2, 'Category'), '\ufeff"Category","\'@Revenue"\r\n"\'=2+2",-2\r\n"He said ""Hi""",\r\n')
})

test('chart instructions are model-independent and stable in every permission mode', () => {
  for (const mode of ['plan', 'ask', 'auto-edit', 'full-access']) {
    const prompt = systemPrompt('/project', 'environment', mode, 'concise')
    assert.ok(prompt.includes(chartPrompt))
    assert.equal(prompt.match(/fenced zxa-chart block/g)?.length, 1)
  }
})
