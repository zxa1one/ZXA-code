'use strict'

/**
 * Helper to define a ZXA code v6.0+ extension module.
 * Extensions run inside an isolated sandboxed worker with zero direct access
 * to Electron main process, Node.js globals, filesystem, network, or secrets.
 */
function defineExtension(mod) {
  if (!mod || typeof mod.executeTool !== 'function') {
    throw new Error('defineExtension requires an object with executeTool(toolName, args, ctx).')
  }
  return mod
}

module.exports = { defineExtension }
