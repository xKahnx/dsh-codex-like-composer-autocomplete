// Real host routes with two independent client modules, synthetic editor and transport.
// No browser, filesystem data, network or model required.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import vm from 'node:vm'
import { apply } from '../index.js'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const settle = () => new Promise(resolve => setImmediate(resolve))
const api = '/composer-autocomplete'
const routes = new Map()
const writes = []
let calls = 0
function startHost() {
  return apply({
    logger: { info() {}, warn() {} },
    webServer: { register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path) } },
    get(name) {
      if (name === 'sessionQuery') return {
        readSession: async sid => ({ session: { id: sid }, events: [
          { type: 'turn/start' },
          { type: 'user/message', data: { content: [{ type: 'text', text: '问' }], source: { kind: 'user' } } },
          { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '答' }] } } },
          { type: 'turn/end', data: { reason: { kind: 'completed' } } },
        ] }),
      }
    },
    llm: {
      async prepareCall() {
        return { async *stream() {
          yield { type: 'text-delta', index: 0, text: '测试建议' + (++calls) }
          yield { type: 'finish', reason: { kind: 'stop' } }
        } }
      },
    },
  }, { provider: 'fake', model: 'test', statsFile: false })
}
async function route(url, init = {}) {
  const path = url.split('?')[0]
  const req = Readable.from(init.body ? [Buffer.from(init.body)] : [])
  Object.assign(req, { method: init.method || 'GET', url })
  if (path === api + '/state') writes.push(JSON.parse(init.body))
  if (path === api + '/suggestion') assert.match(url, /\?sessionId=[ab]$/)
  let data
  await routes.get(path)(req, {
    writeHead(code) { assert.equal(code, 200) },
    end(body) { data = JSON.parse(body) },
  })
  return data
}

const storage = new Map([['dsh-composer-autocomplete:enabled', '1']])
const windows = new Set()
let now = 0
function openWindow(sid, source = code) {
  let mod, effects, subscriptions, stopPoll, nextPoll, hold, refresh
  const cleanups = []
  const registrations = []
  const events = new Map()
  const drafts = []
  const errors = new Set()
  const document = { activeElement: {} }
  const window = {
    __ModuleLoader__: { load(def) { mod = def.factory(() => react) } },
    addEventListener: (key, fn) => events.set(key, fn),
    removeEventListener: key => events.delete(key),
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem(key, value) {
        if (storage.get(key) === value) return
        storage.set(key, value)
        for (const other of windows) {
          if (events !== other) queueMicrotask(() => other.get('storage')?.({ key, newValue: value }))
        }
      },
    },
  }
  windows.add(events)
  const react = {
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useEffect(fn) { effects.push(fn) },
    useRef: current => ({ current }),
    useSyncExternalStore(subscribe, get) { subscriptions.push({ subscribe, get }); return get() },
  }
  async function fetch(url, init) {
    const endpoint = url.split('?')[0].slice(api.length)
    if (errors.has(endpoint)) return { ok: false, status: 503 }
    const data = await route(url, init)
    if (hold?.endpoint === endpoint) {
      const pending = hold
      hold = null
      await pending.promise
    }
    return { ok: true, json: async () => data }
  }
  vm.runInNewContext(source, {
    window, document, fetch, AbortController, Date: { now: () => now }, console,
    setTimeout(fn, ms) { if (ms === 650) nextPoll = fn; return fn },
    clearTimeout(fn) { if (nextPoll === fn) nextPoll = null },
    setInterval(fn) { refresh = fn; return fn },
    clearInterval() { refresh = null },
  })
  function effect(fn) { const dispose = fn(); if (dispose) cleanups.push(dispose) }
  mod.apply({
    effect,
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject(_key, fn) { effect(fn) },
      register(options, component) {
        const reg = { options, component }
        registrations.push(reg)
        return () => registrations.splice(registrations.indexOf(reg), 1)
      },
    },
  })
  const slot = name => registrations.find(r => r.options.name === name && (!r.options.select || r.options.select({ sessionId: sid })))
  const ghost = () => slot('conversation.input.placeholder')
  function render(reg) {
    effects = []
    subscriptions = []
    return reg.component({ sessionId: sid, inputActions: { setDraft: t => drafts.push(t) } })
  }
  const button = () => render(slot('conversation.input.left')).children.find(node => node?.type === 'button')
  function control(role, index) {
    const matches = []
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit)
      if (node?.props?.role === role) matches.push(node.props)
      node?.children?.forEach(visit)
    }
    visit(render(slot('settings.section')))
    return matches[index]
  }
  return {
    button, control, drafts, errors, ghost,
    mount() { stopPoll?.(); button(); stopPoll = effects[0]() },
    poll() { assert.ok(nextPoll); const tick = nextPoll; nextPoll = null; return tick() },
    pause(endpoint) {
      let resume
      const promise = new Promise(resolve => { resume = resolve })
      hold = { endpoint, promise }
      return resume
    },
    key(key) {
      if (ghost()) {
        const tree = render(ghost())
        tree.props.ref.current = { parentElement: { contains: () => true, querySelector: () => ({}) } }
        effects[0]()
      }
      let intercepted = false
      events.get('keydown')({ key, preventDefault() { intercepted = true }, stopPropagation() {} })
      return intercepted
    },
    stats() {
      render(slot('settings.section'))
      const { subscribe, get } = subscriptions.at(-1)
      const changes = []
      let last = get()
      cleanups.push(subscribe(() => {
        if (!Object.is(last, get())) { last = get(); changes.push(last) }
      }))
      effect(effects[0])
      return { changes, refresh: () => refresh() }
    },
    close() {
      stopPoll?.()
      for (const dispose of cleanups.reverse()) dispose()
      assert.equal(events.size, 0)
      windows.delete(events)
    },
  }
}

