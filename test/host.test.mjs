import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { apply, clampContextTurns, cleanSuggestion, parsePrediction, pickLastExchange, pickRecentExchanges, pickSessionModel } from '../index.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Build a small event log for history tests. */
function makeEvents(exchanges) {
  const events = []
  let turn = 0
  for (const ex of exchanges) {
    turn += 1
    events.push({ type: 'turn/start', data: { turn } })
    if (ex.synthetic) {
      events.push({ type: 'user/message', data: { content: [{ type: 'text', text: ex.synthetic }], source: { kind: 'agent' } } })
    } else if (ex.user) {
      events.push({ type: 'user/message', data: { content: [{ type: 'text', text: ex.user }], source: { kind: 'user' } } })
    }
    if (ex.assistant) {
      const content = []
      if (ex.reasoning) content.push({ type: 'reasoning', text: ex.reasoning })
      content.push({ type: 'text', text: ex.assistant })
      events.push({ type: 'assistant/message', data: { turn, step: 1, message: { content } } })
    }
    events.push({ type: 'turn/end', data: { turn, reason: { kind: ex.kind || 'completed' } } })
  }
  return events
}

function makeCtx({ replies = [], delayMs = 0, history = null, historyDelayMs = 0, live = null, providers = null, models = null, prepareFail = null, streamFail = null } = {}) {
  const routes = new Map()
  const handlers = new Map()
  const calls = []
  const prepareCalls = []
  const historyReads = []
  const liveReads = []
  const queue = [...replies]
  const ctx = {
    logger: { info() {}, warn() {} },
    llm: {
      ...(providers ? { listProviders: async () => providers } : {}),
      ...(providers && models ? { listModels: async (provider) => (models[provider] || []).map((m) => (typeof m === 'string' ? { id: m, name: m, provider } : { ...m, provider })) } : {}),
      async prepareCall(config, signal, configure) {
        prepareCalls.push({ ...config })
        if (prepareFail && prepareFail[config.provider]) {
          const spec = prepareFail[config.provider]
          const err = new Error(typeof spec === 'string' ? spec : (spec.message || 'prepare failed'))
          err.code = typeof spec === 'string' ? 'NO_ADAPTER' : (spec.code || 'NO_ADAPTER')
          throw err
        }
        const configured = configure ? configure({ ...config }, { reasoning: { efforts: [{ id: 'low' }] } }) : config
        return {
          config: { ...configured },
          async *stream(options) {
            calls.push(options)
            if (delayMs) await sleep(delayMs)
            if (streamFail && streamFail[config.provider]) {
              const f = streamFail[config.provider]
              yield { type: 'finish', reason: { kind: 'error', failure: { code: f.code || 'MISSING_CREDENTIAL', message: f.message || 'credential missing' } } }
              return
            }
            if (signal?.aborted) {
              yield { type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'aborted' } } }
              return
            }
            const reply = queue.length ? queue.shift() : '默认预测。'
            // split into two deltas to exercise accumulation
            const mid = Math.max(1, Math.floor(reply.length / 2))
            yield { type: 'text-delta', index: 0, text: reply.slice(0, mid) }
            yield { type: 'text-delta', index: 0, text: reply.slice(mid) }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
    webServer: {
      register(def) {
        routes.set(def.path, def.handler)
        return () => routes.delete(def.path)
      },
    },
    on(name, cb) {
      handlers.set(name, cb)
      return () => handlers.delete(name)
    },
    get(name) {
      if (name === 'sessions' && live) {
        return {
          get(sid) {
            if (!(sid in live)) return undefined
            return {
              async readEvents() {
                liveReads.push(sid)
                return live[sid]
              },
            }
          },
        }
      }
      if (name === 'sessionQuery' && history) {
        return {
          async readSession(sid) {
            historyReads.push(sid)
            if (historyDelayMs) await sleep(historyDelayMs)
            if (!(sid in history)) throw new Error('session not found: ' + sid)
            return { session: { id: sid }, inheritedEventCount: 0, events: history[sid] }
          },
        }
      }
      return undefined
    },
  }
  return { ctx, routes, handlers, calls, prepareCalls, historyReads, liveReads }
}

function makeCaller(routes) {
  return async function call(route, { method = 'GET', body, query } = {}) {
    let url = route
    if (query) url += '?' + new URLSearchParams(query).toString()
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')])
    req.method = method
    req.url = url
    const res = {
      code: 0, payload: null,
      writeHead(code) { this.code = code },
      end(text) { this.payload = text ? JSON.parse(text) : null },
    }
    const handler = routes.get(route)
    assert.ok(handler, 'route must be registered: ' + route)
    await handler(req, res)
    return { code: res.code, json: res.payload }
  }
}

async function waitSettled(call, sid, { timeoutMs = 1500, onOpen, turns, memory } = {}) {
  const started = Date.now()
  for (;;) {
    const query = { sessionId: sid }
    if (onOpen !== undefined) query.onOpen = String(onOpen)
    if (turns !== undefined) query.turns = String(turns)
    if (memory !== undefined) query.memory = String(memory)
    const { json } = await call('/composer-autocomplete/suggestion', { query })
    if (json.status === 'ready' || json.status === 'error' || json.abstained === true) return json
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for prediction')
    await sleep(10)
  }
}

async function turn(call, handlers, sid, userText, assistantText) {
  const session = { id: sid }
  const emit = (event) => handlers.get('session/event')(session, event)
  emit({ type: 'turn/start', data: { turn: 1 } })
  emit({ type: 'user/message', data: { content: [{ type: 'text', text: userText }], source: { kind: 'user' } } })
  emit({ type: 'assistant/message', data: { message: { content: [{ type: 'reasoning', text: '内部推理不应被发送' }, { type: 'text', text: assistantText }] } } })
  emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  return waitSettled(call, sid)
}

// ---------- pure cleanup tests ----------
assert.equal(cleanSuggestion('“建议：继续测试”'), '继续测试')
assert.equal(cleanSuggestion('Suggestion: "Run the tests again"'), 'Run the tests again')
assert.equal(cleanSuggestion('{"suggestion":"下一步先备份"}'), '下一步先备份')
assert.equal(cleanSuggestion('```\n建议: 修一下 B\n```'), '修一下 B')
assert.equal(cleanSuggestion('   '), '')
assert.equal(cleanSuggestion('null'), '')
assert.equal(cleanSuggestion('第一行\n第二行'), '第一行')
assert.equal(cleanSuggestion('abcdefghij', 4), 'abcd')

// ---------- pure history extraction ----------
{
  const hx = pickLastExchange(makeEvents([
    { user: '第一问', assistant: '第一答' },
    { synthetic: '注入的上下文', assistant: '第二答', reasoning: '思考' },
    { user: '第三问', assistant: '第三答' },
  ]))
  assert.equal(hx.user, '第三问')
  assert.equal(hx.assistant, '第三答')
  assert.equal(hx.completed, true)
  const unfinished = pickLastExchange(makeEvents([{ user: '在吗', assistant: '' }, { user: '继续', assistant: '一半', kind: 'interrupted' }]))
  assert.equal(unfinished.user, '继续')
  assert.equal(unfinished.completed, false, 'interrupted turn is not a completed exchange')
  const noHuman = pickLastExchange(makeEvents([{ synthetic: '只有系统注入', assistant: '好' }]))
  assert.equal(noHuman.user, '')
}

// ---------- host state machine (live events) ----------
{
  const { ctx, routes, handlers, calls, historyReads } = makeCtx({ replies: ['继续，把 B 也改掉。', '建议：跑一遍测试。'] })
  const dispose = apply(ctx, { provider: 'p', model: 'm', timeoutMs: 2000, maxOutputTokens: 320 })
  const call = makeCaller(routes)

  // default disabled: a GET neither creates state nor triggers anything
  let r = await call('/composer-autocomplete/suggestion', { query: { sessionId: 's1' } })
  assert.equal(r.code, 200)
  assert.equal(r.json.enabled, false)
  assert.equal(r.json.suggestion, null)
  assert.equal(r.json.status, 'idle')
  assert.equal(historyReads.length, 0, 'disabled polling never reads history')

  // enabled but no presence yet: events alone do not call the model
  r = await call('/composer-autocomplete/state', { method: 'POST', body: { enabled: true } })
  assert.equal(r.json.enabled, true)
  {
    const session = { id: 's0' }
    const emit = (event) => handlers.get('session/event')(session, event)
    emit({ type: 'turn/start', data: { turn: 1 } })
    emit({ type: 'user/message', data: { content: [{ type: 'text', text: '修一下 A' }], source: { kind: 'user' } } })
    emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '改好了。' }] } } })
    emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await sleep(20)
    assert.equal(calls.length, 0, 'no helper call without a mounted composer (presence)')
  }

  // poll s1 first (mounts presence, no history service), then run a turn
  r = await call('/composer-autocomplete/suggestion', { query: { sessionId: 's1' } })
  assert.equal(r.json.status, 'idle')
  await sleep(5)
  let res = await turn(call, handlers, 's1', '修一下 A', '改好了。')
  assert.equal(res.status, 'ready')
  assert.equal(res.suggestion.text, '继续，把 B 也改掉。')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].reasoningEffort, 'low')
  assert.equal(calls[0].maxTokens, 320)
  assert.equal(calls[0].provider, 'p')
  assert.equal(calls[0].model, 'm')
  assert.ok(calls[0].system.includes('输入预测器'))
  const sent = calls[0].messages[0].content[0].text
  assert.ok(sent.includes('修一下 A'))
  assert.ok(sent.includes('改好了。'))
  assert.ok(!sent.includes('内部推理不应被发送'), 'reasoning blocks are not leaked to helper input')
  assert.equal(calls[0].messages[0].role, 'user')

  // dismiss by id
  const id1 = res.suggestion.id
  r = await call('/composer-autocomplete/dismiss', { method: 'POST', body: { sessionId: 's1', id: id1 + 999 } })
  assert.equal(r.code, 200)
  r = await call('/composer-autocomplete/suggestion', { query: { sessionId: 's1' } })
  assert.equal(r.json.suggestion.id, id1, 'wrong id does not dismiss')
  r = await call('/composer-autocomplete/dismiss', { method: 'POST', body: { sessionId: 's1', id: id1 } })
  r = await call('/composer-autocomplete/suggestion', { query: { sessionId: 's1' } })
  assert.equal(r.json.suggestion, null)
  await sleep(20)
  await call('/composer-autocomplete/suggestion', { query: { sessionId: 's1' } })
  await sleep(20)
  assert.equal(calls.length, 1, 'a dismissed exchange is not re-predicted by polling')
  r = await call('/composer-autocomplete/suggestion', { query: { sessionId: 's1' } })
  assert.equal(r.json.suggestion, null)

  // second turn → second reply cleaned
  res = await turn(call, handlers, 's1', '改完了吗？', '已经改完并验证。')
  assert.equal(res.status, 'ready')
  assert.equal(res.suggestion.text, '跑一遍测试。')
  assert.equal(calls.length, 2)
  assert.ok(calls[1].messages[0].content[0].text.includes('已经改完并验证。'))

  // synthetic user-role context does not count as the human prompt
  {
    const session = { id: 's1' }
    const emit = (event) => handlers.get('session/event')(session, event)
    emit({ type: 'turn/start', data: { turn: 2 } })
    emit({ type: 'user/message', data: { content: [{ type: 'text', text: 'synthetic injected context' }], source: { kind: 'agent' } } })
    emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'ok' }] } } })
    emit({ type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
    await sleep(20)
    assert.equal(calls.length, 2, 'no call when the turn has no real human message')
  }

  // new turn/start clears visible suggestion immediately
  {
    const session = { id: 's1' }
    const emit = (event) => handlers.get('session/event')(session, event)
    emit({ type: 'turn/start', data: { turn: 3 } })
    r = await call('/composer-autocomplete/suggestion', { query: { sessionId: 's1' } })
    assert.equal(r.json.suggestion, null)
  }

  // disabled: events never call the model, polling never reads history
  await call('/composer-autocomplete/state', { method: 'POST', body: { enabled: false } })
  {
    const session = { id: 's1' }
    const emit = (event) => handlers.get('session/event')(session, event)
    emit({ type: 'turn/start', data: { turn: 4 } })
    emit({ type: 'user/message', data: { content: [{ type: 'text', text: '再试一次' }], source: { kind: 'user' } } })
    emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '完成了。' }] } } })
    emit({ type: 'turn/end', data: { turn: 4, reason: { kind: 'completed' } } })
    await sleep(20)
    assert.equal(calls.length, 2, 'disabled toggle makes no helper call')
    r = await call('/composer-autocomplete/suggestion', { query: { sessionId: 's1' } })
    assert.equal(r.json.enabled, false)
    assert.equal(r.json.suggestion, null)
  }

  // re-enable, but only presence sessions generate
  await call('/composer-autocomplete/state', { method: 'POST', body: { enabled: true } })
  r = await call('/composer-autocomplete/suggestion', { query: { sessionId: 's2' } })
  assert.equal(r.json.status, 'idle')
  {
    const s3 = { id: 's3' }
    const emit3 = (event) => handlers.get('session/event')(s3, event)
    emit3({ type: 'turn/start', data: { turn: 1 } })
    emit3({ type: 'user/message', data: { content: [{ type: 'text', text: '不该有建议' }], source: { kind: 'user' } } })
    emit3({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '确实。' }] } } })
    emit3({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await sleep(20)
    assert.equal(calls.length, 2, 'non-present session makes no helper call')
  }

  // status route
  r = await call('/composer-autocomplete/status')
  assert.equal(r.code, 200)
  assert.equal(r.json.ok, true)
  assert.ok(r.json.present.includes('s2'))
  assert.equal(r.json.config.provider, 'p')

  // bad requests
  r = await call('/composer-autocomplete/suggestion')
  assert.equal(r.code, 400)
  r = await call('/composer-autocomplete/state', { method: 'POST', body: { enabled: 'yes' } })
  assert.equal(r.code, 400)
  r = await call('/composer-autocomplete/state', { method: 'GET' })
  assert.equal(r.code, 405)

  // dispose removes routes and handler
  dispose()
  assert.equal(routes.size, 0)
  assert.equal(handlers.size, 0)
}

