function webLink(input) {
  if (typeof input !== 'string' || input.length > 4096 || /[\x00-\x1f\x7f]/.test(input)) {
    throw new Error('Invalid web link.')
  }
  const url = new URL(input)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Only HTTP and HTTPS web links are supported.')
  }
  return url.href
}

async function openWebLink(shell, input) {
  await shell.openExternal(webLink(input))
  return true
}

module.exports = { webLink, openWebLink }
