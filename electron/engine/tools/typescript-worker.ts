import { parentPort, workerData } from 'node:worker_threads'
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { getLibFiles, libFolderInMemoryPath, ts } from '@ts-morph/common'
import type { SymbolQuery } from './typescript-symbols.js'
import { inside, protectedWorkspaceEntry } from './workspace.js'

const MAX_FILES = 1800
const MAX_SOURCE_BYTES = 20 * 1024 * 1024
type DirectoryEntries = { files: string[]; directories: string[] }
type MatchFiles = (
  directory: string, extensions: readonly string[] | undefined, excludes: readonly string[] | undefined,
  includes: readonly string[] | undefined, caseSensitive: boolean, cwd: string, depth: number,
  entries: (directory: string) => DirectoryEntries, realpath: (candidate: string) => string,
) => string[]
// The compiler's config globber accepts a filesystem adapter. Use it without following directory symlinks.
const { matchFiles } = ts as typeof ts & { matchFiles: MatchFiles }

function querySymbols(query: SymbolQuery) {
  const { root, file, action, line, column } = query
  const libraries = new Map(getLibFiles().map(({ fileName, text }) => [`${libFolderInMemoryPath}/${fileName}`, text]))
  const libraryPath = (filename: string) => filename.replace(/\\/g, '/')
  const scope = (base: string, candidate: string) => inside(base, candidate) &&
    !path.relative(base, candidate).split(path.sep).some(protectedWorkspaceEntry)
  const allowed = (candidate: string) => {
    const location = path.resolve(root, candidate)
    if (!scope(root, location)) return false
    try {
      const actual = realpathSync(location)
      return scope(root, actual)
    } catch {
      return false
    }
  }
  const cache = new Map<string, string | undefined>()
  let sourceBytes = 0
  const readFile = (candidate: string) => {
    const library = libraries.get(libraryPath(candidate))
    if (library !== undefined) return library
    const location = path.resolve(root, candidate)
    if (cache.has(location)) return cache.get(location)
    if (!allowed(location) || cache.size >= MAX_FILES) return undefined
    try {
      const stat = statSync(location)
      if (!stat.isFile() || stat.size > 1024 * 1024 || sourceBytes + stat.size > MAX_SOURCE_BYTES) return undefined
      const source = readFileSync(location, 'utf8')
      sourceBytes += stat.size
      cache.set(location, source)
      return source
    } catch {
      return undefined
    }
  }
  const fileExists = (candidate: string) => libraries.has(libraryPath(candidate)) ||
    allowed(candidate) && ts.sys.fileExists(path.resolve(root, candidate))
  const directoryExists = (candidate: string) => libraryPath(candidate) === libFolderInMemoryPath ||
    allowed(candidate) && ts.sys.directoryExists(path.resolve(root, candidate))
  const entries = (directory: string): DirectoryEntries => {
    const result: DirectoryEntries = { files: [], directories: [] }
    if (!allowed(directory)) return result
    try {
      for (const entry of readdirSync(path.resolve(root, directory), { withFileTypes: true })) {
        if (protectedWorkspaceEntry(entry.name)) continue
        if (entry.isDirectory()) result.directories.push(entry.name)
        if (entry.isFile()) result.files.push(entry.name)
      }
    } catch { /* Missing project directories have no entries. */ }
    return result
  }
  const readDirectory: NonNullable<ts.LanguageServiceHost['readDirectory']> = (directory, extensions, excludes, includes, depth) => {
    return matchFiles(directory, extensions, excludes, includes, ts.sys.useCaseSensitiveFileNames, root,
      Math.min(8, depth ?? 8), entries, (candidate) => candidate).slice(0, MAX_FILES)
  }
  let config: string | undefined
  for (let folder = path.dirname(file); inside(root, folder); folder = path.dirname(folder)) {
    config = ['tsconfig.json', 'jsconfig.json'].map((name) => path.join(folder, name)).find(fileExists)
    if (config || folder === root) break
  }
  const defaults = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, allowJs: true }
  const parsed = config ? ts.parseJsonConfigFileContent(ts.readConfigFile(config, readFile).config ?? {},
    { fileExists, readFile, readDirectory, useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames }, path.dirname(config)) : undefined
  const files = parsed?.fileNames ?? readDirectory(root, ['.ts', '.tsx', '.js', '.jsx'], ['**/node_modules/**', '**/dist/**'], undefined)
  const host: ts.LanguageServiceHost = {
    getCompilationSettings: () => ({ ...defaults, ...parsed?.options, plugins: undefined, noEmit: true }),
    getScriptFileNames: () => [...new Set([file, ...files])],
    getScriptVersion: () => '0',
    getScriptSnapshot: (candidate) => {
      const source = readFile(candidate)
      return source === undefined ? undefined : ts.ScriptSnapshot.fromString(source)
    },
    getCurrentDirectory: () => root,
    getDefaultLibFileName: (options) => `${libFolderInMemoryPath}/${ts.getDefaultLibFileName(options)}`,
    useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
    readFile, fileExists, directoryExists, readDirectory,
    getDirectories: (candidate) => entries(candidate).directories,
  }
  if (readFile(file) === undefined) throw new Error('TypeScript source could not be read within the analysis limits.')
  const service = ts.createLanguageService(host)
  try {
    const source = service.getProgram()?.getSourceFile(file)
    if (!source) throw new Error('TypeScript source was not loaded.')
    const location = (target: ts.SourceFile, offset: number) => {
      const { line, character } = target.getLineAndCharacterOfPosition(offset)
      return `${path.relative(root, target.fileName)}:${line + 1}:${character + 1}`
    }
    if (action === 'diagnostics') {
      const entries = [...service.getSyntacticDiagnostics(file), ...service.getSemanticDiagnostics(file)]
      return entries.slice(0, 60).map((diagnostic) => `${location(source, diagnostic.start ?? 0)} TS${diagnostic.code} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`).join('\n')
        || 'No TypeScript diagnostics for this file.'
    }
    if (line > source.getLineStarts().length || column > source.text.split(/\r\n|[\n\r\u2028\u2029]/)[line - 1].length + 1) {
      throw new Error('Line or column lies outside the file.')
    }
    const offset = source.getPositionOfLineAndCharacter(line - 1, column - 1)
    const entries = action === 'definition' ? service.getDefinitionAtPosition(file, offset) : service.getReferencesAtPosition(file, offset)
    const output = (entries ?? []).slice(0, 80).flatMap(({ fileName, textSpan }) => {
      const target = scope(root, fileName) && allowed(fileName) ? service.getProgram()?.getSourceFile(fileName) : undefined
      return target ? [location(target, textSpan.start)] : []
    })
    return output.length ? [...new Set(output)].join('\n') : 'No matching workspace symbols at that position.'
  } finally {
    service.dispose()
  }
}

try {
  parentPort?.postMessage({ output: querySymbols(workerData as SymbolQuery) })
} catch (error) {
  parentPort?.postMessage({ error: error instanceof Error ? error.message : 'TypeScript analysis failed.' })
} finally {
  parentPort?.close()
}
