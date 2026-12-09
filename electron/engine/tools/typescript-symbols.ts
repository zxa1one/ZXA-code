import { Worker } from 'node:worker_threads'

export interface SymbolQuery {
  root: string
  file: string
  action: 'definition' | 'references' | 'diagnostics'
  line: number
  column: number
}

export async function typescriptSymbols(query: SymbolQuery, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(query.file)) throw new Error('Select a TypeScript or JavaScript source file.')
  return new Promise<string>((resolve, reject) => {
    const worker = new Worker(new URL('./typescript-worker.js', import.meta.url), {
      workerData: query, execArgv: [], env: {}, resourceLimits: { maxOldGenerationSizeMb: 220 },
    })
    const timeout = setTimeout(() => finish(new Error('TypeScript analysis timed out. Narrow the project or use a focused typecheck.')), 15_000)
    const abort = () => finish(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    worker.once('message', ({ output, error }: { output?: string; error?: string }) => finish(error ? new Error(error) : undefined, output))
    worker.once('error', finish)
    worker.once('exit', () => finish(new Error('TypeScript analysis stopped before returning a result.')))
    function finish(error?: unknown, output?: string) {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      void worker.terminate().catch(() => undefined)
      if (error) reject(error)
      else resolve(output ?? '')
    }
  })
}