// ---------- timeout path: error is reported once and polling never retries ----------
{
  const slow = makeCtx({ replies: ['太迟了', '也不该再试'], delayMs: 200 })
  const disposeSlow = apply(slow.ctx, { provider: 'p', model: 'm', timeoutMs: 30 })
  const callSlow = makeCaller(slow.routes)
  await callSlow('/composer-autocomplete/state', { method: 'POST', body: { enabled: true } })
  await callSlow('/composer-autocomplete/suggestion', { query: { sessionId: 't1' } })
  await sleep(5)
  const t0 = Date.now()
  const out = await turn(callSlow, slow.handlers, 't1', '在吗', '在的')
  assert.equal(out.status, 'error')
  assert.ok(/timed out/.test(out.error))
  assert.equal(out.suggestion, null)
  assert.ok(Date.now() - t0 < 1500)
  await sleep(60)
  for (let i = 0; i < 3; i += 1) {
    await callSlow('/composer-autocomplete/suggestion', { query: { sessionId: 't1' } })
    await sleep(20)
  }
  assert.equal(slow.calls.length, 1, 'a failed prediction is not retried on every poll')
  disposeSlow()
}

// ---------- history hydration: opening an old session after restart ----------
{
  const history = {
    oldA: makeEvents([
      { user: '第一轮的问题', assistant: '第一轮的回答' },
      { user: '帮我写个排序', assistant: '好的，这是快排代码。', reasoning: '内部推理不应出现' },
    ]),
    oldB: makeEvents([{ user: '讲讲量子力学', assistant: '量子力学研究微观粒子的运动规律。' }]),
    unfinished: makeEvents([
      { user: '在吗', assistant: '在的' },
      { user: '继续', assistant: '只写了一半', kind: 'interrupted' },
    ]),
  }
  const h = makeCtx({ replies: ['再帮我优化一下。', '给我一个日常生活的例子。', '新一轮的预测。'], history })
  const disposeH = apply(h.ctx, { provider: 'p', model: 'm', timeoutMs: 2000 })
  const hcall = makeCaller(h.routes)
  await hcall('/composer-autocomplete/state', { method: 'POST', body: { enabled: true } })
  assert.equal(h.calls.length, 0, 'nothing is predicted before a composer is opened')

  // First poll of oldA (fresh Host, no live events at all) hydrates from the log.
  let rA = await hcall('/composer-autocomplete/suggestion', { query: { sessionId: 'oldA' } })
  assert.equal(rA.code, 200)
  const settledA = await waitSettled(hcall, 'oldA')
  assert.equal(settledA.status, 'ready')
  assert.equal(settledA.suggestion.text, '再帮我优化一下。')
  assert.equal(h.calls.length, 1)
  assert.deepEqual(h.historyReads, ['oldA'], 'the log is read exactly once')
  const sentA = h.calls[0].messages[0].content[0].text
  assert.ok(sentA.includes('帮我写个排序'))
  assert.ok(sentA.includes('好的，这是快排代码。'))
  assert.ok(!sentA.includes('第一轮'), 'only the latest exchange is sent')
  assert.ok(!sentA.includes('内部推理不应出现'), 'reasoning never leaves the session log')

  // Repeated polls: no second read, no second model call, same suggestion id.
  for (let i = 0; i < 3; i += 1) await hcall('/composer-autocomplete/suggestion', { query: { sessionId: 'oldA' } })
  await sleep(20)
  assert.deepEqual(h.historyReads, ['oldA'])
  assert.equal(h.calls.length, 1)
  rA = await hcall('/composer-autocomplete/suggestion', { query: { sessionId: 'oldA' } })
  assert.equal(rA.json.suggestion.id, settledA.suggestion.id)

  // Opening oldB triggers its own prediction with its own text.
  const settledB = await waitSettled(hcall, 'oldB')
  assert.equal(settledB.status, 'ready')
  assert.equal(settledB.suggestion.text, '给我一个日常生活的例子。')
  assert.equal(h.calls.length, 2)
  assert.notEqual(settledB.suggestion.id, settledA.suggestion.id)
  assert.ok(h.calls[1].messages[0].content[0].text.includes('量子力学'))

  // Switching back and forth keeps each session's own suggestion.
  for (let round = 0; round < 2; round += 1) {
    const a = await hcall('/composer-autocomplete/suggestion', { query: { sessionId: 'oldA' } })
    const b = await hcall('/composer-autocomplete/suggestion', { query: { sessionId: 'oldB' } })
    assert.equal(a.json.suggestion.text, '再帮我优化一下。')
    assert.equal(b.json.suggestion.text, '给我一个日常生活的例子。')
  }
  assert.equal(h.calls.length, 2, 'switching sessions reuses cached suggestions')

  // An interrupted last turn is not a completed exchange: no call.
  await hcall('/composer-autocomplete/suggestion', { query: { sessionId: 'unfinished' } })
  await sleep(30)
  await hcall('/composer-autocomplete/suggestion', { query: { sessionId: 'unfinished' } })
  await sleep(20)
  assert.equal(h.historyReads.filter((x) => x === 'unfinished').length, 1)
  assert.equal(h.calls.length, 2, 'unfinished history is not predicted')

  // A missing session logs a read failure once and never retries from polling.
  await hcall('/composer-autocomplete/suggestion', { query: { sessionId: 'ghost' } })
  await sleep(20)
  await hcall('/composer-autocomplete/suggestion', { query: { sessionId: 'ghost' } })
  await sleep(20)
  assert.equal(h.historyReads.filter((x) => x === 'ghost').length, 1)
  assert.equal(h.calls.length, 2)

  // Status diagnostics expose per-session state without suggestion text.
  const status = await hcall('/composer-autocomplete/status')
  assert.ok(status.json.sessions.some((s) => s.sessionId === 'oldA' && s.initialized && s.completed && s.hasSuggestion))
  assert.ok(!JSON.stringify(status.json).includes('再帮我优化一下'))

  // After dismissing, polling must not regenerate; a new completed turn does.
  await hcall('/composer-autocomplete/dismiss', { method: 'POST', body: { sessionId: 'oldA', id: settledA.suggestion.id } })
  for (let i = 0; i < 3; i += 1) {
    await hcall('/composer-autocomplete/suggestion', { query: { sessionId: 'oldA' } })
    await sleep(15)
  }
  assert.equal(h.calls.length, 2, 'dismissed history suggestion stays dismissed across polls')
  const after = await hcall('/composer-autocomplete/suggestion', { query: { sessionId: 'oldA' } })
  assert.equal(after.json.suggestion, null)

  const liveTurn = await turn(hcall, h.handlers, 'oldA', '再换个思路', '好的，换个角度说明。')
  assert.equal(liveTurn.status, 'ready')
  assert.equal(liveTurn.suggestion.text, '新一轮的预测。')
  assert.equal(h.calls.length, 3)
  assert.ok(h.calls[2].messages[0].content[0].text.includes('换个角度说明'))
  disposeH()
}

