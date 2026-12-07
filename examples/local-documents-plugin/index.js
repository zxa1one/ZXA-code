exports.executeTool = async (toolName, args, ctx) => {
  if (toolName !== 'find_document_text') throw new Error('Unknown document tool.')
  if (typeof args.path !== 'string' || !/\.(?:md|txt)$/i.test(args.path) ||
      typeof args.query !== 'string' || !args.query.trim() || args.query.length > 120) {
    throw new Error('Provide a Markdown or text path and a non-empty query of 120 characters or fewer.')
  }
  const query = args.query.toLowerCase()
  const text = await ctx.workspace.readFile(args.path, 1, 200)
  return { matches: text.split('\n').filter((line) => /^\d+ \| /.test(line) && line.toLowerCase().includes(query)).slice(0, 20) }
}
