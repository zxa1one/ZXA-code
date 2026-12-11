import assert from 'node:assert/strict'
import { mkdir, readFile, realpath, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { complete } from '../dist-electron/core/provider.js'
import { environmentDescription, systemPrompt } from '../dist-electron/core/system-prompt.js'
import {
  HISTORY_CAP, HISTORY_SHARE, planToolContext, previousMessages, selectHistory, toolGroupsTokens,
} from '../dist-electron/core/turn-context.js'
import { ApprovalGate } from '../dist-electron/core/permissions.js'
import { executableEnvironment } from '../dist-electron/ecosystem/process.js'
import { PermissionEngine } from '../dist-electron/safety/permission-engine.js'
import { Checkpoints } from '../dist-electron/safety/checkpoint.js'
import { CommandLogs } from '../dist-electron/storage/command-logs.js'
import { ConfigStore } from '../dist-electron/storage/config.js'
import { Hooks } from '../dist-electron/ecosystem/hooks.js'
import { Skills } from '../dist-electron/ecosystem/skills.js'
import { executeTool } from '../dist-electron/tools/index.js'

const frame = (data) => `data: ${JSON.stringify(data)}\n\n`
const ok = () => new Response(frame({ choices: [{ delta: { content: 'ok' } }] }) + 'data: [DONE]\n\n')

async function tempDir(t, prefix) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), prefix)))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

// A tool group shaped like the ones loop.ts appends: an assistant tool call plus its result.
function group(index, size = 4200) {
  return [
    {
      role: 'assistant', content: null,
      tool_calls: [{ id: `call_${index}`, type: 'function', function: { name: 'read_file', arguments: `{"path":"f${index}"}` } }],
    },
    { role: 'tool', tool_call_id: `call_${index}`, content: `result ${index}: `.padEnd(size, 'x') },
  ]
}

test('the in-turn transcript appends byte-identically and compacts once past the high water mark', () => {
  const budget = 40_000
  const instruction = { role: 'system', content: 'SYSTEM PROMPT' }
  const user = { role: 'user', content: 'Do the work' }
  let groups = []
  let sent = []
  let compactions = 0
  let firstCompaction = -1
  let freed = 0

  for (let round = 0; round < 40; round++) {
    groups = [...groups, group(round)]
    const plan = planToolContext(groups, budget)
    if (plan.compacted) {
      compactions++
      firstCompaction = round
      freed = budget - plan.tokens
      // One batch must release at least 30% of the budget, never one group per step.
      assert.ok(freed >= budget * 0.3, `compaction freed only ${freed} of ${budget}`)
      groups = plan.groups
      sent = [instruction, user, ...plan.messages]
      continue
    }
    // Nothing is dropped while the transcript is below the high water mark.
    assert.equal(plan.messages.length, groups.length * 2, `round ${round} dropped groups too early`)
    const messages = [instruction, user, ...plan.messages]
    // Every already-sent message survives unchanged, which is what the upstream prefix cache keys on.
    if (sent.length) {
      assert.equal(JSON.stringify(messages.slice(0, sent.length)), JSON.stringify(sent),
        `round ${round} rewrote an already sent prefix`)
    }
    sent = messages
  }

  assert.equal(compactions, 1, 'the transcript must compact in one batch, not slide every round')
  assert.ok(firstCompaction > 0, 'the high water mark is reached only after many rounds')
  assert.ok(freed >= budget * 0.3)
})

test('previous-turn messages are identical between step 1 and step 2 of a turn', () => {
  const handoffs = Array.from({ length: 6 }, (_, index) => ({
    request: `request ${index}`, answer: `answer ${index}`, progress: [`read_file f${index} (completed)`],
  }))
  const available = 60_000
  const stepOne = previousMessages(handoffs, available, 'do the work')
  const stepTwo = previousMessages(handoffs, available, 'do the work')
  assert.equal(JSON.stringify(stepOne.messages), JSON.stringify(stepTwo.messages))
  // One constant coefficient, so an empty tool transcript no longer shrinks the history slice.
  assert.equal(HISTORY_SHARE, 0.55)
  assert.equal(JSON.stringify(stepOne.messages), JSON.stringify(
    selectHistory(handoffs, Math.min(HISTORY_CAP, Math.floor(available * HISTORY_SHARE)), 'do the work').messages,
  ))
})