// ---------- optional "predict when opening a session" preference ----------
{
  const history = {
    optA: makeEvents([{ user: '优化一下这个函数', assistant: '这是优化后的版本。' }]),
    optB: makeEvents([{ user: '写一个单元测试', assistant: '好的，测试如下。' }]),
  }
  const o = makeCtx({ replies: ['再加一个边界检查。', '帮我跑一下测试。', '实时回合后的预测。'], history })
  const disposeO = apply(o.ctx, { provider: 'p', model: 'm', timeoutMs: 2000 })
  const ocall = makeCaller(o.routes)

  // default is ON; /state accepts the optional boolean and reports it back
  let r = await ocall('/composer-autocomplete/status')
  assert.equal(r.json.predictOnOpen, true, 'open-session prediction defaults to on')
  r = await ocall('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: false } })
  assert.equal(r.json.enabled, true)
  assert.equal(r.json.predictOnOpen, false)
  r = await ocall('/composer-autocomplete/status')
  assert.equal(r.json.predictOnOpen, false)

  // OFF: opening an unseen past session (polling with onOpen=0) never reads its
  // log and never calls the model; Host state alone (no query) also stays off.
  for (let i = 0; i < 3; i += 1) {
    await ocall('/composer-autocomplete/suggestion', { query: { sessionId: 'optA', onOpen: '0' } })
    await sleep(15)
  }
  await ocall('/composer-autocomplete/suggestion', { query: { sessionId: 'optA' } })
  await sleep(25)
  assert.equal(o.historyReads.length, 0, 'no history read while the option is off')
  assert.equal(o.calls.length, 0, 'no model call while the option is off')
  r = await ocall('/composer-autocomplete/suggestion', { query: { sessionId: 'optA', onOpen: '0' } })
  assert.equal(r.json.status, 'idle')
  assert.equal(r.json.suggestion, null)
  r = await ocall('/composer-autocomplete/status')
  assert.ok(r.json.present.includes('optA'), 'presence is still refreshed while the option is off')
  assert.ok(!r.json.sessions.some((s) => s.sessionId === 'optA' && s.hasSuggestion))

  // Turning the option on (authoritative per-poll onOpen=1) predicts the session
  // that was opened while it was off.
  const settledA = await waitSettled(ocall, 'optA', { onOpen: '1' })
  assert.equal(settledA.status, 'ready')
  assert.equal(settledA.suggestion.text, '再加一个边界检查。')
  assert.deepEqual(o.historyReads, ['optA'])
  assert.equal(o.calls.length, 1)
  assert.ok(o.calls[0].messages[0].content[0].text.includes('优化一下这个函数'))

  // Another unseen session stays untouched while polls carry onOpen=0.
  await ocall('/composer-autocomplete/suggestion', { query: { sessionId: 'optB', onOpen: '0' } })
  await sleep(25)
  assert.deepEqual(o.historyReads, ['optA'], 'optB is not hydrated while off')
  assert.equal(o.calls.length, 1)

  // Turning the option back on via /state lets later polls hydrate optB.
  r = await ocall('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
  assert.equal(r.json.predictOnOpen, true)
  const settledB = await waitSettled(ocall, 'optB')
  assert.equal(settledB.status, 'ready')
  assert.equal(settledB.suggestion.text, '帮我跑一下测试。')
  assert.deepEqual(o.historyReads, ['optA', 'optB'])
  assert.equal(o.calls.length, 2)
  const stillA = await ocall('/composer-autocomplete/suggestion', { query: { sessionId: 'optA', onOpen: '1' } })
  assert.equal(stillA.json.suggestion.text, '再加一个边界检查。', 'optA keeps its own suggestion')

  // Even with the option off, a live completed turn still predicts normally.
  r = await ocall('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: false } })
  assert.equal(r.json.predictOnOpen, false)
  await ocall('/composer-autocomplete/suggestion', { query: { sessionId: 'liveWithPrefOff', onOpen: '0' } })
  const session = { id: 'liveWithPrefOff' }
  const emit = (event) => o.handlers.get('session/event')(session, event)
  emit({ type: 'turn/start', data: { turn: 1 } })
  emit({ type: 'user/message', data: { content: [{ type: 'text', text: '实时问题' }], source: { kind: 'user' } } })
  emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '实时回答' }] } } })
  emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const settledLive = await waitSettled(ocall, 'liveWithPrefOff', { onOpen: '0' })
  assert.equal(settledLive.status, 'ready')
  assert.equal(settledLive.suggestion.text, '实时回合后的预测。')
  assert.equal(o.calls.length, 3, 'turn/end prediction is unaffected by the open-session option')
  assert.equal(o.historyReads.length, 2, 'live events need no history read')
  disposeO()
}

