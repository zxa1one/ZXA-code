import { Document, HeadingLevel, Packer, Paragraph } from 'docx'

export type PdfRenderer = (html: string, signal: AbortSignal) => Promise<Buffer>
export const MAX_DOCUMENT_CONTENT = 120_000

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!)
}

export async function createDocument(
  format: 'pdf' | 'docx', title: string, body: string, signal: AbortSignal, renderPdf?: PdfRenderer,
): Promise<Buffer> {
  const blocks = body.split(/\r?\n/).map((line) => {
    const heading = /^(#{1,3})[ \t]+(.+)$/.exec(line)
    return { level: heading?.[1].length ?? 0, text: heading?.[2] ?? line }
  })
  if (format === 'docx') {
    const headings = [undefined, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3]
    const children = blocks.map(({ level, text }) => new Paragraph({ text, heading: headings[level] }))
    if (title) children.unshift(new Paragraph({ text: title, heading: HeadingLevel.TITLE }))
    return Packer.toBuffer(new Document({ title, sections: [{ children }] }))
  }
  if (!renderPdf) throw new Error('PDF creation is available in the desktop app.')
  const html = blocks.map(({ level, text }) => {
    const tag = level ? `h${level + 1}` : 'p'
    return `<${tag}>${escapeHtml(text) || '&#160;'}</${tag}>`
  }).join('')
  return renderPdf(`<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(title || 'Document')}</title>
<style>body{font:11pt/1.55 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;color:#171717;overflow-wrap:anywhere}
p{margin:0 0 .35em;white-space:pre-wrap;orphans:2;widows:2}h1,h2,h3,h4{break-after:avoid;line-height:1.25}h1{font-size:23pt}</style>
</head><body>${title ? `<h1>${escapeHtml(title)}</h1>` : ''}${html}</body></html>`, signal)
}
