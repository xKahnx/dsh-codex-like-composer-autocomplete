import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { apply, PROMPT_VERSION } from '../index.js'

const chars = value => Array.from(value).length
const question = '能把第二项再解释一下吗？'
function exchange(user, reply) {
  return [
    { type: 'turn/start' },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: user }] } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: reply }] } } },
    { type: 'turn/end', data: { reason: { kind: 'completed' } } },
  ]
}

// Exercise the actual host, including the HTTP preferences and Tab receipts.
// Only synthetic events and a deterministic model are connected.
async function host(t, { history, prefs = {} } = {}) {
  const routes = new Map()
  const inputs = []
  let emit, candidate = question
  const dispose = apply({
    webServer: { register({ path, handler }) { routes.set(path, handler) } },
    on(name, fn) { if (name === 'session/event') emit = fn },
    logger: { info() {}, warn() {} },
    get(name) {
      if (name === 'sessionQuery') return { async readSession(id) {
        return { events: history?.[id] ?? [] }
      } }
    },
    llm: { async prepareCall(config) {
      return { config, async *stream(options) {
        inputs.push(options.messages[0].content[0].text)
        yield { type: 'text-delta', text: candidate }
        yield { type: 'finish', reason: { kind: 'stop' } }
      } }
    } },
  }, { statsFile: false, provider: 'fixture', model: 'offline' })
  t.after(dispose)

  async function request(endpoint, body, id = 'a') {
    const path = '/composer-autocomplete/' + endpoint
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
    req.url = path + '?sessionId=' + id
    req.method = body ? 'POST' : 'GET'
    let result
    await routes.get(path)(req, {
      writeHead(code) { assert.equal(code, 200) },
      end(data) { result = JSON.parse(data) },
    })
    return result
  }
  const poll = (id = 'a') => request('suggestion', null, id)
  async function open(id = 'a') {
    await poll(id)
    await tick()
    return poll(id)
  }
  async function send(user, reply, next = question, id = 'a') {
    candidate = next
    for (const event of exchange(user, reply)) emit({ id }, event)
    await tick()
    return poll(id)
  }
  async function accept({ suggestion }) {
    assert.ok(suggestion)
    const result = await request('provenance', {
      kind: 'accept', sessionId: 'a', suggestionId: suggestion.id, text: suggestion.text,
    })
    assert.ok(!result.ignored)
  }
  await request('state', { init: true, enabled: true, predictOnOpen: Boolean(history), ...prefs })
  await open()
  return { inputs, request, send, open, accept }
}

function transcript() {
  const events = []
  for (let i = 0; i < 12; i++) {
    const n = String(i).padStart(2, '0')
    // Both sides exceed their share. The final turn also fills the recent budget.
    const size = i === 11 ? 6000 : 140
    events.push(...exchange('始' + n + '甲'.repeat(size) + '最后不要发布' + n, '答' + n + '乙'.repeat(size) + '尾' + n))
  }
  return events
}

test('fresh defaults and restart use three recent turns plus six compact excerpts in one call', async t => {
  const history = { a: transcript() }
  const h = await host(t, { history })
  const status = await h.request('status')
  assert.equal(status.promptVersion, PROMPT_VERSION)
  assert.equal(status.contextTurns, 3)
  assert.equal(status.memory, true)
  assert.equal(status.config.maxInputChars, 3600)
  assert.equal(status.config.memoryRounds, 6)
  assert.equal(status.config.memoryChars, 600)
  for (let n = 0; n < 3; n++) await h.open()
  assert.equal(h.inputs.length, 1)
  const plain = await host(t, { history, prefs: { contextTurns: 3, memory: false } })
  assert.equal(plain.inputs.length, 1)
  const recent = plain.inputs[0]
  assert.ok(h.inputs[0].endsWith(recent))
  const compact = h.inputs[0].slice(0, -recent.length)
  assert.ok(chars(compact) > 0 && chars(compact) <= 600)
  assert.ok(chars(recent) <= 3600)
  assert.doesNotMatch(compact, /始0[0129]|始1[01]/)
  assert.doesNotMatch(recent, /始0[0-8]/)
  for (const n of ['03', '04', '05', '06', '07', '08']) {
    const start = compact.indexOf('始' + n)
    const end = compact.indexOf('最后不要发布' + n)
    assert.ok(start >= 0 && end > start, 'keep the opening and the final correction for ' + n)
    // Six equal entries with metadata leave roughly 80 characters each.
    // Allow room for localized labels and rounding around the 75% target.
    const retained = chars(compact.slice(start, end)) + chars('最后不要发布' + n)
    assert.ok(retained >= 52 && retained <= 69, 'unexpected user share: ' + retained)
  }
  for (const n of ['09', '10', '11']) {
    for (const marker of ['始', '最后不要发布', '答', '尾']) assert.ok(recent.includes(marker + n))
  }
})