// ---------- live session path: in-memory readEvents ----------
{
  const live = { live1: makeEvents([{ user: '线上的问题', assistant: '线上的回答' }]) }
  const c = makeCtx({ replies: ['线上去重后的预测。'], live })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true } })
  const settled = await waitSettled(callC, 'live1')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, '线上去重后的预测。')
  assert.deepEqual(c.liveReads, ['live1'])
  assert.equal(c.historyReads.length, 0)
  assert.equal(c.calls.length, 1)
  disposeC()
}

// ---------- race: a live turn/start while history is still loading wins ----------
{
  const history = { race: makeEvents([{ user: '旧问题', assistant: '旧回答' }]) }
  const c = makeCtx({ replies: ['根据实时对话的预测。'], history, historyDelayMs: 60 })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true } })
  const first = await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'race' } })
  assert.equal(first.json.status, 'idle', 'history read started in the background')
  // Live events arrive before the slow history read resolves.
  const s = { id: 'race' }
  const emit = (event) => c.handlers.get('session/event')(s, event)
  emit({ type: 'turn/start', data: { turn: 1 } })
  emit({ type: 'user/message', data: { content: [{ type: 'text', text: '新问题' }], source: { kind: 'user' } } })
  emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '新回答' }] } } })
  emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const settled = await waitSettled(callC, 'race')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, '根据实时对话的预测。')
  await sleep(90) // let the stale history read resolve and be discarded
  const after = await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'race' } })
  assert.equal(after.json.suggestion.text, '根据实时对话的预测。')
  assert.equal(c.calls.length, 1, 'stale history never starts a second prediction')
  const sent = c.calls[0].messages[0].content[0].text
  assert.ok(sent.includes('新问题') && sent.includes('新回答'))
  assert.ok(!sent.includes('旧问题') && !sent.includes('旧回答'))
  disposeC()
}

