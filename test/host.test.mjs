import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { apply as applyHost, analyzeProvenance, clampContextTurns, cleanSuggestion, parsePrediction, pickLastExchange, pickRecentExchanges, pickSessionModel, PROMPT_VERSION } from '../index.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// Keep the test suite from touching ~/.dsh: statistics stay in memory unless a
// test explicitly opts into a temporary file (see the stats persistence test).
const apply = (ctx, cfg = {}) => applyHost(ctx, { statsFile: false, ...cfg })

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

function makeCtx({ replies = [], delayMs = 0, history = null, historyDelayMs = 0, live = null, providers = null, models = null, prepareFail = null, streamFail = null, usage = { inputTokens: 120, outputTokens: 20 } } = {}) {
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
            if (usage) yield { type: 'usage', usage: { ...usage } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
    webServer: {
      register(def) {
        if (routes.has(def.path)) throw new Error('duplicate exact route: ' + def.path)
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
  await hcall('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, memory: false, contextTurns: 1 } })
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

  await ocall('/composer-autocomplete/state', { method: 'POST', body: { predictOnOpen: true } })
  // Enabling through an explicit settings write predicts the session
  // that was opened while it was off.
  const settledA = await waitSettled(ocall, 'optA', { onOpen: '1' })
  assert.equal(settledA.status, 'ready')
  assert.equal(settledA.suggestion.text, '再加一个边界检查。')
  assert.deepEqual(o.historyReads, ['optA'])
  assert.equal(o.calls.length, 1)
  assert.ok(o.calls[0].messages[0].content[0].text.includes('优化一下这个函数'))

  await ocall('/composer-autocomplete/state', { method: 'POST', body: { predictOnOpen: false } })
  // Another unseen session stays untouched while history prediction is off.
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
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, memory: false, predictOnOpen: true, contextTurns: 3 } })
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
  await callH('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, memory: false, predictOnOpen: true, contextTurns: 1 } })
  await callH('/composer-autocomplete/state', { method: 'POST', body: { contextTurns: 3 } })
  await callH('/composer-autocomplete/suggestion', { query: { sessionId: 'rounds' } })
  const settled = await waitSettled(callH, 'rounds', { onOpen: '1', turns: '3' })
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, '三轮回溯预测。')
  assert.equal(h.calls.length, 1, 'changing depth from 1 to 3 triggers exactly one prediction with the new depth')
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
  const bigAssistant = '开头关键结论' + '答'.repeat(6000) + '结尾待确认事项'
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
  assert.ok(sent.includes('开头关键结论') && sent.includes('结尾待确认事项'))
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
  const c = makeCtx({ replies: ['把刚才的结果整理成表格。', '给表格加粗标题', '原预测：现在开始改风格', '建议四', '建议五'] })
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
  // Seed a completed turn so a real suggestion is pending before accepting.
  let settled = await sendTurn('先随便问一句', '好的。')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, '把刚才的结果整理成表格。')
  // 1) accepted unchanged (suggestionId matches the live pending suggestion)
  r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'prov', kind: 'accept', suggestionId: settled.suggestion.id, text: settled.suggestion.text } })
  assert.equal(r.json.ok, true)
  await sendTurn('把刚才的结果整理成表格。', '整理好了。')
  let sent = c.calls[1].messages[0].content[0].text
  assert.ok(c.calls.at(-1).system.includes('⟦…⟧'), 'accepted text gets a short provenance hint')
  assert.ok(sent.includes('用户[采纳未改]：把刚才的结果整理成表格。'))
  // 2) typed manually (no accept reported)
  await sendTurn('这次我自己打：再补一列备注。', '已补上备注列。')
  sent = c.calls[2].messages[0].content[0].text
  assert.ok(sent.includes('用户[手打]：这次我自己打：再补一列备注。'))
  assert.ok(c.calls.at(-1).system.includes('⟦…⟧'), 'accepted text gets a short provenance hint')
  assert.ok(sent.includes('用户[采纳未改]：把刚才的结果整理成表格。'), 'previous provenance tags remain in multi-round context')
  // 3) accept the pending suggestion, then edit before sending
  settled = await waitSettled(callC, 'prov')
  assert.equal(settled.suggestion.text, '原预测：现在开始改风格')
  r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'prov', kind: 'accept', suggestionId: settled.suggestion.id, text: settled.suggestion.text } })
  assert.equal(r.json.ok, true)
  await sendTurn('原预测：现在改成短一点的风格，加个标题。', '已经改好了。')
  sent = c.calls[3].messages[0].content[0].text
  assert.ok(sent.includes('用户[采纳后修改]：⟦原预测：现在改⟧成短一点的风格，加个标题。'), 'retained prediction spans are marked, rewritten parts stay unmarked')
  // Only the next real user message is compared with the frozen accept; a following
  // manual message is typed again.
  await sendTurn('再来一条手打的。', '好的。')
  sent = c.calls[4].messages[0].content[0].text
  assert.ok(sent.includes('用户[手打]：再来一条手打的。'))
  disposeC()
}

