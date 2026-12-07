function createCompletionNotifier({ Notification, isWindowFocused, openSession }) {
  const pending = new Map()
  return (event, preferences) => {
    if (event.type !== 'turn-finish' || !event.sessionId || preferences?.completionNotifications === false ||
        isWindowFocused() || !Notification.isSupported()) return false
    const english = preferences?.language === 'en' || preferences?.language === 'en-US'
    const notification = new Notification({
      title: english ? 'Task finished' : '任务完成',
      body: english ? 'Open ZXA code to see the result.' : '打开 ZXA code 查看结果。',
      silent: true,
    })
    pending.get(event.sessionId)?.close()
    if (pending.size >= 32) pending.values().next().value.close()
    pending.set(event.sessionId, notification)
    const forget = () => {
      if (pending.get(event.sessionId) === notification) pending.delete(event.sessionId)
    }
    notification.once('close', forget)
    notification.once('failed', (_event, error) => {
      forget()
      console.warn('[zcode] Notification could not be delivered:', error)
    })
    notification.once('click', () => {
      forget()
      openSession(event.sessionId)
    })
    notification.show()
    return true
  }
}

module.exports = { createCompletionNotifier }
