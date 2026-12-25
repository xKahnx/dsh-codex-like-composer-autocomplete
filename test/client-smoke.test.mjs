import assert from 'node:assert/strict'

// ---- tiny hook harness (no real DOM / React needed) -------------------------
const refs = []
let hookIndex = 0
let pendingEffects = []
const fakeReact = {
  Fragment: 'Fragment',
  createElement(type, props, ...children) { return { type, props: props || {}, children } },
  useSyncExternalStore(_subscribe, getSnapshot) { hookIndex += 1; return getSnapshot() },
  useEffect(fn, deps) { const idx = hookIndex; hookIndex += 1; pendingEffects.push({ idx, fn, deps }) },
  useRef(initial) { const idx = hookIndex; hookIndex += 1; if (!(idx in refs)) refs[idx] = { current: initial }; return refs[idx] },
  useCallback(fn) { hookIndex += 1; return fn },
}
function render(comp, props) {
  hookIndex = 0
  pendingEffects = []
  const tree = comp(props)
  return { tree, effects: pendingEffects.slice() }
}

const listeners = { window: {}, document: {} }
const fetchLog = []
const state = { settingsEpoch: 'test', settingsRevision: 0, settingsReady: false, enabled: false, predictOnOpen: true, contextTurns: 1, memory: false }
let fetchImpl = async (url, init = {}) => {
  fetchLog.push({ url: String(url), method: init.method || 'GET', body: init.body })
  if (url === '/composer-autocomplete/state') {
    const { init: boot, ...patch } = JSON.parse(init.body)
    if (!boot || !state.settingsReady) Object.assign(state, patch, { settingsReady: true, settingsRevision: state.settingsRevision + 1 })
    return { ok: true, json: async () => ({ ok: true, ...state }) }
  }
  if (String(url).includes('/suggestion?sessionId=s1')) {
    return { ok: true, json: async () => ({ ok: true, ...state, status: 'ready', suggestion: { id: 7, text: '继续测试 B。' } }) }
  }
  return { ok: true, json: async () => ({ ok: true, enabled: true }) }
}
globalThis.fetch = (...args) => fetchImpl(...args)
const storage = new Map()
globalThis.window = {
  __ModuleLoader__: { load(def) { globalThis.__captured = def } },
  localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) },
  addEventListener(type, fn) { listeners.window[type] = fn },
  removeEventListener(type) { delete listeners.window[type] },
}
globalThis.document = {
  activeElement: null,
  addEventListener(type, fn) { listeners.document[type] = fn },
  removeEventListener(type) { delete listeners.document[type] },
}
await import('../client.js')
const def = globalThis.__captured
assert.equal(def.id, '@local/dsh-codex-like-composer-autocomplete')
const mod = def.factory((name) => { if (name === 'react') return fakeReact; throw new Error('unexpected require: ' + name) })
assert.deepEqual(mod.inject, ['slots', 'locale'])

const locales = []
const slotRegistrations = []
const injectors = new Map()
const cleanups = []
let nextEffectId = 0
const ctx = {
  locale: {
    register(ns, lang, dict) { locales.push({ ns, lang, keys: Object.keys(dict) }); return () => {} },
    bind(ns) { return (key) => ns + ':' + key },
  },
  slots: {
    inject(ownerKey, cb) { injectors.set(ownerKey, cb) },
    register(options, component) {
      const id = ++nextEffectId
      slotRegistrations.push({ id, options, component })
      return () => { const i = slotRegistrations.findIndex((r) => r.id === id); if (i >= 0) slotRegistrations.splice(i, 1) }
    },
  },
  effect(fn) { const dispose = fn(); if (typeof dispose === 'function') cleanups.push(dispose) },
}
mod.apply(ctx)
assert.ok(locales.some((l) => l.ns === 'composer-autocomplete' && l.lang === 'zh'))
assert.ok(locales.some((l) => l.ns === 'composer-autocomplete' && l.lang === 'en'))
assert.ok(listeners.window.keydown, 'global keydown capture / bubble listener installed')
const disposeInject = injectors.get('conversation.input.left')()
const placeholderInject = injectors.get('conversation.input.placeholder')
assert.equal(typeof placeholderInject, 'function', 'dynamic placeholder is registered through slots.inject')
let placeholderDisposer = placeholderInject()
const toggleReg = slotRegistrations.find((r) => r.options.name === 'conversation.input.left')
assert.ok(toggleReg, 'toolbar slot registered')
assert.equal(toggleReg.options.id, 'composer-autocomplete-toggle')
assert.equal(toggleReg.options.order, 21)