// ---------- long-term compressed memory: explicit legacy depth, bounded, restores after restart ----------
{
  assert.equal(pickRecentExchanges(makeEvents(Array.from({ length: 45 }, (_, i) => ({ user: `问${i + 1}`, assistant: `答${i + 1}` }))), 40).length, 40, 'host can keep up to 40 exchanges for memory')
  const rounds = Array.from({ length: 35 }, (_, i) => ({
    user: i === 4 ? '约定：写个拉钩脚本叫蓝鲸邮差' : `第${i + 1}轮的问题`,
    assistant: i === 4 ? '好的，拉钩。' : `第${i + 1}轮的回答`,
  }))
  const history = { mem: makeEvents(rounds) }
  const c = makeCtx({ replies: ['带记忆的预测', '不要记忆的预测', '再次带记忆的预测'], history })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000, memoryChars: 1600, memoryRounds: 30 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 1, memory: false } })
  let status = await callC('/composer-autocomplete/status')
  assert.equal(status.json.memory, false)
  assert.equal(status.json.config.memoryChars, 1600)
  assert.equal(status.json.config.memoryRounds, 30)
  // explicitly disabled: no memory block
  let settled = await waitSettled(callC, 'mem', { onOpen: '1', turns: '1', memory: '0' })
  assert.equal(settled.status, 'ready')
  let sent = c.calls[0].messages[0].content[0].text
  assert.ok(!sent.includes('短记忆'), 'memory is off when memory=false')
  assert.ok(sent.includes('用户[来源未知]：第35轮的问题'))
  // invalid memory value in /state is rejected
  const bad = await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, memory: 'yes' } })
  assert.equal(bad.code, 400)
  // turning memory on clears and re-predicts with compressed older rounds
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, memory: true } })
  settled = await waitSettled(callC, 'mem', { onOpen: '1', turns: '1', memory: '1' })
  assert.equal(settled.status, 'ready')
  sent = c.calls[1].messages[0].content[0].text
  assert.ok(sent.includes('【更早的短记忆'), 'long-term memory block is included when enabled')
  assert.ok(sent.includes('蓝鲸邮差'), 'a user commitment from ~30 rounds ago is recalled even with only 1 recent full round')
  assert.ok(sent.includes('用户[来源未知]：约定：写个拉钩脚本叫蓝鲸邮差'))
  assert.ok(sent.includes('；助手摘要：好的，拉钩。'), 'assistant replies in memory are compressed to a short gist')
  assert.ok(sent.includes('用户[来源未知]：第35轮的问题'), 'recent full round still appears after memory')
  assert.ok(Array.from(sent).length <= 3600 + 1600, 'recent context + memory respects maxInputChars + memoryChars')
  const memEntries = sent.split('\n').filter((line) => line.startsWith('- 用户[')).length
  assert.equal(memEntries, 30, 'with explicitly configured 1600 chars / 30 rounds the memory carries compressed entries for 30 earlier rounds')
  assert.ok(!sent.includes('第1轮的问题'), 'rounds beyond the 30-round memory window are not included')
  status = await callC('/composer-autocomplete/status')
  assert.equal(status.json.memory, true)
  assert.equal(status.json.sessions.find((x) => x.sessionId === 'mem').exchanges, 35)
  // turning memory off again regenerates without the block
  await callC('/composer-autocomplete/state', { method: 'POST', body: { memory: false } })
  settled = await waitSettled(callC, 'mem', { onOpen: '1', turns: '1', memory: '0' })
  assert.equal(settled.status, 'ready')
  sent = c.calls[2].messages[0].content[0].text
  assert.ok(!sent.includes('短记忆'))
  disposeC()
}

// ---------- memory budget: tight memoryChars compresses harder; assistant markdown/code is stripped ----------
{
  const codeHeavy = '好的，代码如下：\n```js\n' + 'console.log("不应整段进入短记忆")\n'.repeat(20) + '```\n总结：函数已经优化完成。'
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
  assert.ok(sent.includes('短记忆'))
  assert.ok(sent.includes('海盐苏打'))
  assert.ok(!sent.includes('不应整段进入短记忆'), 'fenced code is stripped from assistant memory gists')
  assert.ok(!sent.includes('console.log('))
  assert.ok(Array.from(sent).length <= 1500 + 320, 'tight budgets still bound the whole prompt')
  const tightEntries = sent.split('\n').filter((line) => line.startsWith('- 用户[')).length
  assert.ok(tightEntries > 0 && tightEntries < 19, 'a tighter memoryChars covers fewer earlier rounds')
  disposeC()
}

// ---------- v0.8 provenance v2: pure character-level analysis and style weights ----------
{
  let r = analyzeProvenance('完全自己打的一句话', '')
  assert.equal(r.kind, 'typed')
  assert.equal(r.typedChars, 9)
  assert.equal(r.retainedChars, 0)
  assert.deepEqual(r.segments, [{ source: 'typed', text: '完全自己打的一句话' }])

  r = analyzeProvenance('把刚才的结果整理成表格。', '把刚才的结果整理成表格。')
  assert.equal(r.kind, 'accepted')
  assert.equal(r.retainedChars, 12)
  assert.equal(r.typedChars, 0)
  assert.deepEqual(r.segments, [{ source: 'predicted', text: '把刚才的结果整理成表格。' }])

  const prediction = '好提议，不过我想稍作修改，连括号里的事实核查也交给她，我只负责按Tab。www'
  r = analyzeProvenance(prediction + '（我没说）', prediction)
  assert.equal(r.kind, 'edited')
  assert.equal(r.retainedChars, Array.from(prediction).length, 'the kept prediction is measured in characters')
  assert.equal(r.typedChars, 5, 'the added parenthetical is user-authored')
  assert.deepEqual(r.segments, [
    { source: 'predicted', text: prediction },
    { source: 'typed', text: '（我没说）' },
  ])

  r = analyzeProvenance('原预测：现在改成短一点的风格，加个标题。', '原预测：现在开始改风格')
  assert.equal(r.kind, 'edited')
  assert.equal(r.retainedChars + r.typedChars, Array.from('原预测：现在改成短一点的风格，加个标题。').length)
  assert.ok(r.retainedChars > 0 && r.typedChars > 0)
  assert.ok(r.segments.some((s) => s.source === 'predicted') && r.segments.some((s) => s.source === 'typed'))

  r = analyzeProvenance('完全重打', '原来的预测')
  assert.equal(r.kind, 'edited')
  assert.equal(r.retainedChars, 0, 'incidental short matches are not credited as retained prediction')
  assert.deepEqual(r.segments, [{ source: 'typed', text: '完全重打' }])

  // Tiny accidental overlap ("好的") is below the retained-run threshold.
  r = analyzeProvenance('好的，我再想想。', '好的')
  assert.equal(r.kind, 'edited')
  assert.equal(r.retainedChars, 0)
}

