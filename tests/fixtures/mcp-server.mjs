import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

const schema = { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] }

export function fixtureServer({ calls = [], prefix = 'fixture', pids } = {}) {
  const server = new Server({ name: 'zcode-test-fixture', version: '1.0.0' }, { capabilities: { tools: { listChanged: true } } })
  server.setRequestHandler(ListToolsRequestSchema, ({ params }) => params?.cursor ? {
    tools: [{ name: 'update', description: 'Change fixture state.', inputSchema: schema }],
  } : {
    tools: [{ name: 'inspect', description: 'Inspect fixture state.', inputSchema: schema, annotations: { readOnlyHint: true } }],
    nextCursor: 'second-page',
  })
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    calls.push(params)
    if (pids && params.arguments?.value === '__test_pids') return { content: [{ type: 'text', text: pids.join(' ') }] }
    return { content: [{ type: 'text', text: `${prefix}:${params.name}:${params.arguments?.value}` }] }
  })
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const child = process.env.ZCODE_TEST_MCP_TRACK_PID
    ? spawn('/bin/sh', ['-c', 'trap "" TERM; sleep 120; :', process.argv[2] ?? 'mcp-fixture'], { stdio: 'ignore' })
    : undefined
  const server = fixtureServer({ prefix: process.env.ZCODE_TEST_MCP_PREFIX, pids: child ? [process.pid, child.pid] : undefined })
  await server.connect(new StdioServerTransport())
}
