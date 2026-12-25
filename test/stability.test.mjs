import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { setImmediate as tick, setTimeout as sleep } from 'node:timers/promises'
import { apply, parsePrediction } from '../index.js'

// Synthetic host, in-memory HTTP and no file-backed statistics.
const user = 'PRIVATE_INPUT_831'
const assistant = 'PRIVATE_REPLY_832'
const suggestion = 'PRIVATE_SUGGESTION_833'
const model = { provider: 'fake', model: 'chat' }
const turn = [
  { type: 'turn/start' },
  { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: user }] } },
  { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: assistant }] } } },
  { type: 'turn/end', data: { reason: { kind: 'completed' } } },
]

function fixture(t, { stall, fail, timeoutMs = 2000 } = {}) {
  const routes = new Map()
  const calls = []
  const reads = []
  const logs = []
  let emit, release
  const gate = new Promise(resolve => { release = resolve })
  const dispose = apply({
    logger: {
      info: (...args) => logs.push(['info', ...args]),
      warn: (...args) => logs.push(['warn', ...args]),
    },
    webServer: { register({ path, handler }) { routes.set(path, handler) } },
    on(name, fn) { if (name === 'session/event') emit = fn },
    get(name) {
      if (name === 'sessionQuery') return {
        async readSession(id) { reads.push(id); return { events: turn } },
      }
    },
    llm: {
      async prepareCall(config) {
        calls.push(config)
        if (fail) throw new Error('model unavailable')
        if (stall === 'prepare') await gate
        return {
          config,
          async *stream() {
            if (stall === 'stream') await gate
            yield { type: 'text-delta', text: suggestion }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }, { ...model, timeoutMs, statsFile: false })
  t.after(() => { dispose(); release() })

  async function request(endpoint, body, query) {
    const path = '/composer-autocomplete/' + endpoint
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
    req.method = body ? 'POST' : 'GET'
    req.url = query ? path + '?' + new URLSearchParams(query) : path
    let code, json
    await routes.get(path)(req, {
      writeHead(status) { code = status },
      end(data) { json = JSON.parse(data) },
    })
    assert.equal(code, 200, JSON.stringify(json))
    return json
  }
  const state = body => request('state', body)
  const poll = (sessionId = 'a', extra) => request('suggestion', null, { sessionId, ...extra })
  const live = (events = turn) => events.forEach(ev => emit({ id: 'a' }, ev))
  return { request, state, poll, live, calls, reads, logs, release }
}

test('alternating polls from stale windows cannot change settings or re-run predictions', async t => {
  const { state, poll, calls, request } = fixture(t)
  const initial = await state({ init: true, enabled: true, predictOnOpen: true, contextTurns: 3, memory: false })
  const windows = [
    ['a', { turns: 1, memory: 0, onOpen: 1 }],
    ['b', { turns: 2, memory: 1, onOpen: 1 }],
  ]
  for (let i = 0; i < 4; i++) {
    for (const [id, prefs] of windows) {
      await poll(id, prefs)
      await tick()
    }
  }
  assert.equal(calls.length, 2)
  assert.equal((await request('stats')).totals.dropped, 0)
  assert.equal(initial.settingsReady, true)
  assert.ok(Number.isInteger(initial.settingsRevision))
  for (const [id] of windows) {
    const result = await poll(id)
    assert.equal(result.status, 'ready')
    for (const key of ['settingsReady', 'settingsRevision', 'enabled', 'predictOnOpen', 'contextTurns', 'memory']) {
      assert.equal(result[key], initial[key], key)
    }
    assert.equal(result.contextTurns, 3)
    assert.equal(result.memory, false)
  }
})

test('a stale init cannot undo an explicit disable or roll back partial changes', async t => {
  const { state, poll, calls } = fixture(t)
  const stale = { init: true, enabled: true, predictOnOpen: true, contextTurns: 1, memory: false }
  const first = await state(stale)
  await state({ contextTurns: 4, memory: true, predictOnOpen: false })
  const off = await state({ enabled: false })
  const again = await state(stale)
  assert.equal(again.enabled, false)
  assert.equal(again.contextTurns, 4)
  assert.equal(again.memory, true)
  assert.equal(again.predictOnOpen, false)
  assert.equal(again.settingsRevision, off.settingsRevision)
  assert.ok(off.settingsRevision > first.settingsRevision)
  assert.equal((await poll()).enabled, false)
  await tick()
  assert.equal(calls.length, 0)
})

test('on-open off excludes pre-enable turns but permits the next live completion', async t => {
  const { state, poll, live, calls, reads } = fixture(t)
  await state({ init: true, enabled: false, predictOnOpen: false })
  live()
  await state({ enabled: true })
  await poll('a')
  await tick()
  assert.equal(calls.length, 0)
  await poll('b', { onOpen: 1 })
  await tick()
  assert.deepEqual(reads, [])
  assert.equal(calls.length, 0)
  live()
  await tick()
  assert.equal((await poll()).status, 'ready')
  assert.equal(calls.length, 1)
})

test('model selection alone does not mark a session history as loaded', async t => {
  const { state, poll, live, calls, reads } = fixture(t)
  await state({ init: true, enabled: true, predictOnOpen: true })
  live([{ type: 'model/selection', data: model }])
  await poll('a')
  await tick()
  assert.deepEqual(reads, ['a'])
  assert.equal((await poll()).status, 'ready')
  assert.equal(calls.length, 1)
})

for (const stall of ['prepare', 'stream']) {
  test('hard timeout even when ' + stall + ' ignores cancellation and resolves late', async t => {
    const { state, poll, request, calls, release } = fixture(t, { stall, timeoutMs: 100 })
    await state({ init: true, enabled: true, predictOnOpen: true })
    await poll()
    await tick()
    assert.equal(calls.length, 1)
    await sleep(180)
    assert.equal((await poll()).outcome, 'TIMEOUT')
    release()
    await tick()
    const late = await poll()
    assert.equal(late.outcome, 'TIMEOUT')
    assert.equal(late.status, 'error')
    assert.equal(late.suggestion, null)
    const { totals } = await request('stats')
    assert.equal(totals.predictions, 1)
    assert.equal(totals.outcomes.TIMEOUT, 1)
    assert.equal(totals.outcomes.PREDICTED, 0)
  })
}

for (const action of ['dismiss', 'accept before reset', 'accept after reset', 'settings']) {
  test('stats reset excludes earlier suggestions on ' + action, async t => {
    const { state, poll, request, live } = fixture(t)
    await state({ init: true, enabled: true, predictOnOpen: true })
    await poll()
    await tick()
    const { id, text } = (await poll()).suggestion
    const accept = { sessionId: 'a', kind: 'accept', suggestionId: id, text }
    if (action === 'accept before reset') await request('provenance', accept)
    await request('stats/reset', { action: 'reset' })
    if (action === 'accept after reset') await request('provenance', accept)
    if (action === 'dismiss') await request('dismiss', { sessionId: 'a', id })
    if (action === 'settings') await state({ enabled: true, contextTurns: 2 })
    // Sending a message settles the accepted choice. No new turn/end yet.
    if (action.startsWith('accept')) live([turn[0], {
      type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] },
    }])
    const { totals } = await request('stats')
    for (const key of ['predictions', 'resolved', 'ignored', 'dropped', 'acceptedUnchanged', 'acceptedEdited', 'savedChars']) {
      assert.equal(totals[key], 0, key)
    }
  })
}

test('host logger receives events without echoing chat or suggestion text', async t => {
  for (const fail of [false, true]) {
    const { state, poll, logs } = fixture(t, { fail })
    await state({ init: true, enabled: true, predictOnOpen: true })
    await poll()
    await tick()
    assert.equal((await poll()).status, fail ? 'error' : 'ready')
    assert.ok(logs.some(([level]) => level === (fail ? 'warn' : 'info')))
    for (const secret of [user, assistant, suggestion]) assert.ok(!JSON.stringify(logs).includes(secret))
  }
})

test('wrapped refusal markers stay silent and ordinary mentions stay visible', () => {
  for (const raw of [
    '（NO_PREDICTION）', '(NO_PREDICTION)', '[NO_PREDICTION]', '【NO_PREDICTION】',
    '1. NO_PREDICTION', '> **NO_PREDICTION**', '建议：NO_PREDICTION',
    '{"suggestion":"NO_PREDICTION"}', '```\nNO_PREDICTION\n```',
  ]) assert.deepEqual(parsePrediction(raw), { text: '', abstained: true }, raw)
  const question = '为什么模型会输出 NO_PREDICTION？'
  assert.deepEqual(parsePrediction(question), { text: question, abstained: false })
})