// ---------- v0.8 four outcome states + quality statistics (rates, latency, saved chars, tokens, cost, variants) ----------
{
  assert.equal(PROMPT_VERSION, 'V2.4')
  const c = makeCtx({ replies: ['先做备份，再改配置。', 'NO_PREDICTION', '第三个建议', '把风格改短一点。', '最后一轮预测'] })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000, priceInputPerM: 2, priceOutputPerM: 8, priceCacheReadPerM: 1, currency: '¥' })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 1, memory: false } })
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'stats', onOpen: '1', turns: '1', memory: '0' } })
  await sleep(5)
  const s = { id: 'stats' }
  const emit = (event) => c.handlers.get('session/event')(s, event)
  const send = async (user, assistant) => {
    emit({ type: 'turn/start', data: { turn: 1 } })
    emit({ type: 'user/message', data: { content: [{ type: 'text', text: user }], source: { kind: 'user' } } })
    emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: assistant }] } } })
    emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    return waitSettled(callC, 'stats', { turns: '1', memory: '0' })
  }
  const getStats = async () => (await callC('/composer-autocomplete/stats')).json
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`)

  let settled = await send('第一问', '答一')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.outcome, 'PREDICTED')
  assert.equal(settled.suggestion.text, '先做备份，再改配置。')
  assert.ok(c.calls[0].system.includes('NO_PREDICTION'))
  assert.ok(!/权重|⟦|%/.test(c.calls[0].system), 'ordinary typed turns use the short prompt')
  assert.ok(Array.from(c.calls[0].system).length <= 220)
  let status = await callC('/composer-autocomplete/status')
  assert.equal(status.json.promptVersion, PROMPT_VERSION)
  let session = status.json.sessions.find((x) => x.sessionId === 'stats')
  assert.equal(session.outcome, 'PREDICTED')
  assert.equal(typeof session.latencyMs, 'number')
  let stats = await getStats()
  assert.equal(stats.today.predictions, 1)
  assert.equal(stats.today.outcomes.PREDICTED, 1)
  assert.equal(stats.today.modelCalls, 1)
  assert.equal(stats.today.tokens.input, 120)
  assert.equal(stats.today.tokens.output, 20)
  assert.equal(stats.today.tokens.callsWithUsage, 1)
  assert.equal(stats.pricing.configured, true)
  assert.equal(stats.today.estimatedCost, 0.0004, '(120*2 + 20*8) / 1e6')
  assert.equal(stats.today.costPer1000, 0.4)
  assert.equal(typeof stats.today.avgLatencyMs, 'number')
  const variantKey = 'turns=1;memory=off;prompt=' + PROMPT_VERSION
  assert.ok(stats.variants.some((v) => v.key === variantKey && v.predictions === 1), 'stats are bucketed by experimental condition')

  // 1) accepted unchanged
  const sug1 = settled.suggestion
  let r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'stats', kind: 'accept', suggestionId: sug1.id, text: sug1.text } })
  assert.equal(r.json.ok, true)
  settled = await send(sug1.text, '已备份。')
  assert.equal(settled.status, 'idle')
  assert.equal(settled.outcome, 'ABSTAIN', 'NO_PREDICTION is the ABSTAIN state, distinct from idle-without-attempt')
  assert.equal(settled.abstained, true)
  stats = await getStats()
  assert.equal(stats.today.acceptedUnchanged, 1)
  assert.equal(stats.today.savedChars, Array.from(sug1.text).length)
  assert.equal(stats.today.outcomes.ABSTAIN, 1)
  close(stats.today.abstainRate, 0.5)
  close(stats.today.unchangedRate, 1)
  assert.equal(stats.today.timeoutRate, 0)
  assert.equal(stats.today.errorRate, 0)

  // 2) a manual message when no suggestion is pending is typed, not ignored
  settled = await send('手打的第三问', '答三')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, '第三个建议')
  stats = await getStats()
  assert.equal(stats.today.ignored, 0)

  // 3) dismissed suggestion counts as fully ignored
  r = await callC('/composer-autocomplete/dismiss', { method: 'POST', body: { sessionId: 'stats', id: settled.suggestion.id } })
  assert.equal(r.json.ok, true)
  stats = await getStats()
  assert.equal(stats.today.ignored, 1)
  assert.equal(stats.today.resolved, 2)
  close(stats.today.ignoredRate, 0.5)

  // 4) accepted then edited: retained chars count as saved, rewritten chars do not
  settled = await send('继续', '答四')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, '把风格改短一点。')
  const sug4 = settled.suggestion
  await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'stats', kind: 'accept', suggestionId: sug4.id, text: sug4.text } })
  const editedFinal = '把风格改短一点，再加个标题。'
  settled = await send(editedFinal, '好。')
  assert.equal(settled.status, 'ready')
  const edited = analyzeProvenance(editedFinal, sug4.text)
  assert.equal(edited.kind, 'edited')
  assert.equal(edited.retainedChars, 7)
  assert.equal(edited.typedChars, 7)
  stats = await getStats()
  assert.equal(stats.today.acceptedEdited, 1)
  assert.equal(stats.today.resolved, 3)
  close(stats.today.editedRate, 1 / 3)
  close(stats.today.ignoredRate, 1 / 3)
  assert.equal(stats.today.savedChars, Array.from(sug1.text).length + 7)
  assert.ok(stats.today.tokens.input >= 120 * 5 && stats.today.tokens.callsWithUsage >= 5)
  assert.equal(stats.today.estimatedCost, 0.002, 'five usage-bearing predictions × 0.0004 each')

  // 5) switching context rounds creates a separately comparable variant bucket
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, contextTurns: 3 } })
  settled = await waitSettled(callC, 'stats', { turns: '3', memory: '0' })
  assert.equal(settled.status, 'ready')
  stats = await getStats()
  assert.ok(stats.variants.some((v) => v.key === 'turns=3;memory=off;prompt=' + PROMPT_VERSION && v.predictions === 1))
  assert.equal(stats.totals.predictions, 6)

  // 6) reset requires an explicit action and clears totals/today/variants
  r = await callC('/composer-autocomplete/stats/reset', { method: 'POST', body: { action: 'nope' } })
  assert.equal(r.code, 400)
  r = await callC('/composer-autocomplete/stats/reset', { method: 'POST', body: { action: 'reset' } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.totals.predictions, 0)
  assert.equal(r.json.today.predictions, 0)
  assert.equal(r.json.variants.length, 0)
  disposeC()
}

// ---------- v0.8 TIMEOUT and ERROR are distinct developer-visible outcomes ----------
{
  // timeout
  const c = makeCtx({ replies: [], delayMs: 300, usage: null })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 100 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'to', onOpen: '1' } })
  await sleep(5)
  const s = { id: 'to' }
  const emit = (event) => c.handlers.get('session/event')(s, event)
  emit({ type: 'turn/start', data: { turn: 1 } })
  emit({ type: 'user/message', data: { content: [{ type: 'text', text: '问' }], source: { kind: 'user' } } })
  emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '答' }] } } })
  emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  let settled = await waitSettled(callC, 'to')
  assert.equal(settled.status, 'error')
  assert.equal(settled.outcome, 'TIMEOUT')
  assert.ok(/timed out/i.test(settled.error))
  let status = await callC('/composer-autocomplete/status')
  assert.equal(status.json.sessions.find((x) => x.sessionId === 'to').outcome, 'TIMEOUT')
  let stats = (await callC('/composer-autocomplete/stats')).json
  assert.equal(stats.today.outcomes.TIMEOUT, 1)
  assert.equal(stats.today.timeoutRate, 1)
  assert.equal(stats.today.modelCalls, 1)
  assert.equal(stats.today.tokens.callsWithUsage, 0)
  disposeC()

  // error (provider call fails)
  const c2 = makeCtx({ streamFail: { p: { code: 'MISSING_CREDENTIAL', message: 'no key configured' } } })
  const disposeC2 = apply(c2.ctx, { provider: 'p', model: 'm', timeoutMs: 2000 })
  const callC2 = makeCaller(c2.routes)
  await callC2('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
  await sleep(5)
  const s2 = { id: 'err' }
  const emit2 = (event) => c2.handlers.get('session/event')(s2, event)
  emit2({ type: 'turn/start', data: { turn: 1 } })
  emit2({ type: 'user/message', data: { content: [{ type: 'text', text: '问' }], source: { kind: 'user' } } })
  emit2({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '答' }] } } })
  emit2({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  settled = await waitSettled(callC2, 'err')
  assert.equal(settled.status, 'error')
  assert.equal(settled.outcome, 'ERROR')
  assert.ok(/no key configured/.test(settled.error))
  status = await callC2('/composer-autocomplete/status')
  assert.equal(status.json.sessions.find((x) => x.sessionId === 'err').outcome, 'ERROR')
  stats = (await callC2('/composer-autocomplete/stats')).json
  assert.equal(stats.today.outcomes.ERROR, 1)
  assert.equal(stats.today.errorRate, 1)
  disposeC2()
}

// ---------- v0.8 statistics persist numeric counters only, survive restart, and can be reset ----------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ca-stats-'))
  const file = path.join(dir, 'stats.json')
  try {
    const c1 = makeCtx({ replies: ['这是一条不应该进入统计文件的建议原文'] })
    const dispose1 = applyHost(c1.ctx, { statsFile: file, provider: 'p', model: 'm', timeoutMs: 2000 })
    const call1 = makeCaller(c1.routes)
    await call1('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, contextTurns: 1, memory: false, predictOnOpen: true } })
    await call1('/composer-autocomplete/suggestion', { query: { sessionId: 'per', onOpen: '1', turns: '1', memory: '0' } })
    await sleep(5)
    const settled = await turn(call1, c1.handlers, 'per', '这条用户提问也不应该进入统计文件', '助手回答')
    assert.equal(settled.status, 'ready')
    let stats = (await call1('/composer-autocomplete/stats')).json
    assert.equal(stats.persistent, true)
    assert.equal(stats.totals.predictions, 1)
    dispose1()

    const raw = fs.readFileSync(file, 'utf8')
    assert.ok(!raw.includes('建议原文') && !raw.includes('用户提问') && !raw.includes('助手回答'), 'stats persist only counters, never prompts/suggestions/messages')
    const saved = JSON.parse(raw)
    assert.equal(saved.totals.predictions, 1)
    assert.equal(saved.totals.outcomes.PREDICTED, 1)
    assert.equal(saved.variants['turns=1;memory=off;prompt=' + PROMPT_VERSION].predictions, 1)

    // A fresh Host instance reloads the counters from disk.
    const c2 = makeCtx()
    const dispose2 = applyHost(c2.ctx, { statsFile: file, provider: 'p', model: 'm', timeoutMs: 2000 })
    const call2 = makeCaller(c2.routes)
    stats = (await call2('/composer-autocomplete/stats')).json
    assert.equal(stats.totals.predictions, 1)
    assert.equal(stats.totals.outcomes.PREDICTED, 1)
    assert.equal(stats.variants.find((v) => v.key === 'turns=1;memory=off;prompt=' + PROMPT_VERSION).predictions, 1)

    const reset = await call2('/composer-autocomplete/stats/reset', { method: 'POST', body: { action: 'reset' } })
    assert.equal(reset.json.totals.predictions, 0)
    assert.equal(reset.json.variants.length, 0)
    dispose2()
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).totals.predictions, 0, 'reset is flushed to disk')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// ---------- v0.8.1 P1: wrapped / prefixed NO_PREDICTION never becomes a suggestion ----------
{
  const wrapped = [
    '"NO_PREDICTION"', '“NO_PREDICTION”', "'NO_PREDICTION'", '`NO_PREDICTION`',
    '**NO_PREDICTION**', '***NO_PREDICTION***', '- NO_PREDICTION', '> NO_PREDICTION',
    '建议：NO_PREDICTION', '**建议：NO_PREDICTION**', 'Suggestion: NO_PREDICTION',
    '{"abstain": true, "reason": "done"}', '{"suggestion": null}', '{"abstain":true,"reason":"结束时不该预测"}',
    '```\n**NO_PREDICTION**\n```',
  ]
  for (const raw of wrapped) {
    const p = parsePrediction(raw)
    assert.equal(p.abstained, true, 'must abstain for: ' + raw)
    assert.equal(p.text, '', 'marker text must never survive for: ' + raw)
  }
  assert.deepEqual(parsePrediction('继续，把 B 也改掉。'), { text: '继续，把 B 也改掉。', abstained: false })
  assert.deepEqual(parsePrediction('{"suggestion":"下一步先备份"}'), { text: '下一步先备份', abstained: false })
  assert.deepEqual(parsePrediction('`把配置备份好`'), { text: '`把配置备份好`', abstained: false }, 'ordinary inline code is not a refusal marker')

  const c = makeCtx({ replies: ['"NO_PREDICTION"'] })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'wrap', onOpen: '1' } })
  await sleep(5)
  const settled = await turn(callC, c.handlers, 'wrap', '好了，就到这里', '晚安。')
  assert.equal(settled.status, 'idle')
  assert.equal(settled.suggestion, null)
  assert.equal(settled.outcome, 'ABSTAIN')
  assert.equal(c.calls.length, 1, 'wrapped abstention is not retried on other models')
  const stats = (await callC('/composer-autocomplete/stats')).json
  assert.equal(stats.today.outcomes.ABSTAIN, 1)
  assert.equal(stats.today.outcomes.PREDICTED, 0)
  disposeC()
}

// ---------- v0.8.1 P2-1: maxInputChars counts ⟦…⟧ markers; memory block counts its newlines ----------
{
  const longA = 'A'.repeat(240)
  const fragmented = 'AAAx'.repeat(80) // 240 retained A's split into 80 runs -> 160 marker chars per edited round
  assert.equal(analyzeProvenance(fragmented, longA).segments.filter((s) => s.source === 'predicted').length, 80)
  const c = makeCtx({ replies: [longA, longA, longA, longA, '最终建议', '收尾建议'] })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000, maxSuggestionChars: 400, maxInputChars: 3600 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 5, memory: false } })
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'budget', onOpen: '1', turns: '5', memory: '0' } })
  await sleep(5)
  let settled = await turn(callC, c.handlers, 'budget', '开场', '答0')
  for (let i = 0; i < 4; i += 1) {
    assert.equal(settled.status, 'ready')
    assert.equal(settled.suggestion.text, longA)
    const r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'budget', kind: 'accept', suggestionId: settled.suggestion.id, text: settled.suggestion.text } })
    assert.equal(r.json.ok, true)
    settled = await turn(callC, c.handlers, 'budget', fragmented, '答' + (i + 1))
    assert.equal(settled.status, 'ready')
  }
  assert.equal(settled.suggestion.text, '最终建议')
  settled = await turn(callC, c.handlers, 'budget', '好', '好的。')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, '收尾建议')
  const prompt = c.calls[5].messages[0].content[0].text
  assert.ok(prompt.includes('用户[采纳后修改]'))
  assert.ok(Array.from(prompt).length <= 3600, `prompt with markers must stay <= maxInputChars, got ${Array.from(prompt).length}`)
  disposeC()

  // When retained-span markers fit within a budget, they are present and counted.
  const c2 = makeCtx({ replies: ['A'.repeat(60), '第二轮建议', '最终建议'] })
  const disposeC2 = apply(c2.ctx, { provider: 'p', model: 'm', timeoutMs: 2000, maxSuggestionChars: 400, maxInputChars: 600 })
  const callC2 = makeCaller(c2.routes)
  await callC2('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 2, memory: false } })
  await callC2('/composer-autocomplete/suggestion', { query: { sessionId: 'budget-mark', onOpen: '1', turns: '2', memory: '0' } })
  await sleep(5)
  let s2 = await turn(callC2, c2.handlers, 'budget-mark', '开场', '答0')
  assert.equal(s2.status, 'ready')
  const r2 = await callC2('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'budget-mark', kind: 'accept', suggestionId: s2.suggestion.id, text: s2.suggestion.text } })
  assert.equal(r2.json.ok, true)
  s2 = await turn(callC2, c2.handlers, 'budget-mark', 'AAAx'.repeat(20), '答1')
  assert.equal(s2.status, 'ready')
  s2 = await turn(callC2, c2.handlers, 'budget-mark', '好', '好的。')
  assert.equal(s2.status, 'ready')
  const prompt2 = c2.calls[2].messages[0].content[0].text
  assert.ok(prompt2.includes('⟦'), 'markers are used when the marked text fits its share')
  assert.ok(Array.from(prompt2).length <= 600, `marked prompt must count markers toward maxInputChars=600, got ${Array.from(prompt2).length}`)
  disposeC2()
}

// ---------- v0.8.1 P3-1: long-term memory keeps ⟦…⟧ markers and stays within memoryChars including newlines ----------
{
  const c = makeCtx({ replies: ['把风格改短一点。', '下一轮建议', '第三轮建议'] })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000, memory: true, memoryChars: 1600, contextTurns: 1 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 1, memory: true } })
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'memmark', onOpen: '1', turns: '1', memory: '1' } })
  await sleep(5)
  let settled = await turn(callC, c.handlers, 'memmark', '先开始', '好。')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, '把风格改短一点。')
  const r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'memmark', kind: 'accept', suggestionId: settled.suggestion.id, text: settled.suggestion.text } })
  assert.equal(r.json.ok, true)
  settled = await turn(callC, c.handlers, 'memmark', '把风格改短一点，再加个标题。', '已改。')
  assert.equal(settled.status, 'ready')
  settled = await turn(callC, c.handlers, 'memmark', '再来一句手打的。', '好的。')
  assert.equal(settled.status, 'ready')
  const prompt = c.calls[c.calls.length - 1].messages[0].content[0].text
  assert.ok(prompt.includes('【更早的短记忆'))
  const memLine = prompt.split('\n').find((line) => line.startsWith('- 用户[采纳后修改]：'))
  assert.ok(memLine, 'edited round appears in memory with its provenance label')
  assert.ok(memLine.includes('⟦把风格改短一点⟧'), 'memory keeps the retained prediction markers: ' + memLine)
  const recentIdx = prompt.indexOf('\n【最近')
  assert.ok(recentIdx > 0)
  const memCharsActual = Array.from(prompt.slice(0, recentIdx)).length
  assert.ok(memCharsActual <= 1600, `memory block incl newlines must be <= memoryChars, got ${memCharsActual}`)
  assert.ok(Array.from(prompt).length <= 1600 + 3600, 'memory block + recent part stays within the combined budget')
  disposeC()
}

// ---------- v0.8.1 P2-2: known session model is tried before the catalog; a hanging catalog respects the timeout ----------
{
  const c = makeCtx({ replies: ['会话模型直接成功。'] })
  c.ctx.llm.listProviders = async () => [{ id: 'p', name: 'P' }]
  c.ctx.llm.listModels = () => new Promise(() => {}) // would hang forever if awaited
  const disposeC = apply(c.ctx, { provider: 'auto', model: 'auto', timeoutMs: 300 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'known', onOpen: '1' } })
  await sleep(5)
  const s = { id: 'known' }
  const emit = (event) => c.handlers.get('session/event')(s, event)
  emit({ type: 'model/selection', data: { provider: 'local', model: 'local-chat' } })
  emit({ type: 'turn/start', data: { turn: 1 } })
  emit({ type: 'user/message', data: { content: [{ type: 'text', text: '问' }], source: { kind: 'user' } } })
  emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '答' }] } } })
  emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  let settled = await waitSettled(callC, 'known', { timeoutMs: 1000 })
  assert.equal(settled.status, 'ready', 'a known session model must not wait for the catalog: ' + JSON.stringify(settled))
  assert.equal(settled.outcome, 'PREDICTED')
  assert.equal(c.calls.length, 1)
  assert.equal(c.calls[0].model, 'local-chat')
  disposeC()

  // No known candidate, catalog never resolves -> the prediction settles as TIMEOUT near timeoutMs, not after catalog hangs.
  const c2 = makeCtx({})
  c2.ctx.llm.listProviders = async () => [{ id: 'p', name: 'P' }]
  c2.ctx.llm.listModels = () => new Promise(() => {})
  const disposeC2 = apply(c2.ctx, { provider: 'auto', model: 'auto', timeoutMs: 100 })
  const callC2 = makeCaller(c2.routes)
  await callC2('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
  await callC2('/composer-autocomplete/suggestion', { query: { sessionId: 'hang', onOpen: '1' } })
  await sleep(5)
  const started = Date.now()
  settled = await turn(callC2, c2.handlers, 'hang', '问', '答')
  const elapsed = Date.now() - started
  assert.equal(settled.status, 'error')
  assert.equal(settled.outcome, 'TIMEOUT')
  assert.ok(/timed out/i.test(settled.error))
  assert.ok(elapsed < 800, `hanging catalog should settle near timeoutMs=100, took ${elapsed}ms`)
  assert.equal(c2.calls.length, 0)
  const stats2 = (await callC2('/composer-autocomplete/stats')).json
  assert.equal(stats2.today.outcomes.TIMEOUT, 1)
  disposeC2()
}

// ---------- v0.8.1 P2-3: config change after accept keeps the original bucket/day and settles the new pending ----------
{
  const c = makeCtx({ replies: ['ABC', 'DEF', 'GHI', 'JKL'] })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 1, memory: false } })
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'attr', onOpen: '1', turns: '1', memory: '0' } })
  await sleep(5)
  const s = { id: 'attr' }
  const emit = (event) => c.handlers.get('session/event')(s, event)
  const send = async (user, assistant) => {
    emit({ type: 'turn/start', data: { turn: 1 } })
    emit({ type: 'user/message', data: { content: [{ type: 'text', text: user }], source: { kind: 'user' } } })
    emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: assistant }] } } })
    emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    return waitSettled(callC, 'attr')
  }
  let settled = await send('第一问', '答一')
  assert.equal(settled.suggestion.text, 'ABC')
  const s0 = settled.suggestion
  let r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'attr', kind: 'accept', suggestionId: s0.id, text: s0.text } })
  assert.equal(r.json.ok, true)
  // Change depth while the accepted draft is untouched; clearAll withdraws the old pending but the frozen accept survives.
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, contextTurns: 3 } })
  settled = await waitSettled(callC, 'attr')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, 'DEF')
  // Send the accepted ABC: it belongs to turns=1, while the newly generated DEF (turns=3) is explicitly ignored.
  settled = await send('ABC', '答二')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, 'GHI')
  let stats = (await callC('/composer-autocomplete/stats')).json
  const v1 = stats.variants.find((v) => v.key === 'turns=1;memory=off;prompt=' + PROMPT_VERSION)
  const v3 = stats.variants.find((v) => v.key === 'turns=3;memory=off;prompt=' + PROMPT_VERSION)
  assert.ok(v1 && v3)
  assert.equal(v1.predictions, 1)
  assert.equal(v1.acceptedUnchanged, 1, 'ABC was produced under turns=1 and must be credited there')
  assert.equal(v1.resolved, 1)
  assert.equal(v1.ignored, 0)
  assert.equal(v3.predictions, 2, 'DEF (ignored when ABC was sent) and GHI (pending)')
  assert.equal(v3.acceptedUnchanged, 0, 'the old accept must not leak into the new turns=3 bucket')
  assert.equal(v3.ignored, 1)
  assert.equal(v3.resolved, 1)
  assert.equal(stats.totals.dropped, 0)
  // Changing memory now withdraws the unaccepted GHI: counted as dropped, not as ignored and not left dangling.
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, memory: true } })
  stats = (await callC('/composer-autocomplete/stats')).json
  const v3off = stats.variants.find((v) => v.key === 'turns=3;memory=off;prompt=' + PROMPT_VERSION)
  assert.equal(v3off.dropped, 1)
  assert.equal(v3off.ignored, 1, 'dropped is excluded from the accepted/edited/ignored denominator')
  assert.equal(v3off.resolved, 1)
  disposeC()
}

// ---------- v0.8.1 P2-4: a late or mismatched accept report is discarded and cannot poison the next message ----------
{
  const c = makeCtx({ replies: ['第一条建议', '第二条建议', '第三条建议', '第四条建议'] })
  const disposeC = apply(c.ctx, { provider: 'p', model: 'm', timeoutMs: 2000 })
  const callC = makeCaller(c.routes)
  await callC('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 3, memory: false } })
  await callC('/composer-autocomplete/suggestion', { query: { sessionId: 'race', onOpen: '1', turns: '3', memory: '0' } })
  await sleep(5)
  const s = { id: 'race' }
  const emit = (event) => c.handlers.get('session/event')(s, event)
  const send = async (user, assistant) => {
    emit({ type: 'turn/start', data: { turn: 1 } })
    emit({ type: 'user/message', data: { content: [{ type: 'text', text: user }], source: { kind: 'user' } } })
    emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: assistant }] } } })
    emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    return waitSettled(callC, 'race')
  }
  let settled = await send('开场', '答0')
  assert.equal(settled.suggestion.text, '第一条建议')
  const s0 = settled.suggestion
  // Race: the message is committed before the accept report arrives (Tab then Enter fast). It is 'typed' for now.
  settled = await send(s0.text, '答一')
  assert.equal(settled.suggestion.text, '第二条建议')
  const s1 = settled.suggestion
  // Late accept for the already-consumed s0 -> silently ignored (not stored for the next message).
  let r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'race', kind: 'accept', suggestionId: s0.id, text: s0.text } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.ignored, true)
  // Even without a suggestionId, a report whose text does not match the currently live suggestion is ignored.
  r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'race', kind: 'accept', text: s0.text } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.ignored, true)
  // Next message is a fully manual one; the late accepts must not label it 采纳后修改.
  settled = await send('完全手打的一句话', '答二')
  assert.equal(settled.status, 'ready')
  assert.equal(settled.suggestion.text, '第三条建议')
  const s2 = settled.suggestion
  const lastPrompt = c.calls[c.calls.length - 1].messages[0].content[0].text
  assert.ok(c.calls[1].messages[0].content[0].text.includes('用户[手打]：第一条建议'), 'the raced message is typed, not accepted')
  assert.ok(lastPrompt.includes('用户[手打]：完全手打的一句话'), 'a late accept must not poison the next manual message')
  assert.ok(!lastPrompt.includes('用户[采纳后修改]'))
  let stats = (await callC('/composer-autocomplete/stats')).json
  assert.equal(stats.today.acceptedUnchanged, 0)
  assert.equal(stats.today.acceptedEdited, 0)
  assert.equal(stats.today.ignored, 2, 's0 (raced) and s1 were both ignored; s2 is still pending')
  // A genuine accept for the live suggestion still works afterwards.
  r = await callC('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'race', kind: 'accept', suggestionId: s2.id, text: s2.text } })
  assert.equal(r.json.ok, true)
  assert.ok(!r.json.ignored)
  settled = await send('第三条建议，再润色一下。', '答三')
  assert.equal(settled.status, 'ready')
  const editedPrompt = c.calls[c.calls.length - 1].messages[0].content[0].text
  assert.ok(editedPrompt.includes('用户[采纳后修改]：⟦第三条建议⟧，再润色一下。'), 'a genuine accept still classifies the edited message')
  stats = (await callC('/composer-autocomplete/stats')).json
  assert.equal(stats.today.acceptedEdited, 1, 'only the genuine s2 accept resolves as edited')
  assert.equal(stats.today.ignored, 2, 's0 and s1 stay ignored')
  disposeC()
}

// ---------- v0.8.1 P2-5: save failures are surfaced; corrupt files are backed up; unknown variant keys are ignored ----------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ca-fix-'))
  try {
    // corrupt stats file -> renamed to .corrupt-* backup before new stats are written
    const file = path.join(dir, 'stats.json')
    const corrupt = '{broken json'
    fs.writeFileSync(file, corrupt)
    const c = makeCtx({ replies: ['一条建议'] })
    const dispose = applyHost(c.ctx, { statsFile: file, provider: 'p', model: 'm', timeoutMs: 2000 })
    const call = makeCaller(c.routes)
    let stats = (await call('/composer-autocomplete/stats')).json
    assert.equal(stats.storage.loadedFromCorrupt, true)
    assert.equal(stats.storage.corruptBackupCreated, true)
    assert.equal(stats.totals.predictions, 0)
    const backups = fs.readdirSync(dir).filter((n) => n.includes('.corrupt-'))
    assert.equal(backups.length, 1, 'corrupt file is preserved as a backup')
    assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf8'), corrupt)
    await call('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
    await call('/composer-autocomplete/suggestion', { query: { sessionId: 'corrupt', onOpen: '1' } })
    await sleep(5)
    let settled = await turn(call, c.handlers, 'corrupt', '问', '答')
    assert.equal(settled.status, 'ready')
    dispose()
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.equal(parsed.totals.predictions, 1, 'fresh stats are saved after the corrupt file was backed up')

    // unwritable path: reset must report failure (non-2xx, ok:false, persisted:false) and /stats exposes lastSaveError
    const blocker = path.join(dir, 'blocker')
    fs.writeFileSync(blocker, 'not a directory')
    const badFile = path.join(blocker, 'stats.json')
    const c2 = makeCtx({ replies: ['好的。'] })
    const dispose2 = applyHost(c2.ctx, { statsFile: badFile, provider: 'p', model: 'm', timeoutMs: 2000 })
    const call2 = makeCaller(c2.routes)
    await call2('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true } })
    await call2('/composer-autocomplete/suggestion', { query: { sessionId: 'bad', onOpen: '1' } })
    await sleep(5)
    settled = await turn(call2, c2.handlers, 'bad', '问', '答')
    assert.equal(settled.status, 'ready')
    const reset = await call2('/composer-autocomplete/stats/reset', { method: 'POST', body: { action: 'reset' } })
    assert.equal(reset.code, 500)
    assert.equal(reset.json.ok, false)
    assert.equal(reset.json.persisted, false)
    assert.ok(/failed to persist/i.test(reset.json.error))
    const badStats = (await call2('/composer-autocomplete/stats')).json
    assert.equal(badStats.storage.persistent, true)
    assert.ok(badStats.storage.lastSaveError, 'lastSaveError is exposed by /stats')
    assert.equal(badStats.totals.predictions, 0, 'the in-memory reset still happened')
    dispose2()

    // tampered variant keys (__proto__, unknown keys) are not loaded or echoed
    const protoFile = path.join(dir, 'proto.json')
    fs.writeFileSync(protoFile, JSON.stringify({
      version: 1, updatedAt: 1, totals: { predictions: 2 }, days: {},
      variants: { '__proto__': { predictions: 9 }, 'evil key': { predictions: 9 }, 'turns=1;memory=off;prompt=V2.2': { predictions: 3 } },
    }))
    const c3 = makeCtx()
    const dispose3 = applyHost(c3.ctx, { statsFile: protoFile, provider: 'p', model: 'm' })
    const call3 = makeCaller(c3.routes)
    const ps = (await call3('/composer-autocomplete/stats')).json
    assert.equal(ps.totals.predictions, 2)
    assert.equal(ps.variants.length, 1)
    assert.equal(ps.variants[0].key, 'turns=1;memory=off;prompt=V2.2')
    assert.equal(ps.variants[0].predictions, 3)
    dispose3()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// ---------- v0.8.1 P3-2: accepts are booked to the prediction day across midnight ----------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ca-day-'))
  const file = path.join(dir, 'cross.json')
  const realNow = Date.now
  let now = new Date(2026, 11, 23, 23, 59, 50).getTime()
  Date.now = () => now
  try {
    const c = makeCtx({ replies: ['跨日建议。', '下一轮建议。'] })
    const dispose = applyHost(c.ctx, { statsFile: file, provider: 'p', model: 'm', timeoutMs: 2000 })
    const call = makeCaller(c.routes)
    await call('/composer-autocomplete/state', { method: 'POST', body: { enabled: true, predictOnOpen: true, contextTurns: 1, memory: false } })
    await call('/composer-autocomplete/suggestion', { query: { sessionId: 'mid', onOpen: '1' } })
    await sleep(5)
    let settled = await turn(call, c.handlers, 'mid', '跨日前的问题', '答一')
    assert.equal(settled.status, 'ready')
    assert.equal(settled.suggestion.text, '跨日建议。')
    const r = await call('/composer-autocomplete/provenance', { method: 'POST', body: { sessionId: 'mid', kind: 'accept', suggestionId: settled.suggestion.id, text: settled.suggestion.text } })
    assert.equal(r.json.ok, true)
    now = new Date(2026, 11, 24, 0, 0, 10).getTime()
    settled = await turn(call, c.handlers, 'mid', '跨日建议。', '答二')
    assert.equal(settled.status, 'ready')
    const stats = (await call('/composer-autocomplete/stats')).json
    assert.equal(stats.today.date, '2026-12-24')
    assert.equal(stats.today.predictions, 1, 'only the prediction generated after midnight belongs to Dec 24')
    assert.equal(stats.today.acceptedUnchanged, 0, 'the accept of the Dec 23 suggestion is booked on its prediction day')
    assert.equal(stats.today.resolved, 0)
    assert.equal(stats.totals.predictions, 2)
    assert.equal(stats.totals.acceptedUnchanged, 1)
    dispose()
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.equal(saved.days['2026-12-23'].predictions, 1)
    assert.equal(saved.days['2026-12-23'].acceptedUnchanged, 1)
    assert.equal(saved.days['2026-12-23'].acceptedUnchanged + saved.days['2026-12-23'].acceptedEdited + saved.days['2026-12-23'].ignored, 1)
    assert.equal(saved.days['2026-12-24'].predictions, 1)
    assert.equal(saved.days['2026-12-24'].acceptedUnchanged, 0)
    assert.equal(saved.days['2026-12-24'].acceptedUnchanged + saved.days['2026-12-24'].acceptedEdited + saved.days['2026-12-24'].ignored, 0)
  } finally {
    Date.now = realNow
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

console.log('host tests passed ✔')
