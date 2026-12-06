import { spawn } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

const schema = { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] }

export function fixtureServer({ calls = [], prefix = 'fixture' } = {}) {
  const server = new Server({ name: 'zcode-test-fixture', version: '1.0.0' }, { capabilities: { tools: { listChanged: true } } })
  server.setRequestHandler(ListToolsRequestSchema, ({ params }) => params?.cursor ? {
    tools: [{ name: 'update', description: 'Change fixture state.', inputSchema: schema }],
  } : {
    tools: [{ name: 'inspect', description: 'Inspect fixture state.', inputSchema: schema, annotations: { readOnlyHint: true } }],
    nextCursor: 'second-page',
  })
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    calls.push(params)
    return { content: [{ type: 'text', text: `${prefix}:${params.name}:${params.arguments?.value}` }] }
  })
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.ZCODE_TEST_MCP_PID_FILE) {
    const child = spawn('/bin/sh', ['-c', 'trap "" TERM; sleep 120'], { stdio: 'ignore' })
    await writeFile(process.env.ZCODE_TEST_MCP_PID_FILE, `${process.pid} ${child.pid}`)
  }
  const server = fixtureServer({ prefix: process.env.ZCODE_TEST_MCP_PREFIX })
  await server.connect(new StdioServerTransport())
}
