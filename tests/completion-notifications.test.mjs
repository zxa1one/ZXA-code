import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { createCompletionNotifier } from '../electron/completion-notifications.cjs'

test('desktop task notifications respect focus and settings and reopen only the finished chat', () => {
  let focused = true
  let available = true
  const shown = []
  const opened = []
  class NotificationFixture extends EventEmitter {
    static isSupported() { return available }
    constructor(options) { super(); this.options = options }
    show() { shown.push(this) }
    close() { this.emit('close') }
  }
  const send = createCompletionNotifier({
    Notification: NotificationFixture, isWindowFocused: () => focused, openSession: (id) => opened.push(id),
  })
  const finished = { type: 'turn-finish', sessionId: 'chat-1', message: { content: 'private source code' } }
  assert.equal(send(finished, {}), false)
  focused = false
  assert.equal(send({ ...finished, type: 'turn-aborted' }, {}), false)
  assert.equal(send({ ...finished, type: 'turn-error' }, {}), false)
  assert.equal(send(finished, { completionNotifications: false }), false)
  available = false
  assert.equal(send(finished, {}), false)
  available = true
  assert.equal(send(finished, { language: 'en' }), true)
  assert.equal(shown[0].options.title, 'Task finished')
  assert.doesNotMatch(JSON.stringify(shown[0].options), /private source code/)
  shown[0].emit('click')
  assert.deepEqual(opened, ['chat-1'])
  assert.equal(send({ ...finished, sessionId: 'chat-2' }, {}), true)
  assert.equal(shown[1].options.title, '任务完成')
})