// ---------- pure session-model extraction ----------
{
  assert.equal(pickSessionModel([]), null)
  assert.deepEqual(pickSessionModel(makeEvents([{ user: 'hi', assistant: 'hello' }])), null)
  const events = [
    { type: 'model/selection', data: { provider: 'local', model: 'local-chat' } },
    { type: 'request/header', data: { header: { config: { provider: 'vendor', model: 'vendor-flash' } } } },
    { type: 'turn/start', data: { turn: 1 } },
  ]
  assert.deepEqual(pickSessionModel(events), { provider: 'vendor', model: 'vendor-flash' }, 'the latest recorded request model wins')
  assert.deepEqual(pickSessionModel([{ type: 'model/selection', data: { provider: 'p', model: 'm', reasoningEffort: 'high' } }]), { provider: 'p', model: 'm' })
}

// ---------- auto model: follow the session's own model ----------
{
  const providers = [{ id: 'local', name: 'Local' }, { id: 'other', name: 'Other' }]
  const models = { local: [{ id: 'local-embed', name: 'Embedding' }, { id: 'local-chat', name: 'Local Chat' }], other: ['other-flash'] }
  const c = makeCtx({ replies: ['本地模型的预测。'], providers, models })
  const disposeC = apply(c.ctx, { timeoutMs: 2000 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
  let status = await callC('/composer-autocomplete/status')
  assert.equal(status.json.config.provider, 'auto')
  assert.equal(status.json.config.model, 'auto')
  assert.equal(status.json.config.maxOutputTokens, 512)
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'auto1' } })
  await sleep(5)
  const s = { id: 'auto1' }
  const emit = (event) => c.handlers.get('session/event')(s, event)
  emit({ type: 'model/selection', data: { provider: 'local', model: 'local-chat', reasoningEffort: 'low' } })
  emit({ type: 'turn/start', data: { turn: 1 } })
  emit({ type: 'user/message', data: { content: [{ type: 'text', text: '在吗' }], source: { kind: 'user' } } })
  emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '在的。' }] } } })
  emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const settled = await waitSettled(callC, 'auto1')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, '本地模型的预测。')
  assert.equal(c.calls.length, 1)
  assert.equal(c.calls[0].provider, 'local')
  assert.equal(c.calls[0].model, 'local-chat', 'auto follows the model the session itself uses, not the cheapest catalog entry')
  assert.equal(c.calls[0].maxTokens, 512)
  status = await callC('/composer-autocomplete/status')
  const row = status.json.sessions.find((x) => x.sessionId === 'auto1')
  assert.deepEqual(row.sessionModel, { provider: 'local', model: 'local-chat' })
  assert.deepEqual(row.resolved, { provider: 'local', model: 'local-chat', source: 'session' })
  disposeC()
}

// ---------- auto model: no session model yet → cheap text model from catalog ----------
{
  const providers = [{ id: 'vendor', name: 'Vendor' }]
  const models = { vendor: [{ id: 'vendor-embed', name: 'Text Embedding' }, { id: 'vendor-reasoner', name: 'Deep Reasoner' }, { id: 'vendor-mini-fast', name: 'Mini Fast Chat' }] }
  const c = makeCtx({ replies: ['目录里最轻的模型的预测。'], providers, models })
  const disposeC = apply(c.ctx, { timeoutMs: 2000 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'cat1' } })
  await sleep(5)
  const s = { id: 'cat1' }
  const emit = (event) => c.handlers.get('session/event')(s, event)
  emit({ type: 'turn/start', data: { turn: 1 } })
  emit({ type: 'user/message', data: { content: [{ type: 'text', text: '随便聊聊' }], source: { kind: 'user' } } })
  emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '好啊。' }] } } })
  emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const settled = await waitSettled(callC, 'cat1')
  assert.equal(settled.status, 'ready')
  assert.equal(c.calls.length, 1)
  assert.equal(c.calls[0].provider, 'vendor')
  assert.equal(c.calls[0].model, 'vendor-mini-fast', 'non-text and heavy models are ranked below a light chat model')
  const status = await callC('/composer-autocomplete/status')
  assert.equal(status.json.sessions.find((x) => x.sessionId === 'cat1').resolved.source, 'catalog')
  disposeC()
}

// ---------- legacy explicit config that cannot be called falls back to the session model ----------
{
  const providers = [{ id: 'local', name: 'Local' }]
  const models = { local: ['local-chat'] }
  for (const mode of ['prepare', 'stream']) {
    const c = makeCtx({
      replies: ['回退成功的预测。'],
      providers,
      models,
      ...(mode === 'prepare'
        ? { prepareFail: { 'deepseek-account': { code: 'NO_ADAPTER', message: 'no adapter registered for provider "deepseek-account"' } } }
        : { streamFail: { 'deepseek-account': { code: 'MISSING_CREDENTIAL', message: 'DeepSeek account is not signed in' } } }),
    })
    const disposeC = apply(c.ctx, { provider: 'deepseek-account', model: 'deepseek-flash', timeoutMs: 2000 })
    const callC = makeCaller(c.routes)
    await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
    await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'fb-' + mode } })
    await sleep(5)
    const s = { id: 'fb-' + mode }
    const emit = (event) => c.handlers.get('session/event')(s, event)
    emit({ type: 'request/header', data: { header: { config: { provider: 'local', model: 'local-chat' } } } })
    emit({ type: 'turn/start', data: { turn: 1 } })
    emit({ type: 'user/message', data: { content: [{ type: 'text', text: '帮我写个函数' }], source: { kind: 'user' } } })
    emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '写好了。' }] } } })
    emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    const settled = await waitSettled(callC, 'fb-' + mode)
    assert.equal(settled.status, 'ready', mode + ' failure should fall back, got: ' + settled.error)
    assert.equal(settled.suggestion.text, '回退成功的预测。')
    assert.equal(c.prepareCalls[0].provider, 'deepseek-account')
    assert.equal(c.prepareCalls[0].model, 'deepseek-flash')
    const lastCall = c.calls[c.calls.length - 1]
    assert.equal(lastCall.provider, 'local')
    assert.equal(lastCall.model, 'local-chat')
    const status = await callC('/composer-autocomplete/status')
    assert.deepEqual(status.json.sessions.find((x) => x.sessionId === 'fb-' + mode).resolved, { provider: 'local', model: 'local-chat', source: 'session' })
    disposeC()
  }
}

