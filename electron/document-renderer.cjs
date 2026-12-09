function createPdfRenderer(BrowserWindow) {
  return async (html, signal) => {
    signal.throwIfAborted()
    const window = new BrowserWindow({
      show: false,
      skipTaskbar: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
    })
    const close = () => { if (!window.isDestroyed()) window.destroy() }
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event) => event.preventDefault())
    signal.addEventListener('abort', close, { once: true })
    const timeout = setTimeout(close, 15_000)
    try {
      await window.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(html).toString('base64'))
      const pdf = await window.webContents.printToPDF({ pageSize: 'A4', margins: { top: 0.65, bottom: 0.65, left: 0.7, right: 0.7 } })
      signal.throwIfAborted()
      return pdf
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', close)
      close()
    }
  }
}

module.exports = { createPdfRenderer }