// initial render: off
let out = render(toggleReg.component, { sessionId: 's1', inputActions: {} })
let button = out.tree.children.find((c) => c && c.type === 'button')
assert.ok(button, 'renders a button')
assert.equal(button.props['aria-pressed'], false)
assert.equal(button.props['data-on'], undefined)
assert.equal(button.props.title, 'composer-autocomplete:toggleOffTitle')

await new Promise(resolve => setImmediate(resolve))
assert.equal(state.settingsReady, true)
assert.equal(state.contextTurns, 3)
assert.equal(state.memory, true)
assert.equal(state.enabled, false)
// click → on
button.props.onClick()
out = render(toggleReg.component, { sessionId: 's1', inputActions: {} })
button = out.tree.children.find((c) => c && c.type === 'button')
assert.equal(button.props['aria-pressed'], true)
assert.equal(button.props['data-on'], '1')
assert.equal(storage.get('dsh-composer-autocomplete:enabled'), '1')
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/state' && JSON.parse(f.body).enabled === true), 'toggle pushes enabled state to host')
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/state' && JSON.parse(f.body).predictOnOpen === true), 'state push also carries the open-session preference')

// run effects: first poll
const effectCleanups = []
for (const eff of out.effects) { const d = eff.fn(); if (typeof d === 'function') effectCleanups.push(d) }
await new Promise((resolve) => setTimeout(resolve, 30))

let ghostReg = slotRegistrations.find((r) => r.options.name === 'conversation.input.placeholder')
assert.ok(ghostReg, 'placeholder chain entry registered once a suggestion is polled')
assert.equal(typeof ghostReg.options.select, 'function')
assert.equal(ghostReg.options.select({ sessionId: 'other' }), null)
assert.deepEqual(ghostReg.options.select({ sessionId: 's1' }), { sessionId: 's1' })
assert.ok(fetchLog.some(f => f.url === '/composer-autocomplete/suggestion?sessionId=s1'), 'poll only identifies the session')

// render ghost component
refs.length = 0
const ghostOut = render(ghostReg.component, { matched: { sessionId: 's1' }, sessionId: 's1', inputActions: { setDraft() {} } })
assert.equal(ghostOut.tree.type, 'span')
assert.equal(ghostOut.tree.props.className, 'dsh-ca-ghost')
assert.equal(ghostOut.tree.children[0], '继续测试 B。')

// Tab accept path: fake the DOM root and active element, then fire the registered keydown listener.
let drafted = null
const root = { contains: (el) => el === fakeActive }
const fakeActive = { isContentEditable: true }
// ghostDom is populated by GhostText's useEffect; without a real DOM ref it stays empty.
// So drive the component's ref manually: attach a fake element and run its effect.
const ghostInstanceRefsStart = refs.length
refs.length = 0
hookIndex = 0
pendingEffects = []
// Re-render ghost so index 0 is useSyncExternalStore, index 1 is useRef
const tree2 = ghostReg.component({ matched: { sessionId: 's1' }, sessionId: 's1', inputActions: { setDraft(t) { drafted = t } } })
assert.equal(tree2.type, 'span')
refs[1].current = { parentElement: root, querySelector: () => null }
// root must offer querySelector for the climbing loop
root.querySelector = () => ({})
pendingEffects[0].fn()
document.activeElement = fakeActive
let prevented = false
listeners.window.keydown({ defaultPrevented: false, isComposing: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, key: 'Tab', preventDefault() { prevented = true }, stopPropagation() {} })
assert.equal(drafted, '继续测试 B。', 'Tab accepts the suggestion into the draft')
assert.equal(prevented, true, 'Tab default is prevented only when accepted')
// Accepting must NOT destroy the suggestion: it stays alive for this round so
// clearing the draft brings the ghost back. No /dismiss, placeholder entry stays.
assert.ok(slotRegistrations.some((r) => r.id === ghostReg.id), 'placeholder registration survives accept')
assert.ok(!fetchLog.some((f) => f.url === '/composer-autocomplete/dismiss'), 'no dismiss sent to host after accept')
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/provenance' && JSON.parse(f.body).kind === 'accept' && JSON.parse(f.body).text === '继续测试 B。' && JSON.parse(f.body).sessionId === 's1'), 'accept reports provenance for the next sent message')
assert.equal(button.props['aria-pressed'], true)