// ---------- history hydration also restores the recorded session model ----------
{
  const h = makeCtx({
    replies: ['历史会话的模型预测。'],
    providers: [{ id: 'vendor', name: 'Vendor' }],
    models: { vendor: ['vendor-chat'] },
    history: {
      oldModel: [
        { type: 'model/selection', data: { provider: 'vendor', model: 'vendor-chat' } },
        ...makeEvents([{ user: '旧问题', assistant: '旧回答' }]),
      ],
    },
  })
  const disposeH = apply(h.ctx, { timeoutMs: 2000 })
  const callH = makeCaller(h.routes)
  await callH('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
  const settled = await waitSettled(callH, 'oldModel')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, '历史会话的模型预测。')
  assert.equal(h.calls[0].provider, 'vendor')
  assert.equal(h.calls[0].model, 'vendor-chat')
  const status = await callH('/composer-autocomplete/status')
  const row = status.json.sessions.find((x) => x.sessionId === 'oldModel')
  assert.deepEqual(row.sessionModel, { provider: 'vendor', model: 'vendor-chat' })
  assert.deepEqual(row.resolved, { provider: 'vendor', model: 'vendor-chat', source: 'session' })
  disposeH()
}

// ---------- all candidates fail: readable error, and dismiss clears the error state ----------
{
  const c = makeCtx({
    replies: ['不会被用到'],
    providers: [{ id: 'p1', name: 'P1' }],
    models: { p1: ['p1-chat'] },
    streamFail: { p1: { code: 'AUTH', message: 'invalid api key' } },
  })
  const disposeC = apply(c.ctx, { timeoutMs: 2000 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'bad' } })
  await sleep(5)
  const s = { id: 'bad' }
  const emit = (event) => c.handlers.get('session/event')(s, event)
  emit({ type: 'turn/start', data: { turn: 1 } })
  emit({ type: 'user/message', data: { content: [{ type: 'text', text: '你好' }], source: { kind: 'user' } } })
  emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '你好。' }] } } })
  emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const settled = await waitSettled(callC, 'bad')
  assert.equal(settled.status, 'error')
  assert.ok(settled.error.includes('AUTH'), 'error carries the provider failure code: ' + settled.error)
  assert.ok(settled.error.includes('invalid api key'))
  assert.ok(settled.error.includes('p1/p1-chat'), 'error names the tried model(s): ' + settled.error)
  assert.equal(settled.suggestion, null)
  // Esc on the inline error sends /dismiss; the Host clears the error and does
  // not predict again for the same exchange.
  let r = await callC('/composer-autocomplete/dismiss', { method: 'POST', body: { sessionId: 'bad' } })
  assert.equal(r.json.ok, true)
  r = await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'bad' } })
  assert.equal(r.json.status, 'idle')
  assert.equal(r.json.error, null)
  assert.equal(c.calls.length, 1, 'dismissed error is not retried by polling')
  disposeC()
}

// ---------- multi-round context: pure helpers ----------
{
  assert.equal(clampContextTurns(1), 1)
  assert.equal(clampContextTurns(5), 5)
  assert.equal(clampContextTurns(0, 1), 1)
  assert.equal(clampContextTurns(6, 1), 1)
  assert.equal(clampContextTurns('3'), 3)
  assert.equal(clampContextTurns(2.5, 1), 1)
  assert.equal(clampContextTurns('auto', 1), 1)
  const events = makeEvents([
    { user: '问题一', assistant: '回答一' },
    { synthetic: '注入', assistant: '注入回答' },
    { user: '问题二', assistant: '回答二', reasoning: '思考' },
    { user: '问题三', assistant: '', kind: 'interrupted' },
    { user: '问题四', assistant: '回答四' },
  ])
  const recent = pickRecentExchanges(events, 5)
  assert.deepEqual(recent, [
    { user: '问题一', assistant: '回答一', provenance: 'unknown' },
    { user: '问题二', assistant: '回答二', provenance: 'unknown' },
    { user: '问题四', assistant: '回答四', provenance: 'unknown' },
  ], 'only completed real human/assistant exchanges are collected')
  assert.deepEqual(pickRecentExchanges(events, 2), [{ user: '问题二', assistant: '回答二', provenance: 'unknown' }, { user: '问题四', assistant: '回答四', provenance: 'unknown' }])
  assert.deepEqual(pickRecentExchanges(events, 1), [{ user: '问题四', assistant: '回答四', provenance: 'unknown' }])
}

// ---------- multi-round context: live turns, 1–5 selection, re-predict on change ----------
{
  const replies = ['预测甲', '预测乙', '预测丙', '预测丁', '切换后的预测戊']
  const c = makeCtx({ replies })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 3 } })
  let status = await callC('/composer-autocomplete/status')
  assert.equal(status.json.contextTurns, 3)
  assert.equal(status.json.config.contextTurns, 3)
  // invalid depth is rejected without changing state
  let bad = await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, contextTurns: 6 } })
  assert.equal(bad.code, 400)
  bad = await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, contextTurns: 2.5 } })
  assert.equal(bad.code, 400)
  status = await callC('/composer-autocomplete/status')
  assert.equal(status.json.contextTurns, 3)

  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'multi', onOpen: '1', turns: '3' } })
  await sleep(5)
  async function liveTurn(user, assistant) {
    const s = { id: 'multi' }
    const emit = (event) => c.handlers.get('session/event')(s, event)
    emit({ type: 'turn/start', data: { turn: 1 } })
    emit({ type: 'user/message', data: { content: [{ type: 'text', text: user }], source: { kind: 'user' } } })
    emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: assistant }] } } })
    emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    return waitSettled(callC, 'multi')
  }
  let res = await liveTurn('问题一', '回答一')
  assert.equal(res.status, 'ready', 'first live multi-turn prediction failed: ' + JSON.stringify(res))
  assert.equal(res.suggestion.text, '预测甲')
  let sent = c.calls[0].messages[0].content[0].text
  assert.ok(sent.includes('问题一') && sent.includes('回答一'))
  res = await liveTurn('问题二', '回答二')
  assert.equal(res.suggestion.text, '预测乙')
  sent = c.calls[1].messages[0].content[0].text
  assert.ok(sent.includes('问题一') && sent.includes('问题二'), 'second round predicts with round 1 + round 2')
  assert.ok(sent.indexOf('问题一') < sent.indexOf('问题二'), 'older round comes first')
  res = await liveTurn('问题三', '回答三')
  assert.equal(res.suggestion.text, '预测丙')
  sent = c.calls[2].messages[0].content[0].text
  assert.ok(sent.includes('问题一') && sent.includes('问题二') && sent.includes('问题三'))
  res = await liveTurn('问题四', '回答四')
  assert.equal(res.suggestion.text, '预测丁')
  sent = c.calls[3].messages[0].content[0].text
  assert.ok(!sent.includes('问题一'), 'with contextTurns=3 the oldest 4th-back round is dropped')
  assert.ok(sent.includes('问题二') && sent.includes('问题三') && sent.includes('问题四'))

  // Changing depth invalidates old suggestions and re-predicts the current
  // completed exchange on the next poll using exactly the new number of rounds.
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, contextTurns: 2 } })
  res = await waitSettled(callC, 'multi', { onOpen: '1' })
  assert.equal(res.status, 'ready')
  assert.equal(res.suggestion.text, '切换后的预测戊')
  assert.equal(c.calls.length, 5, 'depth change triggers one fresh prediction')
  sent = c.calls[4].messages[0].content[0].text
  assert.ok(!sent.includes('问题二'), 'contextTurns=2 excludes the third-back round')
  assert.ok(sent.includes('问题三') && sent.includes('问题四'), 'contextTurns=2 keeps the last two rounds')
  status = await callC('/composer-autocomplete/status')
  const row = status.json.sessions.find((x) => x.sessionId === 'multi')
  assert.equal(status.json.contextTurns, 2)
  assert.equal(row.exchanges, 4, 'host retains up to five exchanges even when showing fewer')
  assert.ok(!JSON.stringify(status.json).includes('切换后的预测戊'), 'status never leaks suggestion text')
  disposeC()
}