let stopHost = startHost()
const a = openWindow('a')
await settle()
const b = openWindow('b')
await settle()
a.mount()
b.mount()
await settle()
for (let i = 0; i < 4; i++) { await a.poll(); await b.poll() }
assert.equal(calls, 2)
assert.equal(writes.length, 2)
assert.ok(writes.every(w => w.init))
assert.ok(a.ghost() && b.ghost())

// A response captured before Esc cannot re-register the suggestion.
const resume = a.pause('/suggestion')
const pending = a.poll()
await settle()
assert.equal(a.key('Escape'), true)
resume()
await pending
assert.equal(a.ghost(), undefined)
assert.equal(a.key('Tab'), false)
assert.equal(a.drafts.length, 0)

// A failed poll clears the suggestion. A suspended renderer also checks its age on Tab.
b.errors.add('/suggestion')
await b.poll()
assert.equal(b.ghost(), undefined)
assert.equal(b.key('Tab'), false)
b.errors.clear()
await b.poll()
assert.ok(b.ghost())
now += 5100
assert.equal(b.key('Tab'), false)
assert.equal(b.drafts.length, 0)
await b.poll()
assert.equal(b.key('Tab'), true)
assert.equal(b.drafts.length, 1)
await settle()

// One edit per field, no feedback writes and no repeated predictions on alternate polls.
a.control('radio', 4).onClick()
a.control('switch', 3).onClick()
await settle()
assert.equal(b.control('radio', 4)['aria-checked'], true)
assert.equal(b.control('switch', 3)['aria-checked'], false)
for (let i = 0; i < 4; i++) { await a.poll(); await b.poll() }
assert.equal(calls, 4)
assert.deepEqual(writes.slice(2), [{ contextTurns: 5 }, { memory: false }])

// An older GET and an older POST response cannot re-enable a switch turned off elsewhere.
const releaseRead = b.pause('/suggestion')
const oldRead = b.poll()
await settle()
const releaseWrite = b.pause('/state')
b.control('switch', 2).onClick()
await settle()
a.button().props.onClick()
await settle()
releaseRead()
releaseWrite()
await oldRead
await settle()
assert.equal(b.button().props['aria-pressed'], false)
assert.equal((await route(api + '/status')).enabled, false)
assert.equal(writes.length, 6)
assert.ok(!a.ghost() && !b.ghost())
a.mount()
b.mount()

