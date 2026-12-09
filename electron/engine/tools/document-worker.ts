import { parentPort, workerData } from 'node:worker_threads'
import { SaxesParser } from 'saxes'
import { getDocumentProxy } from 'unpdf'
import { fromBufferPromise } from 'yauzl'
import type { DocumentFormat, DocumentPages, DocumentReadResult } from './document-text.js'

const MAX_XML_BYTES = 6 * 1024 * 1024
const MAX_PDF_PAGES = 100
const WORD_NAMESPACES = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
])
const OMITTED = '\n\n[Document excerpt limited. Some content was omitted.]'

async function wordText(data: Uint8Array, limit: number): Promise<DocumentReadResult> {
  const zip = await fromBufferPromise(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
    lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true,
  })
  try {
    if (zip.entryCount > 8192) return { failure: 'limit' }
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName !== 'word/document.xml') continue
      if (entry.isEncrypted()) return { failure: 'locked' }
      if (entry.uncompressedSize > MAX_XML_BYTES) return { failure: 'limit' }
      const xml = await zip.openReadStreamPromise(entry)
      const parser = new SaxesParser({ xmlns: true })
      const decoder = new TextDecoder('utf-8', { fatal: true })
      let text = ''
      let truncated = false
      let body = false
      let inText = false
      let read = 0
      const append = (value: string) => {
        const left = limit - text.length
        if (value.length > left) truncated = true
        text += value.slice(0, left)
      }
      parser.on('doctype', () => { throw new Error('Document type declarations are not supported.') })
      parser.on('opentag', ({ uri, local }) => {
        if (!WORD_NAMESPACES.has(uri)) return
        if (local === 'body') body = true
        if (!body) return
        if (local === 't') inText = true
        if (local === 'tab') append('\t')
        if (local === 'br' || local === 'cr') append('\n')
      })
      parser.on('text', (value) => { if (body && inText) append(value) })
      parser.on('closetag', ({ uri, local }) => {
        if (!WORD_NAMESPACES.has(uri)) return
        if (local === 'body') body = false
        if (local === 't') inText = false
        if (body && local === 'p') append('\n')
      })
      for await (const bytes of xml) {
        read += bytes.length
        if (read > MAX_XML_BYTES) return { failure: 'limit' }
        parser.write(decoder.decode(bytes, { stream: true }))
      }
      parser.write(decoder.decode()).close()
      const clean = text.trim()
      return clean ? { text: clean + (truncated ? OMITTED : '') } : { failure: 'empty' }
    }
    return { failure: 'invalid' }
  } finally {
    zip.close()
  }
}

async function pdfText(data: Uint8Array, limit: number, range?: DocumentPages): Promise<DocumentReadResult> {
  const pdf = await getDocumentProxy(data, {
    useWasm: false, useWorkerFetch: false, useSystemFonts: false, disableFontFace: true, enableXfa: false,
  })
  try {
    let text = ''
    const start = range?.start ?? 1
    if (start > pdf.numPages) return { failure: 'page' }
    const end = Math.min(range?.end ?? pdf.numPages, start + MAX_PDF_PAGES - 1, pdf.numPages)
    let truncated = start > 1 || end < pdf.numPages
    for (let index = start; index <= end; index++) {
      const page = await pdf.getPage(index)
      const { items } = await page.getTextContent()
      const pageText = items.map((item) => 'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '').join('')
        // Some PDF generators map CJK glyphs to equivalent Kangxi radicals.
        .replace(/[\u2F00-\u2FD5]/gu, (radical) => radical.normalize('NFKC')).trim()
      page.cleanup()
      if (!pageText) continue
      const section = `\n\n[PDF page ${index}]\n${pageText}`
      const left = limit - text.length
      text += section.slice(0, left)
      if (section.length > left) {
        truncated = true
        break
      }
    }
    return text.trim() ? { text: text.trim() + (truncated ? OMITTED : '') } : { failure: 'empty' }
  } finally {
    await pdf.loadingTask.destroy()
  }
}

const work = workerData as { data: Uint8Array; format: Exclude<DocumentFormat, 'doc'>; limit: number; pages?: DocumentPages }
try {
  const result = await (work.format === 'pdf' ? pdfText(work.data, work.limit, work.pages) : wordText(work.data, work.limit))
  parentPort?.postMessage(result)
} catch (error) {
  parentPort?.postMessage({ failure: error instanceof Error && error.name === 'PasswordException' ? 'locked' : 'invalid' })
} finally {
  parentPort?.close()
}