// ---------- multi-round context after restart: hydrated from the session log ----------
{
  const history = {
    rounds: makeEvents([
      { user: '旧问题一', assistant: '旧回答一' },
      { user: '旧问题二', assistant: '旧回答二' },
      { user: '旧问题三', assistant: '旧回答三' },
      { user: '旧问题四', assistant: '旧回答四' },
    ]),
  }
  const h = makeCtx({ replies: ['三轮回溯预测。'], history })
  const disposeH = apply(h.ctx, { provider: 'p', model: 'm', timeoutMs: 2000 })
  const callH = makeCaller(h.routes)
  await callH('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 1 } })
  await callH('/composer-autocomplete/suggestion', { query: { sessionId: 'rounds', onOpen: '1', turns: '3' } })
  const settled = await waitSettled(callH, 'rounds', { onOpen: '1', turns: '3' })
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, '三轮回溯预测。')
  assert.equal(h.calls.length, 1, 'turns param from 1 to 3 triggers exactly one prediction with the new depth')
  const sent = h.calls[0].messages[0].content[0].text
  assert.ok(!sent.includes('旧问题一'), 'only the latest 3 completed rounds are sent')
  assert.ok(sent.includes('旧问题二') && sent.includes('旧问题三') && sent.includes('旧问题四'))
  const status = await callH('/composer-autocomplete/status')
  assert.equal(status.json.contextTurns, 3)
  assert.equal(status.json.sessions.find((x) => x.sessionId === 'rounds').exchanges, 4)
  disposeH()
}

// ---------- context budget stays bounded; the latest human prompt survives a huge reply ----------
{
  const bigAssistant = '答'.repeat(6000)
  const history = {
    huge: makeEvents([
      { user: '很久以前的问题', assistant: '很久以前的回答' },
      { user: '上一个问题', assistant: '上一个回答' },
      { user: '最新问题：请继续优化', assistant: bigAssistant },
    ]),
  }
  const h = makeCtx({ replies: ['预算内的预测。'], history })
  const disposeH = apply(h.ctx, { provider: 'p', model: 'm', timeoutMs: 2000, maxInputChars: 1500, contextTurns: 5 })
  const callH = makeCaller(h.routes)
  await callH('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 5 } })
  await callH('/composer-autocomplete/suggestion', { query: { sessionId: 'huge', onOpen: '1', turns: '5' } })
  const settled = await waitSettled(callH, 'huge', { onOpen: '1', turns: '5' })
  assert.equal(settled.status, 'ready')
  const sent = h.calls[0].messages[0].content[0].text
  assert.ok(sent.includes('最新问题：请继续优化'), 'latest human prompt is never crowded out by a huge assistant reply')
  assert.ok(Array.from(sent).length <= 1500, 'multi-round input respects maxInputChars, got ' + Array.from(sent).length)
  assert.ok(sent.length < bigAssistant.length, 'huge assistant reply is truncated')
  disposeH()
}

// ---------- abstention contract: NO_PREDICTION is silent, never shown, never falls back ----------
{
  assert.deepEqual(parsePrediction('NO_PREDICTION'), { text: '', abstained: true })
  assert.deepEqual(parsePrediction('  no_prediction  '), { text: '', abstained: true })
  assert.deepEqual(parsePrediction('```\nNO_PREDICTION\n```'), { text: '', abstained: true })
  assert.deepEqual(parsePrediction('NO_PREDICTION\n（我觉得现在不该说话）'), { text: '', abstained: true })
  assert.deepEqual(parsePrediction('{"abstain":true}'), { text: '', abstained: true })
  assert.deepEqual(parsePrediction('   '), { text: '', abstained: true })
  assert.deepEqual(parsePrediction('继续，把 B 也改掉。'), { text: '继续，把 B 也改掉。', abstained: false })
  assert.deepEqual(parsePrediction('{"suggestion":"下一步先备份"}'), { text: '下一步先备份', abstained: false })

  const providers = [{ id: 'p1', name: 'P1' }]
  const models = { p1: ['p1-chat', 'p1-reasoner'] }
  const c = makeCtx({ replies: ['NO_PREDICTION', '不应该被调用'], providers, models })
  const disposeC = apply(c.ctx, { timeoutMs: 2000 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'abstain' } })
  await sleep(5)
  const s = { id: 'abstain' }
  const emit = (event) => c.handlers.get('session/event')(s, event)
  emit({ type: 'turn/start', data: { turn: 1 } })
  emit({ type: 'user/message', data: { content: [{ type: 'text', text: '好了，今天就到这里' }], source: { kind: 'user' } } })
  emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '好的，晚安。' }] } } })
  emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const settled = await waitSettled(callC, 'abstain')
  assert.equal(settled.status, 'idle', 'abstaining is a normal idle result, not an error')
  assert.equal(settled.suggestion, null)
  assert.equal(settled.error, null)
  assert.equal(settled.abstained, true)
  assert.equal(c.calls.length, 1, 'a model that chose NO_PREDICTION is not retried on another candidate')
  const status = await callC('/composer-autocomplete/status')
  assert.equal(status.json.sessions.find((x) => x.sessionId === 'abstain').abstained, true)
  disposeC()
}

