exports.executeTool = async (toolName, _args, ctx) => {
  if (toolName !== 'quality_files') throw new Error('Unknown project quality tool.')
  const paths = (await ctx.workspace.listFiles('.', 2)).split('\n').map((line) => line.trim())
  return {
    readme: paths.some((file) => /^readme(?:\.|$)/i.test(file)),
    license: paths.some((file) => /^(?:license|copying)(?:\.|$)/i.test(file)),
    tests: paths.some((file) => /^(?:tests?|__tests__)\/$|[.](?:test|spec)\.[a-z]+$/i.test(file)),
  }
}
