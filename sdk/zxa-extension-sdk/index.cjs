'use strict'

/**
 * Helper to define a ZXA code v6.2 extension module.
 * Z Engine 3.1 runs extensions in a separate process with verified OS isolation.
 * Use the context API for workspace access.
 */
function defineExtension(mod) {
  if (!mod || typeof mod.executeTool !== 'function') {
    throw new Error('defineExtension requires an object with executeTool(toolName, args, ctx).')
  }
  return mod
}

module.exports = { defineExtension }