// ---------- provenance tags: typed / accepted unchanged / edited always drive the prompt labels ----------
{
  const c = makeCtx({ replies: ['建议一', '建议二', '建议三', '建议四'] })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 3 } })
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'prov', onOpen: '1', turns: '3' } })
  await sleep(5)
  let r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'prov', kind: 'wrong', text: 'x' } })
  assert.equal(r.code, 400)
  r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'prov', kind: 'accept', text: '   ' } })
  assert.equal(r.code, 400)
  async function sendTurn(user, assistant) {
    const s = { id: 'prov' }
    const emit = (event) => c.handlers.get('session/event')(s, event)
    emit({ type: 'turn/start', data: { turn: 1 } })
    emit({ type: 'user/message', data: { content: [{ type: 'text', text: user }], source: { kind: 'user' } } })
    emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: assistant }] } } })
    emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    return waitSettled(callC, 'prov')
  }
  // 1) accepted unchanged
  r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'prov', kind: 'accept', text: '把刚才的结果整理成表格。' } })
  assert.equal(r.json.ok, true)
  await sendTurn('把刚才的结果整理成表格。', '整理好了。')
  let sent = c.calls[0].messages[0].content[0].text
  assert.ok(sent.includes('用户[采纳未改]：把刚才的结果整理成表格。'))
  // 2) typed manually (no accept reported)
  await sendTurn('这次我自己打：再补一列备注。', '已补上备注列。')
  sent = c.calls[1].messages[0].content[0].text
  assert.ok(sent.includes('用户[手打]：这次我自己打：再补一列备注。'))
  assert.ok(sent.includes('用户[采纳未改]：把刚才的结果整理成表格。'), 'previous provenance tags remain in multi-round context')
  // 3) accepted then edited before sending
  r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'prov', kind: 'accept', text: '原预测：现在开始改风格' } })
  assert.equal(r.json.ok, true)
  await sendTurn('原预测：现在改成短一点的风格，加个标题。', '已经改好了。')
  sent = c.calls[2].messages[0].content[0].text
  assert.ok(sent.includes('用户[采纳后修改]：原预测：现在改成短一点的风格，加个标题。'))
  // Only the next real user message is compared with lastAccept; a following
  // manual message is typed again.
  await sendTurn('再来一条手打的。', '好的。')
  sent = c.calls[3].messages[0].content[0].text
  assert.ok(sent.includes('用户[手打]：再来一条手打的。'))
  disposeC()
}

// ---------- long-term compressed memory: off by default, optional, bounded, restores after restart ----------
{
  assert.equal(pickRecentExchanges(makeEvents(Array.from({ length: 45 }, (_, i) => ({ user: `问${i + 1}`, assistant: `答${i + 1}` }))), 40).length, 40, 'host can keep up to 40 exchanges for memory')
  const rounds = Array.from({ length: 35 }, (_, i) => ({
    user: i === 4 ? '约定：写个拉钩脚本叫蓝鲸邮差' : `第${i + 1}轮的问题`,
    assistant: i === 4 ? '好的，拉钩。' : `第${i + 1}轮的回答`,
  }))
  const history = { mem: makeEvents(rounds) }
  const c = makeCtx({ replies: ['带记忆的预测', '不要记忆的预测', '再次带记忆的预测'], history })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 1, memory: false } })
  let status = await callC('/composer-autocomplete/status')
  assert.equal(status.json.memory, false)
  assert.equal(status.json.config.memoryChars, 1600)
  assert.equal(status.json.config.memoryRounds, 30)
  // default: no memory block
  let settled = await waitSettled(callC, 'mem', { onOpen: '1', turns: '1', memory: '0' })
  assert.equal(settled.status, 'ready')
  let sent = c.calls[0].messages[0].content[0].text
  assert.ok(!sent.includes('长期记忆'), 'memory is off by default / when memory=0')
  assert.ok(sent.includes('用户[来源未知]：第35轮的问题'))
  // invalid memory value in /state is rejected
  const bad = await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, memory: 'yes' } })
  assert.equal(bad.code, 400)
  // turning memory on clears and re-predicts with compressed older rounds
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, memory: true } })
  settled = await waitSettled(callC, 'mem', { onOpen: '1', turns: '1', memory: '1' })
  assert.equal(settled.status, 'ready')
  sent = c.calls[1].messages[0].content[0].text
  assert.ok(sent.includes('【更早的长期记忆'), 'long-term memory block is included when enabled')
  assert.ok(sent.includes('蓝鲸邮差'), 'a user commitment from ~30 rounds ago is recalled even with only 1 recent full round')
  assert.ok(sent.includes('用户[来源未知]：约定：写个拉钩脚本叫蓝鲸邮差'))
  assert.ok(sent.includes('；助手摘要：好的，拉钩。'), 'assistant replies in memory are compressed to a short gist')
  assert.ok(sent.includes('用户[来源未知]：第35轮的问题'), 'recent full round still appears after memory')
  assert.ok(Array.from(sent).length <= 3600 + 1600, 'recent context + memory respects maxInputChars + memoryChars')
  const memEntries = sent.split('\n').filter((line) => line.startsWith('- 用户[')).length
  assert.equal(memEntries, 30, 'with default 1600 chars / 30 rounds the memory carries compressed entries for 30 earlier rounds')
  assert.ok(!sent.includes('第1轮的问题'), 'rounds beyond the 30-round memory window are not included')
  status = await callC('/composer-autocomplete/status')
  assert.equal(status.json.memory, true)
  assert.equal(status.json.sessions.find((x) => x.sessionId === 'mem').exchanges, 35)
  // turning memory off again regenerates without the block
  settled = await waitSettled(callC, 'mem', { onOpen: '1', turns: '1', memory: '0' })
  assert.equal(settled.status, 'ready')
  sent = c.calls[2].messages[0].content[0].text
  assert.ok(!sent.includes('长期记忆'))
  disposeC()
}

// ---------- memory budget: tight memoryChars compresses harder; assistant markdown/code is stripped ----------
{
  const codeHeavy = '好的，代码如下：\n```js\n' + 'console.log("不应整段进入长期记忆")\n'.repeat(20) + '```\n总结：函数已经优化完成。'
  const rounds = Array.from({ length: 20 }, (_, i) => ({
    user: i === 10 ? '约定暗号：海盐苏打' : `第${i + 1}轮的问题`,
    assistant: i === 19 ? '最新回复：已完成。' : codeHeavy,
  }))
  const c = makeCtx({ replies: ['紧凑记忆的预测'], history: { tight: makeEvents(rounds) } })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000, memory: true, memoryChars: 320, memoryRounds: 30, maxInputChars: 1500 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 1, memory: true } })
  const settled = await waitSettled(callC, 'tight', { onOpen: '1', turns: '1', memory: '1' })
  assert.equal(settled.status, 'ready', 'tight memory prediction failed: ' + JSON.stringify(settled))
  const sent = c.calls[0].messages[0].content[0].text
  assert.ok(sent.includes('长期记忆'))
  assert.ok(sent.includes('海盐苏打'))
  assert.ok(!sent.includes('不应整段进入长期记忆'), 'fenced code is stripped from assistant memory gists')
  assert.ok(!sent.includes('console.log('))
  assert.ok(Array.from(sent).length <= 1500 + 320, 'tight budgets still bound the whole prompt')
  const tightEntries = sent.split('\n').filter((line) => line.startsWith('- 用户[')).length
  assert.ok(tightEntries > 0 && tightEntries < 19, 'a tighter memoryChars covers fewer earlier rounds')
  disposeC()
}

console.log('host tests passed ✔')