// ---- settings section: render, inspect switches, and toggle escDismiss ----
function findButtons(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (node.type === 'button') out.push(node)
  if (Array.isArray(node.children)) for (const c of node.children) findButtons(c, out)
  return out
}
function findNodes(node, pred, out = []) {
  if (Array.isArray(node)) {
    for (const c of node) findNodes(c, pred, out)
    return out
  }
  if (!node || typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  if (Array.isArray(node.children)) for (const c of node.children) findNodes(c, pred, out)
  return out
}
function flatText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(flatText).join('')
  return flatText(node.children)
}
function findSwitches(node) {
  return findNodes(node, (n) => n.type === 'button' && n.props?.role === 'switch')
}
function findRadios(node) {
  return findNodes(node, (n) => n.type === 'button' && n.props?.role === 'radio')
}
injectors.get('settings.section')()
injectors.get('settings.section.icon')()
const settingsReg = slotRegistrations.find((r) => r.options.name === 'settings.section')
assert.ok(settingsReg, 'settings.section registered')
assert.equal(settingsReg.options.id, 'composer-autocomplete')
assert.equal(settingsReg.options.label(), 'composer-autocomplete:settingsNav')
const iconReg = slotRegistrations.find((r) => r.options.name === 'settings.section.icon')
assert.ok(iconReg, 'settings.section.icon registered')
assert.equal(render(iconReg.component, { size: 16, active: true }).tree.type, 'svg')

// bundle page (the Plugins detail page): the same switches render inline there
injectors.get('plugins.bundle.config')()
const bundleCfgReg = slotRegistrations.find((r) => r.options.name === 'plugins.bundle.config')
assert.ok(bundleCfgReg, 'plugins.bundle.config registered')
assert.equal(bundleCfgReg.options.key, '@local/dsh-codex-like-composer-autocomplete')
assert.equal(render(bundleCfgReg.component, { view: 'summary' }).tree, null, 'bundle config renders only for the page view')
const bundleOut = render(bundleCfgReg.component, { view: 'page' })
assert.equal(typeof bundleOut.tree.type, 'function', 'bundle config renders the settings component')
const bundleInner = render(bundleOut.tree.type, bundleOut.tree.props || {})
const bundleSwitches = findSwitches(bundleInner.tree)
assert.equal(bundleSwitches.length, 4, 'bundle page exposes all four switches directly')
assert.deepEqual(bundleSwitches.map((b) => b.props['aria-checked']), [true, true, true, true])
assert.equal(findRadios(bundleInner.tree).length, 5, 'bundle page also exposes the 1–5 context-round selector')
assert.ok(flatText(bundleInner.tree).includes('settingsTitle'))
assert.ok(flatText(bundleInner.tree).includes('settingsOpenLabel'), 'third option labels the open-session prediction')
assert.ok(flatText(bundleInner.tree).includes('settingsTurnsLabel'), 'bundle page labels the context-round option')
assert.ok(flatText(bundleInner.tree).includes('settingsMemoryLabel'), 'bundle page labels short-term memory')

