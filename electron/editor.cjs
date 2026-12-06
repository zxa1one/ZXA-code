const { execFile } = require('node:child_process')
const { constants } = require('node:fs')
const { access } = require('node:fs/promises')
const { homedir } = require('node:os')
const path = require('node:path')
const { promisify } = require('node:util')

const run = promisify(execFile)
const editors = {
  vscode: { command: 'code', bundle: 'Visual Studio Code.app/Contents/Resources/app/bin/code' },
  cursor: { command: 'cursor', bundle: 'Cursor.app/Contents/Resources/app/bin/code' },
  zed: { command: 'zed', bundle: 'Zed.app/Contents/MacOS/cli' },
}

async function editorExecutable(name) {
  const editor = editors[name]
  const installed = ['/Applications', path.join(homedir(), 'Applications')].map((directory) => path.join(directory, editor.bundle))
  const onPath = [
    ...(process.env.PATH || '').split(path.delimiter).filter((directory) => path.isAbsolute(directory)),
    '/opt/homebrew/bin', '/usr/local/bin', path.join(homedir(), '.local', 'bin'),
  ].map((directory) => path.join(directory, editor.command))
  // Cursor also distributes a separate agent CLI. Prefer the editor bundle.
  for (const file of name === 'cursor' ? [...installed, ...onPath] : [...onPath, ...installed]) {
    try {
      await access(file, constants.X_OK)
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
    await run('/usr/bin/xed', ['--line', String(line), file], { timeout: 10_000 })
    return
  }
  if (!Object.hasOwn(editors, editor)) throw new Error('Invalid editor.')
  const target = `${file}:${line}${column ? `:${column}` : ''}`
  const args = editor === 'zed' ? [target] : ['--goto', target]
  await run(await editorExecutable(editor), args, { timeout: 10_000 })
}

module.exports = { openSourceFile }