// Serial writes keep the most recent click, and a restarted host is initialized once.
a.button().props.onClick()
a.button().props.onClick()
a.button().props.onClick()
await settle()
assert.equal((await route(api + '/status')).enabled, true)
assert.equal(b.button().props['aria-pressed'], true)
stopHost()
stopHost = startHost()
a.mount()
await settle()
const restarted = await route(api + '/status')
assert.equal(restarted.settingsReady, true)
assert.equal(restarted.contextTurns, 5)
assert.equal(restarted.memory, false)
assert.equal(restarted.predictOnOpen, false)
assert.equal(writes.at(-1).init, true)

// The error itself must invalidate React's snapshot, even with no prior data.
a.errors.add('/stats')
const stats = a.stats()
await settle()
assert.match(stats.changes.at(-1).error, /503/)
a.errors.clear()
stats.refresh()
await settle()
const healthy = stats.changes.at(-1)
assert.ok(healthy.data.today)
assert.equal(healthy.error, '')
a.errors.add('/stats')
stats.refresh()
await settle()
assert.equal(stats.changes.at(-1).data, healthy.data)
assert.match(stats.changes.at(-1).error, /503/)
a.close()
b.close()
stopHost()
// Run both build policies against identical synthetic pre-upgrade preferences.
// Each case starts with a fresh Host and two clients sharing localStorage.
const key = 'dsh-composer-autocomplete:prefs'
const enabledKey = 'dsh-composer-autocomplete:enabled'
const policy = /const MIGRATE_LEGACY_CONTEXT = (?:false|true)/
assert.match(code, policy)
for (const migrate of [false, true]) {
  const source = code.replace(policy, 'const MIGRATE_LEGACY_CONTEXT = ' + migrate)
  const legacy = { escDismiss: false, openSession: false, contextTurns: 1, memory: false }
  storage.set(key, JSON.stringify(legacy))
  storage.set(enabledKey, migrate ? '0' : '1')
  stopHost = startHost()
  const left = openWindow('a', source)
  const right = openWindow('b', source)
  await settle()
  const expected = migrate ? { ...legacy, contextTurns: 3, memory: true, contextVersion: 1 } : legacy
  assert.deepEqual(JSON.parse(storage.get(key)), expected)
  const status = await route(api + '/status')
  assert.equal(status.enabled, !migrate)
  assert.equal(status.predictOnOpen, false)
  assert.equal(status.contextTurns, expected.contextTurns)
  assert.equal(status.memory, expected.memory)
  for (const view of [left, right]) {
    assert.equal(view.control('switch', 1)['aria-checked'], false)
    assert.equal(view.control('radio', expected.contextTurns - 1)['aria-checked'], true)
    assert.equal(view.control('switch', 3)['aria-checked'], expected.memory)
  }
  left.control('radio', 3).onClick()
  left.control('switch', 3).onClick()
  await settle()
  assert.equal(right.control('radio', 3)['aria-checked'], true)
  assert.equal(right.control('switch', 3)['aria-checked'], !expected.memory)
  left.close()
  right.close()
  stopHost()

  // A later launch must keep the choices made after upgrade, even in the
  // migration-enabled build. Restarting the host prevents cached state masking a bug.
  stopHost = startHost()
  const reopened = openWindow('a', source)
  await settle()
  assert.equal(reopened.control('radio', 3)['aria-checked'], true)
  assert.equal(reopened.control('switch', 3)['aria-checked'], !expected.memory)
  assert.deepEqual(JSON.parse(storage.get(key)), { ...legacy, contextTurns: 4, memory: !expected.memory, contextVersion: 1 })
  assert.equal(storage.get(enabledKey), migrate ? '0' : '1')
  reopened.close()
  stopHost()
}
console.log('client sync and preference migration tests passed ✔')