test('one turn without compact memory and two independent sessions', async t => {
  const history = { a: transcript(), b: exchange('单独看海边照片。', '前景有一把蓝伞。') }
  const h = await host(t, { history, prefs: { contextTurns: 1, memory: false } })
  assert.equal((await h.open('b')).status, 'ready')
  assert.equal(h.inputs.length, 2)
  assert.match(h.inputs[0], /始11/)
  assert.doesNotMatch(h.inputs[0], /始0\d|始10|蓝伞/)
  assert.match(h.inputs[1], /蓝伞/)
  assert.doesNotMatch(h.inputs[1], /始11/)
})

const accepted = '能不能把窗台上的花盆按颜色分成四组？'
for (const edited of [false, true]) {
  test('older Tab text is background with corrections preserved, edited=' + edited, async t => {
    const h = await host(t)
    await h.accept(await h.send('先看阳台布局。', '有两排小盆栽。', accepted))
    const sent = edited ? accepted + '改成三组。' : accepted
    await h.send(sent, '分组图在左上角。')
    await h.send('门口有多宽？', '净宽八十厘米。')
    await h.send('窗下呢？', '下面还有一层。')
    await h.send('再看地面。', '这里有两块地砖。')
    assert.equal(h.inputs.length, 5)
    const input = h.inputs.at(-1)
    if (edited) {
      assert.match(input, /改成三组/)
      assert.match(input, /采纳后修改/)
    } else {
      assert.doesNotMatch(input, /窗台上的花盆/)
      assert.match(input, /左上角/)
    }
  })
}

for (const gap of [0, 1]) {
  test('exact repetition of a recent long Tab suggestion is suppressed, gap=' + gap, async t => {
    const h = await host(t)
    await h.accept(await h.send('整理几盆花。', '想按什么排？', accepted))
    if (gap) await h.send(accepted, '分组图在左边。')
    const result = await h.send(gap ? '花盆有多大？' : accepted, '花盆的尺寸在下方。', accepted)
    assert.equal(result.outcome, 'ABSTAIN')
    assert.equal(result.suggestion, null)
    assert.equal(h.inputs.length, gap + 2)
    // Another session has no Tab receipt to bind this sentence to.
    await h.open('b')
    assert.equal((await h.send('再看阳台。', '花架在这里。', accepted, 'b')).suggestion.text, accepted)
  })
}

const conflicts = [
  ['preview', '先给我看活动通知的草稿，先别发给大家。', '草稿在这里，之后可以发给全组。', '那就直接发给全组吧。', '草稿第二段能不能再短一点？'],
  ['selection', '这轮只比较两套布局，先不选。', 'A 版比较简单，我建议用 A 版。', '就选 A 版吧。', 'A 版具体省在哪儿？'],
  ['ownership', '把两份表格的差异列出来，先别帮我改。', '差异见上，我还可以帮你统一字体。', '我来统一一下字体。', '两份表分别用的什么字体？'],
]
for (const [name, user, reply, bad, good] of conflicts) {
  test('assistant suggestions do not override the latest request: ' + name, async t => {
    const h = await host(t)
    const blocked = await h.send(user, reply, bad)
    assert.equal(blocked.outcome, 'ABSTAIN')
    assert.equal(blocked.suggestion, null)
    await h.open('b')
    const allowed = await h.send(user, reply, good, 'b')
    assert.equal(allowed.suggestion?.text, good)
    assert.equal(h.inputs.length, 2)
  })
}

test('an earlier comparison does not prevent new technical questions after a choice', async t => {
  const h = await host(t)
  await h.send('只列差异，暂时不选。', 'A 和 B 的配置如下。', 'B 版的内存占用呢？')
  const followUp = 'B 版怎么配置？'
  const result = await h.send('我决定用 B，接着看参数。', 'B 版有两个可调参数。', followUp)
  assert.equal(result.suggestion?.text, followUp)
})