test('a relay that rejects prompt_cache_key loses only the hint and the request still succeeds', async () => {
  const bodies = []
  const result = await complete({
    connection: { baseURL: 'https://relay.test/v1', apiKey: 'fake' },
    model: 'test',
    messages: [{ role: 'user', content: 'hi' }],
    signal: new AbortController().signal,
    promptCacheKey: 'session-1',
    fetcher: async (_url, request) => {
      bodies.push(JSON.parse(request.body))
      return bodies.length === 1
        ? new Response('{"error":{"message":"Unrecognized request argument supplied: prompt_cache_key"}}', { status: 400 })
        : ok()
    },
  })
  assert.equal(result.text, 'ok')
  assert.equal(bodies.length, 2)
  assert.equal(bodies[0].prompt_cache_key, 'session-1')
  assert.equal(bodies[1].prompt_cache_key, undefined)
})

test('full-access prompts stop claiming the workspace or the network is restricted', () => {
  const environment = environmentDescription('full-access')
  assert.doesNotMatch(environment, /isolated to the selected project/i)
  assert.doesNotMatch(environment, /no network access/i)
  const prompt = systemPrompt('/tmp/project', environment, 'full-access', 'concise')
  assert.doesNotMatch(prompt, /no network access/i)
  assert.doesNotMatch(prompt, /ask the user to select it/i)
  assert.match(prompt, /ordinary file access \(including ~\/Desktop\)/)
  // Shell isolation does not prevent an explicitly approved outside file read.
  assert.match(environmentDescription('ask'), /isolated to the selected project/i)
  assert.match(systemPrompt('/tmp/project', environmentDescription('ask'), 'ask', 'concise'), /outside file access.*require approval/i)
  assert.match(environmentDescription('plan'), /blocked in plan mode/i)
})

async function toolContext(t) {
  const engineDir = await tempDir(t, 'zxa-eng-')
  const workspace = await tempDir(t, 'zxa-proj-')
  const config = new ConfigStore(engineDir)
  const permissions = new PermissionEngine(engineDir)
  await permissions.initialize()
  return {
    permissions,
    base: {
      root: workspace,
      engineDirectory: engineDir,
      sessionId: 's1',
      turnId: 't1',
      partId: 'p1',
      signal: new AbortController().signal,
      checkpoints: new Checkpoints(path.join(engineDir, 'checkpoints')),
      commandLogs: new CommandLogs(path.join(engineDir, 'logs')),
      approvals: new ApprovalGate(),
      permissions,
      hooks: new Hooks(engineDir),
      skills: new Skills(engineDir, config),
      onApproval: () => {},
      onOutput: () => {},
      onCheckpoint: () => {},
      onCommandComplete: () => {},
    },
  }
}

