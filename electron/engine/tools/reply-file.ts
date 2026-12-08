import path from 'node:path'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { EngineError } from '../core/errors.js'
import { replyLinkType } from '../reply-links.js'
import { linuxWorkspaceDescriptor } from './workspace.js'
import { resolveWorkspaceFile } from './workspace-files.js'

export function replyFileTarget(href: string) {
  if (replyLinkType(href) !== 'file') throw new Error('Invalid workspace download link.')
  if (/^file:/i.test(href)) {
    const url = new URL(href)
    if (url.hostname && url.hostname !== 'localhost') throw new Error('Remote file links are not supported.')
    return fileURLToPath(url)
  }
  const target = decodeURIComponent(href.replace(/^(?:zxa-file:|sandbox:)/i, ''))
  if (!target || /[\x00-\x1f\x7f]/.test(target) || /^[/\\]{2}/.test(target)) throw new Error('Invalid workspace download path.')
  return target
}

export async function openReplyFile(root: string, href: string) {
  const target = replyFileTarget(href)
  try {
    const file = await resolveWorkspaceFile(root, target)
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    try {
      await linuxWorkspaceDescriptor(root, file, handle.fd)
      const info = await handle.stat()
      if (!info.isFile() || info.nlink !== 1) throw new Error('Expected a regular workspace file.')
      return { name: path.basename(file), handle }
    } catch (error) {
      await handle.close()
      throw error
    }
  } catch (error) {
    if (!/^sandbox:/i.test(href)) throw error
  }
  throw new EngineError('missing-download', '此沙箱链接没有对应的项目文件，请让模型将文件保存到当前项目后重新发链接。',
    'This sandbox link has no matching workspace file. Ask the model to save the file in the current project and share a new link.')
}