let settingsOut = render(settingsReg.component, {})
let switches = findSwitches(settingsOut.tree)
assert.equal(switches.length, 4, 'settings page has four switches')
assert.equal(switches[0].props['aria-checked'], true, 'master switch mirrors enabled=true')
assert.equal(switches[1].props['aria-checked'], true, 'escDismiss defaults to true')
assert.equal(switches[2].props['aria-checked'], true, 'openSession defaults to true')
assert.equal(switches[3].props['aria-checked'], true, 'short-term memory defaults to on')
assert.equal(switches[0].props.role, 'switch')
const initialRadios = findRadios(settingsOut.tree)
assert.equal(initialRadios.length, 5, 'context rounds offers 1, 2, 3, 4 and 5')
assert.deepEqual(initialRadios.map((b) => b.props['aria-checked']), [false, false, true, false, false], 'default context depth is 3 rounds')
assert.ok(initialRadios[2].props.style.background.includes('brand-primary'), 'selected round uses the theme brand color')
assert.ok(flatText(initialRadios[4]).includes('5'), 'fifth button is labelled 5')
// The switch must be visibly self-describing without depending on a stylesheet:
// inline layout, a real track + thumb element (no ::after), and an on/off word.
assert.equal(switches[0].props.style.display, 'inline-flex', 'switch layout is inline, not stylesheet-only')
assert.equal(switches[0].props.style.cursor, 'pointer')
// (the fake locale returns "namespace:key"; the real zh dictionary maps switchOn → 已开启)
assert.ok(flatText(switches[0]).includes(':switchOn'), 'active switch shows its state word')
assert.ok(flatText(switches[1]).includes(':switchOn'))
const track0 = findNodes(switches[0], (n) => n.props?.className === 'dsh-ca-switch-track')[0]
const thumb0 = findNodes(switches[0], (n) => n.props?.className === 'dsh-ca-switch-thumb')[0]
assert.ok(track0 && track0.props.style.width === '42px' && track0.props.style.height === '24px', 'visible track element with fixed size')
assert.ok(thumb0 && thumb0.props.style.width === '18px' && thumb0.props.style.borderRadius === '50%', 'visible thumb element, not a pseudo-element')
assert.ok(thumb0.props.style.transform === 'translateX(18px)', 'thumb moves right when checked')
assert.ok(/var\(--dsw-alias-/.test(track0.props.style.background), 'track uses a theme token')

// Open-session prediction only changes via an explicit /state update.
switches[2].props.onClick()
assert.equal(JSON.parse(storage.get('dsh-composer-autocomplete:prefs')).openSession, false)
settingsOut = render(settingsReg.component, {})
assert.equal(findSwitches(settingsOut.tree)[2].props['aria-checked'], false)
assert.ok(flatText(findSwitches(settingsOut.tree)[2]).includes(':switchOff'))
const outPrefOff = render(toggleReg.component, { sessionId: 's1', inputActions: {} })
for (const eff of outPrefOff.effects) { const d = eff.fn(); if (typeof d === 'function') effectCleanups.push(d) }
await new Promise((resolve) => setTimeout(resolve, 25))
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/state' && JSON.parse(f.body).predictOnOpen === false), 'turning the option off pushes predictOnOpen=false')
assert.equal(state.predictOnOpen, false)
// turn it back on
findSwitches(render(settingsReg.component, {}).tree)[2].props.onClick()
assert.equal(JSON.parse(storage.get('dsh-composer-autocomplete:prefs')).openSession, true)
const outPrefOn = render(toggleReg.component, { sessionId: 's1', inputActions: {} })
for (const eff of outPrefOn.effects) { const d = eff.fn(); if (typeof d === 'function') effectCleanups.push(d) }
await new Promise((resolve) => setTimeout(resolve, 25))
assert.equal(state.predictOnOpen, true)

// turn Esc-dismiss OFF → Esc must be left to DSH, suggestion must stay alive
switches[1].props.onClick()
assert.deepEqual(JSON.parse(storage.get('dsh-composer-autocomplete:prefs')), { escDismiss: false, openSession: true, contextTurns: 3, memory: true, contextVersion: 1 })
settingsOut = render(settingsReg.component, {})
assert.equal(findSwitches(settingsOut.tree)[1].props['aria-checked'], false)
assert.ok(flatText(findSwitches(settingsOut.tree)[1]).includes(':switchOff'), 'checked=false renders the off word')
assert.equal(findNodes(findSwitches(settingsOut.tree)[1], (n) => n.props?.className === 'dsh-ca-switch-thumb')[0].props.style.transform, 'translateX(0px)')
let preventedPass = false
listeners.window.keydown({ defaultPrevented: false, isComposing: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, key: 'Escape', preventDefault() { preventedPass = true }, stopPropagation() {} })
assert.equal(preventedPass, false, 'with escDismiss=false Esc is not intercepted')
assert.ok(slotRegistrations.some((r) => r.id === ghostReg.id), 'suggestion survives Esc when escDismiss=false')
assert.ok(!fetchLog.some((f) => f.url === '/composer-autocomplete/dismiss'), 'no dismiss sent when Esc is disabled')

// turn Esc-dismiss back ON
findSwitches(render(settingsReg.component, {}).tree)[1].props.onClick()
assert.deepEqual(JSON.parse(storage.get('dsh-composer-autocomplete:prefs')), { escDismiss: true, openSession: true, contextTurns: 3, memory: true, contextVersion: 1 })

// context rounds selector: choose 1 round → persisted, visible, and sent to
// the Host through /state only.
{
  let view = render(settingsReg.component, {})
  const radios = findRadios(view.tree)
  assert.equal(typeof radios[0].props.onClick, 'function')
  radios[0].props.onClick()
  const saved = JSON.parse(storage.get('dsh-composer-autocomplete:prefs'))
  assert.equal(saved.contextTurns, 1, 'clicking 1 stores contextTurns=1')
  assert.deepEqual({ ...saved, contextTurns: 3 }, { escDismiss: true, openSession: true, contextTurns: 3, memory: true, contextVersion: 1 }, 'changing rounds keeps the other prefs')
  view = render(settingsReg.component, {})
  const after = findRadios(view.tree)
  assert.deepEqual(after.map((b) => b.props['aria-checked']), [true, false, false, false, false], 'the chosen round is highlighted')
  assert.equal(after[0].props['aria-label'], 'composer-autocomplete:settingsTurnsLabel 1')
  assert.ok(flatText(after[0]).includes('1'), 'selected button shows its number')
  // the row keeps the same inline, pseudo-element-free styling
  assert.equal(after[0].props.style.cursor, 'pointer')
  assert.ok(/var\(--dsw-alias-/.test(after[0].props.style.background))

  const outTurns = render(toggleReg.component, { sessionId: 's1', inputActions: {} })
  for (const eff of outTurns.effects) { const d = eff.fn(); if (typeof d === 'function') effectCleanups.push(d) }
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/state' && JSON.parse(f.body).contextTurns === 1), 'state push carries contextTurns=1')
  assert.equal(state.contextTurns, 1)
  // back to 3 rounds so later checks stay on defaults
  findRadios(render(settingsReg.component, {}).tree)[2].props.onClick()
  assert.equal(JSON.parse(storage.get('dsh-composer-autocomplete:prefs')).contextTurns, 3)
}

// short-term memory switch (compressed older rounds): on by default, toggling
// persists and is sent through /state only.
{
  let view = render(settingsReg.component, {})
  let sw = findSwitches(view.tree)
  assert.equal(sw[3].props['aria-checked'], true, 'memory starts on')
  assert.ok(flatText(sw[3]).includes(':switchOn'))
  assert.equal(sw[3].props.style.display, 'inline-flex', 'memory switch uses the same inline visible styling')
  sw[3].props.onClick()
  const saved = JSON.parse(storage.get('dsh-composer-autocomplete:prefs'))
  assert.equal(saved.memory, false, 'clicking memory stores memory=false')
  view = render(settingsReg.component, {})
  sw = findSwitches(view.tree)
  assert.equal(sw[3].props['aria-checked'], false)
  assert.ok(flatText(sw[3]).includes(':switchOff'))
  const outMemory = render(toggleReg.component, { sessionId: 's1', inputActions: {} })
  for (const eff of outMemory.effects) { const d = eff.fn(); if (typeof d === 'function') effectCleanups.push(d) }
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/state' && JSON.parse(f.body).memory === false), 'state push carries memory=false')
  assert.equal(state.memory, false)
  findSwitches(render(settingsReg.component, {}).tree)[3].props.onClick()
  assert.equal(JSON.parse(storage.get('dsh-composer-autocomplete:prefs')).memory, true)
}

// Changing the context drops stale suggestions until the next successful poll.
await new Promise(resolve => setImmediate(resolve))
const refreshed = render(toggleReg.component, { sessionId: 's1', inputActions: {} })
for (const eff of refreshed.effects) { const d = eff.fn(); if (typeof d === 'function') effectCleanups.push(d) }
await new Promise(resolve => setImmediate(resolve))
const refreshedGhost = slotRegistrations.find(r => r.options.name === 'conversation.input.placeholder' && r.options.select({ sessionId: 's1' }))
assert.ok(refreshedGhost)
refs.length = 0
const restored = render(refreshedGhost.component, { sessionId: 's1', inputActions: { setDraft(t) { drafted = t } } })
refs[1].current = { parentElement: root, querySelector: () => null }
restored.effects[0].fn()
// Esc explicitly dismisses the refreshed suggestion.
let prevented2 = false
listeners.window.keydown({ defaultPrevented: false, isComposing: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, key: 'Escape', preventDefault() { prevented2 = true }, stopPropagation() {} })
assert.equal(prevented2, true, 'Esc is intercepted while the ghost is alive')
assert.ok(!slotRegistrations.some((r) => r.id === refreshedGhost.id), 'placeholder registration removed after Esc')
await new Promise((resolve) => setTimeout(resolve, 10))
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/dismiss'), 'dismiss sent to host after Esc')

// master switch in Settings drives the same enabled store as the toolbar button
switches = findSwitches(render(settingsReg.component, {}).tree)
assert.equal(switches[0].props['aria-checked'], true)
switches[0].props.onClick()
assert.equal(storage.get('dsh-composer-autocomplete:enabled'), '0', 'settings master switch turns autocomplete off')
assert.equal(findSwitches(render(settingsReg.component, {}).tree)[0].props['aria-checked'], false)
assert.ok(flatText(findSwitches(render(settingsReg.component, {}).tree)[0]).includes(':switchOff'))

// ---- prediction failure is surfaced inline (and as a toolbar dot) ----
findSwitches(render(settingsReg.component, {}).tree)[0].props.onClick()
assert.equal(storage.get('dsh-composer-autocomplete:enabled'), '1', 'master switch back on for error-hint test')
const previousFetch = fetchImpl
const errSid = 'err1'
const errMessage = 'NO_ADAPTER: no adapter registered for provider "deepseek-account" (tried deepseek-account/deepseek-flash, local/local-chat)'
fetchImpl = async (url, init = {}) => {
  if (String(url).includes('/suggestion?sessionId=' + errSid)) {
    fetchLog.push({ url: String(url), method: init.method || 'GET', body: init.body })
    return { ok: true, json: async () => ({ ok: true, ...state, status: 'error', suggestion: null, error: errMessage }) }
  }
  return previousFetch(url, init)
}
const errToggleOut = render(toggleReg.component, { sessionId: errSid, inputActions: {} })
for (const eff of errToggleOut.effects) { const d = eff.fn(); if (typeof d === 'function') effectCleanups.push(d) }
await new Promise((resolve) => setTimeout(resolve, 30))
const errReg = slotRegistrations.find((r) => r.options.name === 'conversation.input.placeholder' && r.options.select({ sessionId: errSid }))
assert.ok(errReg, 'an error also registers a placeholder entry so the hint is visible')
assert.equal(errReg.options.select({ sessionId: 'someone-else' }), null)
const errOut = render(errReg.component, { matched: { sessionId: errSid }, sessionId: errSid, inputActions: {} })
assert.equal(errOut.tree.props.className, 'dsh-ca-ghost dsh-ca-issue')
assert.ok(flatText(errOut.tree).includes('NO_ADAPTER'), 'inline hint shows the provider failure code')
assert.ok(errOut.tree.props.title.includes('tried'), 'title carries the full error including tried models')
assert.ok(/error-primary/.test(errOut.tree.props.style.color), 'error hint uses the theme error color')
let errToggle = render(toggleReg.component, { sessionId: errSid, inputActions: {} })
let errButton = errToggle.tree.children.find((c) => c && c.type === 'button')
assert.ok(errButton.props.title.includes(':errorPrefix'), 'toolbar title explains the failure')
assert.equal(findNodes(errButton, (n) => n.props?.className === 'dsh-ca-toggle-issue').length, 1, 'toolbar shows a warning dot')

// Drive the error hint's DOM binding, then: Tab must not accept an error;
// Esc dismisses the hint via /dismiss and polling must not bring the same
// muted error back.
refs.length = 0
hookIndex = 0
pendingEffects = []
const errActive = { isContentEditable: true }
const errRoot = { contains: (el) => el === errActive, querySelector: () => ({}) }
let draftedErr = null
const errActions = { setDraft(v) { draftedErr = v } }
const errTree = errReg.component({ matched: { sessionId: errSid }, sessionId: errSid, inputActions: errActions })
assert.equal(errTree.props.className, 'dsh-ca-ghost dsh-ca-issue')
refs[1].current = { parentElement: errRoot, querySelector: () => null }
pendingEffects[0].fn()
document.activeElement = errActive
let errTabPrevented = false
listeners.window.keydown({ defaultPrevented: false, isComposing: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, key: 'Tab', preventDefault() { errTabPrevented = true }, stopPropagation() {} })
assert.equal(draftedErr, null, 'Tab never accepts an error as a suggestion')
assert.equal(errTabPrevented, false)
let errEscPrevented = false
listeners.window.keydown({ defaultPrevented: false, isComposing: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, key: 'Escape', preventDefault() { errEscPrevented = true }, stopPropagation() {} })
assert.equal(errEscPrevented, true, 'Esc dismisses the inline error hint')
assert.ok(!slotRegistrations.some((r) => r.id === errReg.id), 'error hint removed after Esc')
await new Promise((resolve) => setTimeout(resolve, 15))
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/dismiss' && JSON.parse(f.body).sessionId === errSid), 'Esc on an error sends /dismiss to clear it on the Host')
assert.ok(!slotRegistrations.some((r) => r.options.name === 'conversation.input.placeholder' && r.options.select({ sessionId: errSid })), 'dismissed error stays hidden immediately')
await new Promise((resolve) => setTimeout(resolve, 700))
assert.ok(!slotRegistrations.some((r) => r.options.name === 'conversation.input.placeholder' && r.options.select({ sessionId: errSid })), 'muted error does not flicker back on the next poll')
errToggle = render(toggleReg.component, { sessionId: errSid, inputActions: {} })
errButton = errToggle.tree.children.find((c) => c && c.type === 'button')
assert.equal(findNodes(errButton, (n) => n.props?.className === 'dsh-ca-toggle-issue').length, 0, 'toolbar warning dot clears after dismissing the error')

// ---- v0.8 prediction quality panel: renders today's metrics, variant buckets and a reset button ----
{
  const baseFetch = fetchImpl
  const sampleToday = {
    date: '2026-12-23', predictions: 12,
    outcomes: { PREDICTED: 11, ABSTAIN: 1, TIMEOUT: 0, ERROR: 0 }, modelCalls: 12,
    abstainRate: 1 / 12, acceptedUnchanged: 2, acceptedEdited: 1, ignored: 1, resolved: 4,
    unchangedRate: 0.5, editedRate: 0.25, ignoredRate: 0.25, savedChars: 37, avgLatencyMs: 842.4,
    tokens: { input: 1234, output: 234, cacheRead: 100, cacheWrite: 50, callsWithUsage: 12 }, estimatedCost: 0.004, costPer1000: 0.3333,
  }
  const sampleStats = {
    ok: true, currency: '¥', persistent: true, promptVersion: 'V2.2',
    storage: { persistent: true, lastSavedAt: 123, lastSaveError: 'disk full', loadedFromCorrupt: true },
    pricing: { configured: true, inputPerM: 2, outputPerM: 8, cacheReadPerM: 2 },
    today: sampleToday, totals: sampleToday,
    variants: [
      { key: 'turns=1;memory=off;prompt=V2.2', ...sampleToday, predictions: 9 },
      { key: 'turns=3;memory=on;prompt=V2.2', ...sampleToday, predictions: 3, avgLatencyMs: 900 },
    ],
  }
  let resetRequested = false
  fetchImpl = async (url, init = {}) => {
    const u = String(url)
    if (u === '/composer-autocomplete/stats') {
      fetchLog.push({ url: u, method: init.method || 'GET', body: init.body })
      return { ok: true, json: async () => sampleStats }
    }
    if (u === '/composer-autocomplete/stats/reset') {
      fetchLog.push({ url: u, method: init.method || 'GET', body: init.body })
      resetRequested = true
      return { ok: true, json: async () => ({ ok: true }) }
    }
    return baseFetch(url, init)
  }
  let view = render(settingsReg.component, {})
  assert.equal(view.effects.length, 1, 'settings page mounts one stats refresh effect')
  for (const eff of view.effects) { const d = eff.fn(); if (typeof d === 'function') effectCleanups.push(d) }
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/stats'), 'settings page reads /stats')
  view = render(settingsReg.component, {})
  const text = flatText(view.tree)
  assert.ok(text.includes(':statsTitle'), 'stats panel title')
  assert.ok(text.includes(':statsPredictions') && text.includes('12'), 'today prediction count')
  assert.ok(text.includes('50.0%'), 'unchanged rate formatted as percent')
  assert.ok(text.includes('25.0%'), 'edited and ignored rates formatted as percent')
  assert.ok(text.includes('842 ms'), 'average latency rounded to ms')
  assert.ok(text.includes('37') && text.includes(':statsSavedUnit'), 'saved typed characters')
  assert.ok(text.includes('¥0.3333'), 'cost per 1,000 predictions with configured currency')
  assert.ok(text.includes(':statsOutcomeAbstain') && text.includes(':statsTokensIn'), 'outcome breakdown and token counters')
  assert.ok(text.includes(':statsTokensIn') && text.includes('1384'), 'input token total includes uncached input + cache read + cache write')
  assert.ok(text.includes(':statsCacheRead') && text.includes(':statsCacheWrite'), 'cache read/write tokens are shown separately')
  assert.ok(text.includes(':statsSaveError') && text.includes('disk full'), 'save errors reported by the host are visible')
  assert.ok(text.includes(':statsCorruptRecovered'), 'recovery from a corrupt stats file is visible')
  assert.ok(text.includes(':variantTurns') && text.includes(':memoryOff') && text.includes(':memoryOn') && text.includes('V2.2'), 'variant buckets show rounds, memory flag and prompt version')
  assert.equal(findSwitches(view.tree).length, 4, 'stats panel adds no extra switches')
  const resetBtn = findNodes(view.tree, (n) => n.type === 'button' && n.props?.className === 'dsh-ca-stats-reset')[0]
  assert.ok(resetBtn, 'reset stats button present')
  resetBtn.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 15))
  assert.equal(resetRequested, true, 'clicking reset posts to the host')
  assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/stats/reset' && f.method === 'POST' && JSON.parse(f.body).action === 'reset'), 'reset request carries action=reset')
  fetchImpl = baseFetch
}

