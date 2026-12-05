import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { applyEdits, modify } from 'jsonc-parser'

const ALIYUN_PROVIDER_ID = 'alibaba-cn'
const FORMAT_OPTIONS = { insertSpaces: true, tabSize: 2 }
const MAX_BODY_BYTES = 256 * 1024

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = ''
    let size = 0

    req.on('data', (chunk: Buffer) => {
      size += chunk.byteLength
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body is too large'))
        req.destroy()
        return
      }
      body += chunk.toString('utf8')
    })
    req.on('end', () => resolve(body))
    req.on('error', reject)
  })
}

function respond(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(payload))
}

function modelDisplayName(modelId: string) {
  return modelId
    .split(/[-_/]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

export function opencodeLocalBridge(): Plugin {
  return {
    name: 'opencode-local-bridge',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url !== '/local-api/opencode/aliyun') {
          next()
          return
        }

        if (req.method !== 'POST') {
          respond(res, 405, { ok: false, error: 'Method not allowed' })
          return
        }

        try {
          const body = JSON.parse(await readRequestBody(req)) as {
            baseUrl?: unknown
            models?: unknown
            label?: unknown
          }

          const baseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : ''
          const label = typeof body.label === 'string' ? body.label.trim() : ''
          const models = Array.isArray(body.models)
            ? [...new Set(body.models.filter((value): value is string => typeof value === 'string'))]
                .map((value) => value.trim())
                .filter(Boolean)
                .slice(0, 40)
            : []

          if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
            respond(res, 400, { ok: false, error: 'Base URL must start with http:// or https://' })
            return
          }

          const configDir =
            process.env.OPENCODE_CONFIG_DIR ?? path.join(homedir(), '.config', 'opencode')
          const configFile =
            process.env.OPENCODE_CONFIG_FILE ?? path.join(configDir, 'opencode.json')

          let text: string
          try {
            text = await readFile(configFile, 'utf8')
          } catch {
            text = `${JSON.stringify({ $schema: 'https://opencode.ai/config.json' }, null, 2)}\n`
          }

          const applyChange = (propertyPath: Array<string | number>, value: unknown) => {
            const edits = modify(text, propertyPath, value, { formattingOptions: FORMAT_OPTIONS })
            text = applyEdits(text, edits)
          }

          applyChange(
            ['providers', ALIYUN_PROVIDER_ID, 'name'],
            label || '阿里云百炼 / Coding Plan',
          )

          if (baseUrl) {
            applyChange(
              ['providers', ALIYUN_PROVIDER_ID, 'settings', 'baseURL'],
              baseUrl.replace(/\/+$/, ''),
            )
          }

          if (models.length > 0) {
            const modelConfig = Object.fromEntries(
              models.map((modelId) => [
                modelId,
                {
                  name: modelDisplayName(modelId),
                  modelID: modelId,
                },
              ]),
            )
            applyChange(['providers', ALIYUN_PROVIDER_ID, 'models'], modelConfig)
          }

          await mkdir(path.dirname(configFile), { recursive: true })
          await writeFile(configFile, text, { encoding: 'utf8', mode: 0o600 })

          respond(res, 200, {
            ok: true,
            providerID: ALIYUN_PROVIDER_ID,
            configFile,
            nonce: randomBytes(6).toString('hex'),
          })
        } catch (error) {
          respond(res, 500, {
            ok: false,
            error: error instanceof Error ? error.message : 'Unable to write OpenCode config',
          })
        }
      })
    },
  }
}