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
let fetchImpl = async (url, init = {}) => {
  fetchLog.push({ url: String(url), method: init.method || 'GET', body: init.body })
  if (String(url).includes('/suggestion?sessionId=s1')) {
    return { ok: true, json: async () => ({ ok: true, enabled: true, status: 'ready', suggestion: { id: 7, text: '继续测试 B。' } }) }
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

// click → on
button.props.onClick()
out = render(toggleReg.component, { sessionId: 's1', inputActions: {} })
button = out.tree.children.find((c) => c && c.type === 'button')
assert.equal(button.props['aria-pressed'], true)
assert.equal(button.props['data-on'], '1')
assert.equal(storage.get('dsh-composer-autocomplete:enabled'), '1')
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/state' && JSON.parse(f.body).enabled === true), 'toggle pushes enabled state to host')
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/state' && JSON.parse(f.body).predictOnOpen === true), 'state push also carries the open-session preference')

// run effects: push state + first poll
const effectCleanups = []
for (const eff of out.effects) { const d = eff.fn(); if (typeof d === 'function') effectCleanups.push(d) }
await new Promise((resolve) => setTimeout(resolve, 30))

let ghostReg = slotRegistrations.find((r) => r.options.name === 'conversation.input.placeholder')
assert.ok(ghostReg, 'placeholder chain entry registered once a suggestion is polled')
assert.equal(typeof ghostReg.options.select, 'function')
assert.equal(ghostReg.options.select({ sessionId: 'other' }), null)
assert.deepEqual(ghostReg.options.select({ sessionId: 's1' }), { sessionId: 's1' })
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/suggestion?sessionId=s1&onOpen=1'), 'poll tells the host the open-session preference')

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
assert.equal(button.props['aria-pressed'], true)

// ---- settings section: render, inspect switches, and toggle escDismiss ----
function findButtons(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (node.type === 'button') out.push(node)
  if (Array.isArray(node.children)) for (const c of node.children) findButtons(c, out)
  return out
}
function findNodes(node, pred, out = []) {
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
const bundleSwitches = findButtons(bundleInner.tree)
assert.equal(bundleSwitches.length, 3, 'bundle page exposes all three switches directly')
assert.deepEqual(bundleSwitches.map((b) => b.props['aria-checked']), [true, true, true])
assert.ok(flatText(bundleInner.tree).includes('settingsTitle'))
assert.ok(flatText(bundleInner.tree).includes('settingsOpenLabel'), 'third option labels the open-session prediction')

let settingsOut = render(settingsReg.component, {})
let switches = findButtons(settingsOut.tree)
assert.equal(switches.length, 3, 'settings page has three switches')
assert.equal(switches[0].props['aria-checked'], true, 'master switch mirrors enabled=true')
assert.equal(switches[1].props['aria-checked'], true, 'escDismiss defaults to true')
assert.equal(switches[2].props['aria-checked'], true, 'openSession defaults to true')
assert.equal(switches[0].props.role, 'switch')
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

// open-session prediction is optional: turn it off → pref persists, poll sends
// onOpen=0, state push carries predictOnOpen=false, switch shows the off word.
switches[2].props.onClick()
assert.equal(JSON.parse(storage.get('dsh-composer-autocomplete:prefs')).openSession, false)
settingsOut = render(settingsReg.component, {})
assert.equal(findButtons(settingsOut.tree)[2].props['aria-checked'], false)
assert.ok(flatText(findButtons(settingsOut.tree)[2]).includes(':switchOff'))
const outPrefOff = render(toggleReg.component, { sessionId: 's1', inputActions: {} })
for (const eff of outPrefOff.effects) { const d = eff.fn(); if (typeof d === 'function') effectCleanups.push(d) }
await new Promise((resolve) => setTimeout(resolve, 25))
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/state' && JSON.parse(f.body).predictOnOpen === false), 'turning the option off pushes predictOnOpen=false')
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/suggestion?sessionId=s1&onOpen=0'), 'poll carries onOpen=0 while the option is off')
// turn it back on: poll carries onOpen=1 again
findButtons(render(settingsReg.component, {}).tree)[2].props.onClick()
assert.equal(JSON.parse(storage.get('dsh-composer-autocomplete:prefs')).openSession, true)
const outPrefOn = render(toggleReg.component, { sessionId: 's1', inputActions: {} })
for (const eff of outPrefOn.effects) { const d = eff.fn(); if (typeof d === 'function') effectCleanups.push(d) }
await new Promise((resolve) => setTimeout(resolve, 25))
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/suggestion?sessionId=s1&onOpen=1'), 'poll carries onOpen=1 again after re-enabling')

// turn Esc-dismiss OFF → Esc must be left to DSH, suggestion must stay alive
switches[1].props.onClick()
assert.deepEqual(JSON.parse(storage.get('dsh-composer-autocomplete:prefs')), { escDismiss: false, openSession: true })
settingsOut = render(settingsReg.component, {})
assert.equal(findButtons(settingsOut.tree)[1].props['aria-checked'], false)
assert.ok(flatText(findButtons(settingsOut.tree)[1]).includes(':switchOff'), 'checked=false renders the off word')
assert.equal(findNodes(findButtons(settingsOut.tree)[1], (n) => n.props?.className === 'dsh-ca-switch-thumb')[0].props.style.transform, 'translateX(0px)')
let preventedPass = false
listeners.window.keydown({ defaultPrevented: false, isComposing: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, key: 'Escape', preventDefault() { preventedPass = true }, stopPropagation() {} })
assert.equal(preventedPass, false, 'with escDismiss=false Esc is not intercepted')
assert.ok(slotRegistrations.some((r) => r.id === ghostReg.id), 'suggestion survives Esc when escDismiss=false')
assert.ok(!fetchLog.some((f) => f.url === '/composer-autocomplete/dismiss'), 'no dismiss sent when Esc is disabled')

// turn Esc-dismiss back ON
findButtons(render(settingsReg.component, {}).tree)[1].props.onClick()
assert.deepEqual(JSON.parse(storage.get('dsh-composer-autocomplete:prefs')), { escDismiss: true, openSession: true })

// Esc explicitly dismisses the still-alive suggestion.
let prevented2 = false
listeners.window.keydown({ defaultPrevented: false, isComposing: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, key: 'Escape', preventDefault() { prevented2 = true }, stopPropagation() {} })
assert.equal(prevented2, true, 'Esc is intercepted while the ghost is alive')
assert.ok(!slotRegistrations.some((r) => r.id === ghostReg.id), 'placeholder registration removed after Esc')
await new Promise((resolve) => setTimeout(resolve, 10))
assert.ok(fetchLog.some((f) => f.url === '/composer-autocomplete/dismiss'), 'dismiss sent to host after Esc')

// master switch in Settings drives the same enabled store as the toolbar button
switches = findButtons(render(settingsReg.component, {}).tree)
assert.equal(switches[0].props['aria-checked'], true)
switches[0].props.onClick()
assert.equal(storage.get('dsh-composer-autocomplete:enabled'), '0', 'settings master switch turns autocomplete off')
assert.equal(findButtons(render(settingsReg.component, {}).tree)[0].props['aria-checked'], false)
assert.ok(flatText(findButtons(render(settingsReg.component, {}).tree)[0]).includes(':switchOff'))

// ---- prediction failure is surfaced inline (and as a toolbar dot) ----
findButtons(render(settingsReg.component, {}).tree)[0].props.onClick()
assert.equal(storage.get('dsh-composer-autocomplete:enabled'), '1', 'master switch back on for error-hint test')
const previousFetch = fetchImpl
const errSid = 'err1'
const errMessage = 'NO_ADAPTER: no adapter registered for provider "deepseek-account" (tried deepseek-account/deepseek-flash, local/local-chat)'
fetchImpl = async (url, init = {}) => {
  if (String(url).includes('/suggestion?sessionId=' + errSid)) {
    fetchLog.push({ url: String(url), method: init.method || 'GET', body: init.body })
    return { ok: true, json: async () => ({ ok: true, enabled: true, status: 'error', suggestion: null, error: errMessage }) }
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

// cleanup timers/listeners
for (const d of [...effectCleanups, ...cleanups]) { try { d() } catch { /* ignore */ } }
console.log('client smoke tests passed ✔')