// ---- v0.8.1 P3-4: dynamic placeholders follow the placeholder declaration lifetime ----
{
  const baseFetch = fetchImpl
  const sid = 'redecl'
  fetchImpl = async (url, init = {}) => {
    const u = String(url)
    if (u.includes('/suggestion?sessionId=' + sid)) {
      fetchLog.push({ url: u, method: init.method || 'GET', body: init.body })
      return { ok: true, json: async () => ({ ok: true, ...state, status: 'ready', suggestion: { id: 99, text: '重注册后的灰字' } }) }
    }
    return baseFetch(url, init)
  }
  assert.equal(typeof placeholderDisposer, 'function', 'placeholder declaration lifecycle is active')
  const out = render(toggleReg.component, { sessionId: sid, inputActions: {} })
  for (const eff of out.effects) { const d = eff.fn(); if (typeof d === 'function') effectCleanups.push(d) }
  await new Promise((resolve) => setTimeout(resolve, 30))
  const findReg = () => slotRegistrations.find((r) => r.options.name === 'conversation.input.placeholder' && r.options.select({ sessionId: sid }))
  assert.ok(findReg(), 'suggestion registers a dynamic placeholder while the slot declaration is alive')
  placeholderDisposer()
  assert.ok(!findReg(), 'collapsing the placeholder declaration disposes the dynamic registration')
  placeholderDisposer = placeholderInject()
  assert.ok(findReg(), 'a still-needed session is registered again when the slot declaration returns (no new poll needed)')
  fetchImpl = baseFetch
}

assert.ok(fetchLog.filter(f => f.url.includes('/suggestion?')).every(f => !f.url.includes('&')), 'polling cannot change preferences')
// cleanup timers/listeners
if (typeof placeholderDisposer === 'function') placeholderDisposer()
for (const d of [...effectCleanups, ...cleanups]) { try { d() } catch { /* ignore */ } }
console.log('client smoke tests passed ✔')