test('full-access reads and writes ~ paths without approval while risky targets stay gated', async (t) => {
  const { base, permissions } = await toolContext(t)
  const home = await tempDir(t, 'zxa-home-')
  await writeFile(path.join(home, 'notes.txt'), 'home-note\n')
  const previousHome = process.env.HOME
  process.env.HOME = home
  t.after(() => { process.env.HOME = previousHome })

  const read = await executeTool('read_file', { path: '~/notes.txt' }, { ...base, mode: 'full-access' })
  assert.match(read.output, /home-note/)

  const write = await executeTool('write_file', { path: '~/Desktop/out.txt', content: 'written\n' }, { ...base, mode: 'full-access' })
  assert.match(write.output, /Updated/)
  assert.equal(await readFile(path.join(home, 'Desktop', 'out.txt'), 'utf8'), 'written\n')

  // Credentials stay protected even when full access is on.
  await assert.rejects(executeTool('read_file', { path: '~/.ssh/id_rsa' }, { ...base, mode: 'full-access' }),
    /credentials|protected|敏感/i)

  // Irreversible or privileged operations are still refused or gated behind a confirmation.
  const decide = (command) => permissions.evaluate({
    mode: 'full-access', action: 'shell:exec', resource: command, command, projectRoot: base.root,
  }).decision
  assert.equal(decide('sudo ls'), 'ask')
  assert.equal(decide('rm -rf /'), 'deny')
  assert.equal(decide('rm -rf ~'), 'deny')
  const systemFile = process.platform === 'win32' ? 'C:/Windows/zxa-test.conf' : '/etc/zxa-test.conf'
  assert.equal(permissions.evaluate({
    mode: 'full-access', action: 'file:write', resource: systemFile,
    targetPath: systemFile, outsideWorkspace: true,
  }).decision, 'ask')
  assert.equal(permissions.evaluate({
    mode: 'full-access', action: 'file:delete', resource: path.join(home, 'notes.txt'),
    targetPath: path.join(home, 'notes.txt'), outsideWorkspace: true,
  }).decision, 'ask')

  // The same ~ path needs approval when the scope stays inside the workspace.
  const refusing = { ...base, mode: 'ask', approvals: { waitDecision: async () => 'reject' } }
  await assert.rejects(executeTool('read_file', { path: '~/notes.txt' }, refusing), /reject/i)
})

test('third-party MCP and plugin calls still require approval in full-access', async (t) => {
  const { permissions } = await toolContext(t)
  for (const [action, source] of [['plugin:exec', 'plugin'], ['mcp:call', 'mcp']]) {
    assert.equal(permissions.evaluate({ mode: 'full-access', action, resource: 'ext:tool', source }).decision, 'ask', action)
  }
  assert.equal(permissions.evaluate({ mode: 'full-access', action: 'mcp:call', resource: 'ext:tool', source: 'subagent' }).decision, 'ask')
  assert.equal(permissions.evaluate({ mode: 'full-access', action: 'file:read', resource: '/tmp/x', outsideWorkspace: true }).decision, 'allow')
})

test('a stripped PATH still finds the host toolchain', async (t) => {
  if (process.platform === 'win32') {
    const appData = await tempDir(t, 'zxa-appdata-')
    const npmBin = path.join(appData, 'npm')
    await mkdir(npmBin)
    const nodeBin = path.dirname(process.execPath)
    const entries = executableEnvironment({ Path: nodeBin, APPDATA: appData }).PATH.split(path.delimiter)
    assert.equal(entries[0], nodeBin)
    assert.ok(entries.includes(npmBin))
    assert.equal(new Set(entries).size, entries.length, 'PATH entries stay unique')
    return
  }
  const previousPath = process.env.PATH
  process.env.PATH = '/usr/bin:/bin'
  try {
    const PATH = executableEnvironment({ PATH: '/usr/bin:/bin' }).PATH.split(path.delimiter)
    assert.ok(PATH.includes('/opt/homebrew/bin'))
    assert.ok(PATH.includes('/usr/local/bin'))
    assert.ok(PATH.includes('/usr/bin'))
    const home = process.env.HOME ?? ''
    assert.ok(PATH.includes(path.join(home, '.bun', 'bin')))
    assert.ok(PATH.includes(path.join(home, '.cargo', 'bin')))
    assert.ok(PATH.includes(path.join(home, '.local', 'bin')))
    assert.equal(new Set(PATH).size, PATH.length, 'PATH entries stay unique')
  } finally {
    process.env.PATH = previousPath
  }
})

test('planning compacted groups again is a no-op', () => {
  const budget = 20_000
  const groups = Array.from({ length: 30 }, (_, index) => group(index))
  const plan = planToolContext(groups, budget)
  assert.equal(plan.compacted, true)
  assert.ok(plan.tokens <= budget)
  assert.equal(plan.tokens, toolGroupsTokens(plan.groups))
  const again = planToolContext(plan.groups, budget)
  assert.equal(again.compacted, false)
  assert.equal(JSON.stringify(again.messages), JSON.stringify(plan.messages))
})
