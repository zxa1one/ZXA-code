import { constants, fstatSync } from 'node:fs'
import { lstat, mkdir, open, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { missing } from '../storage/files.js'
import { EngineError } from '../core/errors.js'

export const MAX_EDIT_BYTES = 4 * 1024 * 1024
export const ignored = new Set(['.git', 'node_modules', 'dist', 'release', '.DS_Store'])

export function protectedWorkspaceEntry(name: string) {
  const file = name.toLowerCase()
  return ['.ssh', '.aws', '.gnupg', '.git', '.git-credentials', '.npmrc', '.netrc', '.kube', '.docker', '.pypirc', 'id_rsa', 'id_ed25519'].includes(file) ||
    (/^\.env(?:\.|$)/.test(file) && !/\.(?:example|sample|template)$/.test(file)) ||
    /\.(?:pem|key|p12|pfx|keychain-db)$/.test(file)
}

function assertWorkspaceEntries(root: string, target: string) {
  if (path.relative(root, target).split(path.sep).some(protectedWorkspaceEntry)) {
    throw new EngineError('protected-file', '文件包含凭据或受保护的工作区元数据。', 'The file contains credentials or protected workspace metadata.')
  }
}

function boundaryError(target: string) {
  return new EngineError('workspace-boundary', `拒绝访问项目目录以外的路径：${target}`, `Path is outside the project directory: ${target}`)
}

export function inside(root: string, candidate: string) {
  const relative = path.relative(root, candidate)
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

/**
 * Expand a leading `~` to the host user's home directory. Only a bare `~` or `~/` prefix is
 * expanded: `~other` and shell-style `$VARS` stay literal so paths cannot silently redirect.
 */
export function expandUserPath(target: string) {
  const home = process.env.HOME || process.env.USERPROFILE || homedir()
  if (target === '~') return home
  if (/^~[\\/]/.test(target)) return path.join(home, target.slice(2))
  return target
}

// Windows resolves drive letters and directory names with its own casing, so compare paths case-insensitively there.
function samePath(left: string, right: string) {
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

export async function workspaceRoot(directory: string) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('Select a project directory first.')
  const resolved = await realpath(directory)
  if (!(await stat(resolved)).isDirectory()) throw new Error('Project path must be a directory.')
  return resolved
}

export async function resolveTarget(root: string, target: string, allowMissing = false): Promise<string> {
  if (typeof target !== 'string' || !target || target.includes('\0')) throw new Error('A valid workspace path is required.')
  const candidate = path.resolve(root, target)
  if (!inside(root, candidate)) throw boundaryError(target)
  assertWorkspaceEntries(root, candidate)
  const components = path.relative(root, candidate).split(path.sep).filter(Boolean)
  // Repeat this check on each operation, including rollback, since directories can be replaced.
  if (!samePath(await realpath(root), root)) throw boundaryError(target)
  let current = root
  for (const [index, component] of components.entries()) {
    current = path.join(current, component)
    try {
      const info = await lstat(current)
      if (info.isSymbolicLink()) {
        const actual = await realpath(current)
        if (!inside(root, actual)) throw boundaryError(target)
        assertWorkspaceEntries(root, actual)
        // Canonical paths make aliases share a checkpoint and preserve symlinks when files are replaced.
        current = actual
      } else if (index < components.length - 1 && !info.isDirectory()) {
        throw new Error(`Parent path is not a directory: ${path.relative(root, current)}`)
      }
    } catch (error) {
      if (!allowMissing || !missing(error)) throw error
      // A dangling symlink cannot be treated as a missing file.
      const info = await lstat(current).catch((cause: unknown) => {
        if (missing(cause)) return undefined
        throw cause
      })
      if (info?.isSymbolicLink()) throw boundaryError(target)
      return path.join(current, ...components.slice(index + 1))
    }
  }
  return current
}

/**
 * Resolve a target path under the active filesystem access scope.
 * - Inside workspace: uses strict `resolveTarget` (blocks external symlinks & credentials).
 * - Outside workspace: only permitted when `allowOutside` is true (e.g. full-access or user-approved
 *   ask/auto-edit); still blocks null bytes, credential files, and dangling symlinks.
 */
export async function resolvePathWithScope(
  root: string,
  requestedTarget: string,
  options?: { allowOutside?: boolean; allowMissing?: boolean },
): Promise<{ file: string; outsideWorkspace: boolean }> {
  const target = expandUserPath(requestedTarget)
  if (typeof target !== 'string' || !target || target.includes('\0')) {
    throw new Error('A valid file path is required.')
  }
  const allowOutside = options?.allowOutside === true
  const allowMissing = options?.allowMissing === true
  const candidate = path.resolve(root, target)
  if (inside(root, candidate)) {
    return { file: await resolveTarget(root, target, allowMissing), outsideWorkspace: false }
  }
  if (!allowOutside) throw boundaryError(target)
  const checkProtected = (fullPath: string) => {
    const parts = path.resolve(fullPath).split(path.sep).filter(Boolean)
    if (parts.some(protectedWorkspaceEntry)) {
      throw new EngineError(
        'protected-file',
        '文件包含凭据或受保护的敏感元数据。',
        'The file contains credentials or protected sensitive metadata.',
      )
    }
  }
  checkProtected(candidate)
  try {
    const actual = await realpath(candidate)
    checkProtected(actual)
    return { file: actual, outsideWorkspace: !inside(root, actual) }
  } catch (error) {
    if (!allowMissing || !missing(error)) throw error
    const info = await lstat(candidate).catch((cause: unknown) => {
      if (missing(cause)) return undefined
      throw cause
    })
    if (info?.isSymbolicLink()) throw boundaryError(target)
    // Walk up until an existing parent directory is found and resolve its realpath.
    const pending: string[] = []
    let cursor = candidate
    while (true) {
      try {
        const resolvedParent = await realpath(cursor)
        checkProtected(resolvedParent)
        const finalPath = pending.length ? path.join(resolvedParent, ...pending) : resolvedParent
        checkProtected(finalPath)
        return { file: finalPath, outsideWorkspace: !inside(root, finalPath) }
      } catch (parentErr) {
        if (!missing(parentErr)) throw parentErr
        const parent = path.dirname(cursor)
        if (parent === cursor) throw parentErr
        pending.unshift(path.basename(cursor))
        cursor = parent
      }
    }
  }
}

export async function missingParents(root: string, file: string) {
  const absent: string[] = []
  let directory = path.dirname(file)
  while (directory !== root) {
    try {
      if (!(await lstat(directory)).isDirectory()) throw new Error(`Invalid parent directory: ${directory}`)
      break
    } catch (error) {
      if (!missing(error)) throw error
      absent.unshift(path.relative(root, directory))
      directory = path.dirname(directory)
    }
  }
  return absent
}

export async function createParents(root: string, file: string) {
  for (const directory of await missingParents(root, file)) {
    const target = await resolveTarget(root, directory, true)
    if (target !== path.join(root, directory)) throw boundaryError(directory)
    await mkdir(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
  }
}

export interface FileState {
  bytes: Buffer
  mode: number
}

export async function linuxWorkspaceDescriptor(root: string, file: string, fd: number) {
  if (process.platform === 'linux') {
    const descriptor = `/proc/self/fd/${fd}`
    const actual = await realpath(descriptor)
    if (actual !== file || !inside(root, actual)) throw boundaryError(path.relative(root, file))
    assertWorkspaceEntries(root, actual)
    return descriptor
  }
  const actual = await realpath(file)
  if (actual !== file || !inside(root, actual)) throw boundaryError(path.relative(root, file))
  assertWorkspaceEntries(root, actual)
  const fdStat = fstatSync(fd)
  const pathStat = await stat(actual)
  if (fdStat.dev !== pathStat.dev || fdStat.ino !== pathStat.ino) {
    throw boundaryError(path.relative(root, file))
  }
  return actual
}

export async function readState(file: string, maxBytes = MAX_EDIT_BYTES, linuxRoot?: string): Promise<FileState | null> {
  let handle
  try {
    // Windows has no O_NOFOLLOW/O_NONBLOCK equivalents for this use; symlinks are rejected by lstat beforehand.
    const flags = constants.O_RDONLY
      | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
      | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0)
    handle = await open(file, flags)
  } catch (error) {
    if (missing(error)) return null
    throw error
  }
  try {
    if (linuxRoot) await linuxWorkspaceDescriptor(linuxRoot, file, handle.fd)
    const info = await handle.stat()
    if (!info.isFile()) throw new Error('Target must be a regular file.')
    if (linuxRoot && info.nlink !== 1) throw new Error('Extension reads require a file with a single directory entry.')
    if (info.size > maxBytes) throw new Error(`File exceeds the ${maxBytes} byte limit.`)
    const chunks: Buffer[] = []
    let length = 0
    while (true) {
      const buffer = Buffer.allocUnsafe(Math.min(65_536, maxBytes + 1 - length))
      const { bytesRead } = await handle.read(buffer)
      if (!bytesRead) break
      length += bytesRead
      if (length > maxBytes) throw new Error(`File exceeds the ${maxBytes} byte limit.`)
      chunks.push(buffer.subarray(0, bytesRead))
    }
    if (linuxRoot) await linuxWorkspaceDescriptor(linuxRoot, file, handle.fd)
    return { bytes: Buffer.concat(chunks, length), mode: info.mode & 0o777 }
  } finally {
    await handle.close()
  }
}

export function decodeText(bytes: Buffer) {
  if (bytes.includes(0)) throw new Error('Binary files cannot be read as text.')
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new Error('File is not valid UTF-8.')
  }
}
