const { execFile } = require('node:child_process')
const { constants } = require('node:fs')
const { access } = require('node:fs/promises')
const { homedir } = require('node:os')
const path = require('node:path')
const { promisify } = require('node:util')

const run = promisify(execFile)
const isWindows = process.platform === 'win32'
const isMac = process.platform === 'darwin'

const editors = {
  vscode: { command: 'code', bundle: 'Visual Studio Code.app/Contents/Resources/app/bin/code' },
  cursor: { command: 'cursor', bundle: 'Cursor.app/Contents/Resources/app/bin/code' },
  zed: { command: 'zed', bundle: 'Zed.app/Contents/MacOS/cli' },
}

// Windows installs editors under the per-user Programs folder and exposes .cmd shims on PATH.
function windowsCandidates(name) {
  const local = process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local')
  const programs = process.env.ProgramFiles || 'C:\\Program Files'
  const executables = {
    vscode: [
      path.join(local, 'Programs', 'Microsoft VS Code', 'Code.exe'),
      path.join(programs, 'Microsoft VS Code', 'Code.exe'),
    ],
    cursor: [
      path.join(local, 'Programs', 'cursor', 'Cursor.exe'),
      path.join(programs, 'Cursor', 'Cursor.exe'),
    ],
    zed: [
      path.join(local, 'Programs', 'Zed', 'Zed.exe'),
      path.join(programs, 'Zed', 'Zed.exe'),
    ],
  }
  const shims = ['.cmd', '.exe'].map((extension) => `${editors[name].command}${extension}`)
  const directories = [
    ...(process.env.PATH || '').split(path.delimiter).filter((directory) => path.isAbsolute(directory)),
    path.join(local, 'Programs', 'Microsoft VS Code', 'bin'),
  ]
  return [
    ...executables[name],
    ...directories.flatMap((directory) => shims.map((shim) => path.join(directory, shim))),
  ]
}

function macCandidates(name) {
  const editor = editors[name]
  const installed = ['/Applications', path.join(homedir(), 'Applications')].map((directory) => path.join(directory, editor.bundle))
  const onPath = [
    ...(process.env.PATH || '').split(path.delimiter).filter((directory) => path.isAbsolute(directory)),
    '/opt/homebrew/bin', '/usr/local/bin', path.join(homedir(), '.local', 'bin'),
  ].map((directory) => path.join(directory, editor.command))
  // Cursor also distributes a separate agent CLI. Prefer the editor bundle.
  return name === 'cursor' ? [...installed, ...onPath] : [...onPath, ...installed]
}

async function editorExecutable(name) {
  const candidates = isWindows ? windowsCandidates(name) : macCandidates(name)
  for (const file of candidates) {
    try {
      await access(file, isWindows ? constants.F_OK : constants.X_OK)
      return file
    } catch {
      // Check the next installation location.
    }
  }
  throw new Error('The selected editor is unavailable.')
}

async function openSourceFile(shell, file, location, editor) {
  const { line, column } = location
  const valid = (value) => Number.isSafeInteger(value) && value > 0
  if (!valid(line) || (column !== undefined && !valid(column))) throw new Error('Invalid file location.')
  if (editor === 'system') {
    const error = await shell.openPath(file)
    if (error) throw new Error(error)
    return
  }
  if (editor === 'xcode') {
    if (!isMac) throw new Error('Invalid editor.')
    await run('/usr/bin/xed', ['--line', String(line), file], { timeout: 10_000 })
    return
  }
  if (!Object.hasOwn(editors, editor)) throw new Error('Invalid editor.')
  const target = `${file}:${line}${column ? `:${column}` : ''}`
  const args = editor === 'zed' ? [target] : ['--goto', target]
  const executable = await editorExecutable(editor)
  // .cmd shims on Windows require a shell to resolve.
  await run(executable, args, { timeout: 10_000, shell: isWindows && /\.(cmd|bat)$/i.test(executable) })
}

module.exports = { openSourceFile }
