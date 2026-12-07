// Example ZXA code v6.0+ sandboxed extension.
// Runs in an isolated VM worker with no access to Node globals, fs, process, or secrets.

exports.executeTool = async function executeTool(toolName, args, ctx) {
  if (toolName !== 'workspace_stats') {
    throw new Error('Unknown tool: ' + toolName)
  }
  const relPath = typeof args?.path === 'string' && args.path.trim() ? args.path.trim() : '.'
  const depth = typeof args?.depth === 'number' ? Math.max(1, Math.min(4, Math.floor(args.depth))) : 3
  ctx.log('Scanning workspace path: ' + relPath + ' (depth ' + depth + ')')
  const listing = await ctx.workspace.listFiles(relPath, depth)
  const lines = String(listing).split('\n').map((line) => line.trim()).filter(Boolean)
  const extCounts = Object.create(null)
  let files = 0
  let directories = 0
  for (const line of lines) {
    if (line.endsWith('/')) {
      directories++
      continue
    }
    files++
    const dot = line.lastIndexOf('.')
    const ext = dot > 0 ? line.slice(dot).toLowerCase() : '(no-ext)'
    extCounts[ext] = (extCounts[ext] || 0) + 1
  }
  const topExtensions = Object.entries(extCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([ext, count]) => ({ ext, count }))
  return {
    path: relPath,
    depth,
    files,
    directories,
    topExtensions,
  }
}
