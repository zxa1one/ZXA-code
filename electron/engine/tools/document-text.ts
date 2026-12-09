import { Worker } from 'node:worker_threads'
import { EngineError } from '../core/errors.js'

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
export type DocumentFormat = 'pdf' | 'docx' | 'doc'
type DocumentFailure = 'empty' | 'invalid' | 'limit' | 'locked' | 'page' | 'timeout'
export type DocumentReadResult = { text: string } | { failure: DocumentFailure }
export interface DocumentPages { start: number; end: number }

export function documentFormat(name: string, mime = ''): DocumentFormat | undefined {
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf'
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || /\.docx$/i.test(name)) return 'docx'
  if (mime === 'application/msword' || /\.doc$/i.test(name)) return 'doc'
}

export async function readDocumentText(
  bytes: Buffer, format: DocumentFormat, name: string, limit: number, signal: AbortSignal, pages?: DocumentPages,
) {
  signal.throwIfAborted()
  const label = JSON.stringify(name)
  if (format === 'doc') {
    throw new EngineError('attachment-doc', `请先将旧版 Word 文档 ${label} 另存为 .docx，再重新上传。`,
      `Save the legacy Word document ${label} as .docx, then attach it again.`)
  }
  if (bytes.length > MAX_DOCUMENT_BYTES) {
    throw new EngineError('attachment-size', `文档 ${label} 超过 10 MiB。`, `Document ${label} exceeds 10 MiB.`)
  }
  const data = new Uint8Array(bytes)
  const result = await new Promise<DocumentReadResult>((resolve, reject) => {
    const worker = new Worker(new URL('./document-worker.js', import.meta.url), {
      workerData: { data, format, limit, pages }, transferList: [data.buffer], env: {},
      execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 128 },
    })
    const stop = () => {
      cleanup()
      reject(signal.reason)
    }
    const timer = setTimeout(() => finish({ failure: 'timeout' }), 12_000)
    signal.addEventListener('abort', stop, { once: true })
    worker.once('message', finish)
    worker.once('error', () => finish({ failure: 'invalid' }))
    worker.once('exit', () => finish({ failure: 'invalid' }))
    function cleanup() {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      void worker.terminate().catch(() => undefined)
    }
    function finish(value: DocumentReadResult) {
      cleanup()
      resolve(value)
    }
  })
  signal.throwIfAborted()
  if ('text' in result) return result.text
  const message: Record<DocumentFailure, [string, string]> = {
    empty: format === 'pdf'
      ? [`PDF ${label} 未找到可提取的文字。扫描件请先做 OCR，或上传可选中文字的版本。`,
        `No selectable text was found in PDF ${label}. Apply OCR first if it is a scan.`]
      : [`Word 文档 ${label} 没有可提取的正文。`, `Word document ${label} has no extractable text.`],
    invalid: [`无法读取文档 ${label}，请确认格式正确并尝试重新另存。`,
      `Could not read document ${label}. Check the file format and try saving a new copy.`],
    limit: [`文档 ${label} 展开后过大，请拆成较小的文件。`, `Document ${label} expands beyond the reading limit. Split it into smaller files.`],
    locked: [`文档 ${label} 已加密，请上传解锁后的副本。`, `Document ${label} is encrypted. Attach an unlocked copy.`],
    page: [`PDF ${label} 不包含指定页码。`, `PDF ${label} does not contain the requested starting page.`],
    timeout: [`读取文档 ${label} 超时，请尝试拆分后上传。`, `Reading document ${label} timed out. Try attaching a smaller section.`],
  }
  throw new EngineError('attachment-' + result.failure, ...message[result.failure])
}
