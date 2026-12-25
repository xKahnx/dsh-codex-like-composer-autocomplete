/**
 * Client half of @local/dsh-codex-like-composer-autocomplete.
 *
 * 1. conversation.input.left: a toolbar toggle button (persisted in
 *    localStorage, default OFF). While ON it polls the Host half for the
 *    current session's suggestion (the GET also refreshes presence).
 * 2. conversation.input.placeholder: while a ready suggestion exists for a
 *    session, a chain entry bound to that session renders the suggestion as
 *    ghost text in the empty built-in composer. The entry is registered only
 *    while a suggestion exists, so with no suggestion the built-in prompt
 *    still shows.
 * 3. Tab accepts the visible suggestion through the public inputActions
 *    setDraft (editable draft, never auto-sent). Accepting does not destroy
 *    the suggestion: it stays alive for this round, so clearing the draft
 *    before sending brings the ghost back. Esc explicitly dismisses it; a new
 *    turn/start (or turning the toggle off) ends it too.
 *
 * Zero runtime imports except `react` from the browser module table.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-codex-like-composer-autocomplete',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const useSyncExternalStore = React.useSyncExternalStore
    const { useEffect, useRef, useCallback } = React

    const API = '/composer-autocomplete'
    const ENABLED_KEY = 'dsh-composer-autocomplete:enabled'
    const PREFS_KEY = 'dsh-composer-autocomplete:prefs'
    const NS = 'composer-autocomplete'

    const ZH = {
      toggleLabel: '自动补全',
      toggleOffTitle: '自动补全：关（点击开启；每轮回复结束会额外进行一次预测，失败时最多尝试 4 个候选模型；还可选在打开会话时预测）',
      toggleOnTitle: '自动补全：开（空输入框里的灰色字就是建议；每个会话各自保留自己的建议；Tab 采纳，Esc 忽略；草稿删空会重现，发送或新一轮后才作废；点击关闭）',
      toggleOnAria: '自动补全已开启，点击关闭',
      toggleOffAria: '自动补全已关闭，点击开启',
      settingsNav: '自动补全',
      settingsTitle: '自动补全',
      settingsGroup: '个性化',
      settingsEnableLabel: '启用自动补全',
      settingsEnableDesc: '与输入框工具栏里的 ✨ 按钮是同一个开关。开启后，每轮助手回复结束时会额外进行一次预测，失败时最多尝试 4 个候选模型（“打开会话时预测”由下方单独控制）。',
      settingsEscLabel: '按 Esc 忽略建议',
      settingsEscDesc: '开启：灰字显示时按 Esc 立即销毁本轮建议，下一轮才重新预测。关闭：Esc 不处理自动补全，建议只在本轮发送消息或关闭开关时失效（更接近 Codex 的行为）。',
      settingsOpenLabel: '打开会话时自动补全',
      settingsOpenDesc: '开启：首次打开一个新会话或旧会话（包括重启 DSH 之后）时，读取该会话最近的已完成对话并预测一次，每个会话各自独立。关闭：只在每轮助手回复结束后预测。',
      settingsTurnsLabel: '上下文轮数',
      settingsTurnsDesc: '预测时带上最近几轮完整的「你问 + 助手答」。轮数多会提供更多背景，也可能增加费用，未必猜得更准；可选 1–5 轮，默认 3 轮，总字数仍受 maxInputChars 限制。',
      turnUnit: '轮',
      settingsMemoryLabel: '短记忆（本会话早期摘要）',
      settingsMemoryDesc: '默认开启。在最近几轮之前，再回看本会话最多 6 轮，摘要共 600 字以内。优先保留用户原话，长文截取首尾。摘要在本地提取，无需额外调用模型，但会增加预测时的输入用量。',
      settingsNote: '设置保存在当前浏览器。连接同一宿主的窗口会同步预测设置。',
      statsTitle: '预测质量（今日）',
      statsHint: '只记录数字指标，不保存提示词、建议原文或聊天内容。',
      statsPredictions: '预测次数',
      statsAbstain: '主动沉默率',
      statsUnchanged: '原样采纳率',
      statsEdited: '修改后采纳率',
      statsIgnored: '完全忽略率',
      statsLatency: '平均延迟',
      statsSaved: '实际节省输入',
      statsCost: '每千次预测成本',
      statsCostUnset: '未填单价',
      statsResolved: '已结算',
      statsDropped: '已撤销',
      statsSavedUnit: ' 字',
      statsTokensIn: '输入 tokens（含缓存）',
      statsTokensOut: '输出 tokens',
      statsCacheRead: '缓存读',
      statsCacheWrite: '缓存写',
      statsOutcomeSuccess: '正常预测',
      statsOutcomeAbstain: '主动沉默',
      statsOutcomeTimeout: '超时',
      statsOutcomeError: '错误',
      statsVariants: '对照分组（轮数 · 短记忆 · 提示词版本）',
      statsNoVariants: '暂无数据：开启自动补全并完成几轮对话后，这里会出现统计。',
      statsReset: '清空统计',
      statsResetTitle: '清空所有预测统计（不可恢复）',
      statsError: '统计读取失败：',
      statsSaveError: '统计写盘失败（仅保存在内存）：',
      statsCorruptRecovered: '统计文件曾损坏：旧文件已备份，统计已重新开始。',
      statsCostHint: '成本按 token 用量估算；在 cordis.patch.yml 填 priceInputPerM / priceOutputPerM（每百万 token 单价）后生效，默认 0 表示未配置。',
      memoryOn: '短记忆开',
      memoryOff: '短记忆关',
      variantTurns: '轮数',
      switchOn: '已开启',
      switchOff: '已关闭',
      errorPrefix: '⚠ 自动补全暂不可用：',
    }
    const EN = {
      toggleLabel: 'Autocomplete',
      toggleOffTitle: 'Autocomplete: off (click to enable; each finished reply triggers one prediction, with up to 4 candidate models tried on failure; optionally also when opening a session)',
      toggleOnTitle: 'Autocomplete: on (grey text in the empty composer is the suggestion; each session keeps its own suggestion; Tab accepts, Esc dismisses; clearing the draft brings it back; it ends on send/next turn; click to turn off)',
      toggleOnAria: 'Autocomplete is on, click to turn off',
      toggleOffAria: 'Autocomplete is off, click to turn on',
      settingsNav: 'Autocomplete',
      settingsTitle: 'Autocomplete',
      settingsGroup: 'Personalization',
      settingsEnableLabel: 'Enable autocomplete',
      settingsEnableDesc: 'The same switch as the ✨ button in the composer toolbar. When on, each finished assistant reply triggers one prediction, with up to 4 candidate models tried on failure (predicting on session open is controlled separately below).',
      settingsEscLabel: 'Esc dismisses the suggestion',
      settingsEscDesc: 'On: pressing Esc while the ghost suggestion is visible immediately discards it for this round. Off: Esc is left alone; the suggestion only ends when this turn is sent or the toggle is turned off (closer to Codex).',
      settingsOpenLabel: 'Predict when opening a session',
      settingsOpenDesc: 'On: the first time a new or past session is opened (including after restarting DSH), its recent completed exchange(s) are read and predicted once; each session keeps its own suggestion. Off: predict only after each completed assistant reply.',
      settingsTurnsLabel: 'Context rounds',
      settingsTurnsDesc: 'How many recent completed rounds (your prompt + the assistant reply) are sent when predicting. More rounds can cost more without improving accuracy; choose 1–5, default 3. Total input stays capped by maxInputChars.',
      turnUnit: '',
      settingsMemoryLabel: 'Short-term memory (earlier rounds in this session)',
      settingsMemoryDesc: 'On by default. Includes up to 6 earlier rounds from this session before the recent rounds, capped at 600 characters in total. Your own words take priority. Long passages keep the beginning and end. The summary is extracted locally without an extra model call, but adds input tokens to the prediction.',
      settingsNote: 'Settings are saved in this browser. Windows connected to the same host share prediction settings.',
      statsTitle: 'Prediction quality (today)',
      statsHint: 'Numeric metrics only — prompts, suggestions and chat text are never stored in stats.',
      statsPredictions: 'Predictions',
      statsAbstain: 'Abstain rate',
      statsUnchanged: 'Accepted unchanged',
      statsEdited: 'Accepted then edited',
      statsIgnored: 'Ignored',
      statsLatency: 'Avg latency',
      statsSaved: 'Typing saved',
      statsCost: 'Cost / 1,000 predictions',
      statsCostUnset: 'price unset',
      statsResolved: 'resolved',
      statsDropped: 'withdrawn',
      statsSavedUnit: ' chars',
      statsTokensIn: 'input tokens (incl. cache)',
      statsTokensOut: 'output tokens',
      statsCacheRead: 'cache read',
      statsCacheWrite: 'cache write',
      statsOutcomeSuccess: 'predicted',
      statsOutcomeAbstain: 'abstain',
      statsOutcomeTimeout: 'timeout',
      statsOutcomeError: 'error',
      statsVariants: 'Comparison buckets (rounds · memory · prompt)',
      statsNoVariants: 'No data yet. Turn autocomplete on and complete a few turns; numbers will appear here.',
      statsReset: 'Reset stats',
      statsResetTitle: 'Clear all prediction statistics (cannot be undone)',
      statsError: 'Could not read stats: ',
      statsSaveError: 'Could not save stats to disk (memory only): ',
      statsCorruptRecovered: 'The stats file was corrupt: it was backed up and statistics restarted.',
      statsCostHint: 'Cost is estimated from reported token usage. Fill priceInputPerM / priceOutputPerM in cordis.patch.yml (per million tokens); 0 means not configured.',
      memoryOn: 'memory on',
      memoryOff: 'memory off',
      variantTurns: 'rounds',
      switchOn: 'On',
      switchOff: 'Off',
      errorPrefix: '⚠ Autocomplete unavailable: ',
    }

    const CSS = `
.dsh-ca-toggle{position:relative;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;opacity:.82;transition:background-color .12s ease,color .12s ease,opacity .12s ease}
.dsh-ca-toggle:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);opacity:1}
.dsh-ca-toggle:active{background:var(--dsw-alias-bg-layer-1)}
.dsh-ca-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsh-ca-toggle[data-on="1"]{color:var(--dsw-alias-brand-primary);opacity:1}
.dsh-ca-toggle[data-on="1"]:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary)}
.dsh-ca-ghost{color:var(--dsw-alias-label-secondary);opacity:.66}
.dsh-ca-switch:hover .dsh-ca-switch-track{filter:brightness(1.08)}
.dsh-ca-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:3px;border-radius:8px}
.dsh-ca-seg-btn:hover{filter:brightness(1.08)}
.dsh-ca-seg-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:2px}
`

    function IconSparkles() {
      return h('svg', {
        viewBox: '0 0 24 24', width: 17, height: 17, 'aria-hidden': true,
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
        strokeLinecap: 'round', strokeLinejoin: 'round', style: { display: 'block' },
      },
        h('path', { d: 'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z' }),
        h('path', { d: 'M20 3v4' }), h('path', { d: 'M22 5h-4' }),
        h('path', { d: 'M4 17v2' }), h('path', { d: 'M5 18H3' }),
      )
    }

    // ---- shared client state -------------------------------------------------

    function readEnabled() {
      try { return window.localStorage.getItem(ENABLED_KEY) === '1' } catch { return false }
    }

    let enabled = readEnabled()
    let sugRevision = 0
    const MIGRATE_LEGACY_CONTEXT = false
    const CONTEXT_VERSION = 1
    const DEFAULT_TURNS = 3
    function normalizeTurns(value) {
      const n = Number(value)
      return Number.isInteger(n) && n >= 1 && n <= 5 ? n : DEFAULT_TURNS
    }
    function loadPrefs(migrate = false) {
      const defaults = { escDismiss: true, openSession: true, contextTurns: DEFAULT_TURNS, memory: true, contextVersion: CONTEXT_VERSION }
      let saved
      try {
        saved = JSON.parse(window.localStorage.getItem(PREFS_KEY))
      } catch { return defaults }
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return defaults
      const version = Number.isInteger(saved.contextVersion) ? saved.contextVersion : 0
      const upgrade = migrate && version < CONTEXT_VERSION
      const result = {
        escDismiss: typeof saved.escDismiss === 'boolean' ? saved.escDismiss : true,
        openSession: typeof saved.openSession === 'boolean' ? saved.openSession : true,
        contextTurns: upgrade ? DEFAULT_TURNS : normalizeTurns(saved.contextTurns),
        memory: upgrade || typeof saved.memory !== 'boolean' ? true : saved.memory,
        contextVersion: Math.max(version, CONTEXT_VERSION),
      }
      // One atomic write on first load only. Storage listeners never run the migration.
      if (upgrade) {
        try { window.localStorage.setItem(PREFS_KEY, JSON.stringify({ ...saved, ...result })) } catch { /* storage unavailable */ }
      }
      return result
    }
    let prefs = loadPrefs(MIGRATE_LEGACY_CONTEXT)
    const POLL_MS = 650
    const MAX_AGE_MS = 5000
    let settingsEpoch = ''
    let settingsRevision = -1
    let settingsGeneration = 0
    let writing = null
    const pollOwners = new Map()
    const dismissed = new Map() // latest rejected suggestion id for each session
    const enabledListeners = new Set()
    const sugListeners = new Set()
    const prefsListeners = new Set()
    const statsListeners = new Set()
    let statsSnapshot = { data: null, error: '' }
    let statsRequest = 0
    const suggestions = new Map()      // sessionId -> { id, text, expiresAt }
    const issues = new Map()           // sessionId -> { message } (last prediction failure)
    const mutedIssues = new Map()      // sessionId -> message the user dismissed with Esc
    const ghostRegistrations = new Map() // sessionId -> { epoch, dispose } from ctx.slots.register
    const ghostDom = new Map()         // sessionId -> { root, actions }
    const runtime = { ctx: null, t: null }
    let ghostActive = false            // conversation.input.placeholder declaration currently alive
    let ghostEpoch = 0                 // increments per declaration lifetime

    function subscribeEnabled(fn) { enabledListeners.add(fn); return () => enabledListeners.delete(fn) }
    function subscribeSug(fn) { sugListeners.add(fn); return () => sugListeners.delete(fn) }
    function subscribePrefs(fn) { prefsListeners.add(fn); return () => prefsListeners.delete(fn) }
    function subscribeStats(fn) { statsListeners.add(fn); return () => statsListeners.delete(fn) }
    function notifyEnabled() { for (const fn of [...enabledListeners]) { try { fn() } catch { /* ignore */ } } }
    function notifySug() { sugRevision += 1; for (const fn of [...sugListeners]) { try { fn() } catch { /* ignore */ } } }
    function notifyPrefs() { for (const fn of [...prefsListeners]) { try { fn() } catch { /* ignore */ } } }
    function notifyStats() { for (const fn of [...statsListeners]) { try { fn() } catch { /* ignore */ } } }
    function useEnabled() { return useSyncExternalStore(subscribeEnabled, () => enabled) }
    function useSugRevision() { return useSyncExternalStore(subscribeSug, () => sugRevision) }
    function usePrefs() { return useSyncExternalStore(subscribePrefs, () => prefs) }
    function useStats() { return useSyncExternalStore(subscribeStats, () => statsSnapshot) }

    // Local changes are immediate. Only explicit clicks issue a state patch.
    // Replicated storage events and Host snapshots never echo a change back.
    function installSettings(on, next, save = true) {
      const changed = enabled !== on
      const changedPrefs = Object.keys(prefs).some((key) => prefs[key] !== next[key])
      if (!changed && !changedPrefs) return
      const invalidate = !on || next.memory !== prefs.memory || next.contextTurns !== prefs.contextTurns
      enabled = on
      if (changedPrefs) prefs = next
      if (save) {
        try {
          if (changed) window.localStorage.setItem(ENABLED_KEY, enabled ? '1' : '0')
          if (changedPrefs) window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
        } catch { /* storage may be disabled */ }
      }
      if (invalidate) clearLocalSuggestions()
      if (changed) notifyEnabled()
      if (changedPrefs) notifyPrefs()
    }

    function setPref(key, value) {
      if (prefs[key] === value) return
      installSettings(enabled, { ...prefs, [key]: value })
      if (key !== 'escDismiss') sendSettings({ [key === 'openSession' ? 'predictOnOpen' : key]: value })
    }

    function setContextTurns(value) {
      setPref('contextTurns', normalizeTurns(value))
    }

    async function loadStatsView() {
      const request = ++statsRequest
      try {
        const res = await fetch(API + '/stats', { cache: 'no-store' })
        if (!res.ok) throw new Error('HTTP ' + res.status)
        const j = await res.json()
        if (!j || !j.ok || !j.today) throw new Error(String(j?.error || 'invalid stats response'))
        if (request !== statsRequest) return
        statsSnapshot = { data: j, error: '' }
      } catch (error) {
        if (request !== statsRequest) return
        statsSnapshot = { ...statsSnapshot, error: String(error?.message || error) }
      }
      notifyStats()
    }

    async function requestStatsReset() {
      try {
        const res = await fetch(API + '/stats/reset', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reset' }),
        })
        if (!res.ok) {
          let message = 'HTTP ' + res.status
          try { const j = await res.json(); if (j && j.error) message = String(j.error) } catch { /* ignore */ }
          throw new Error(message)
        }
        await loadStatsView()
      } catch (error) {
        statsSnapshot = { ...statsSnapshot, error: String(error?.message || error) }
        notifyStats()
      }
    }

    function warn(...args) { try { console.warn('[composer-autocomplete]', ...args) } catch { /* ignore */ } }

    function receiveSettings(data) {
      if (!data?.ok || !data.settingsReady || !Number.isInteger(data.settingsRevision) ||
          typeof data.settingsEpoch !== 'string' || typeof data.enabled !== 'boolean') return false
      if (data.settingsEpoch !== settingsEpoch) {
        // A restarted Host may reuse both revision numbers and suggestion ids.
        settingsGeneration += 1
        settingsEpoch = data.settingsEpoch
        settingsRevision = -1
        clearLocalSuggestions()
      }
      if (data.settingsRevision < settingsRevision) return false
      const next = { ...prefs, openSession: data.predictOnOpen, contextTurns: normalizeTurns(data.contextTurns), memory: data.memory }
      if (data.settingsRevision === settingsRevision) {
        // A storage event may already have announced a change whose PATCH
        // has not made it to the Host yet. Never roll the UI back on a tie.
        return enabled === data.enabled && prefs.openSession === next.openSession &&
          prefs.contextTurns === next.contextTurns && prefs.memory === next.memory
      }
      settingsRevision = data.settingsRevision
      installSettings(data.enabled, next)
      return true
    }

    // Serialize clicks so even rapid off/on/off edits reach the Host in order.
    // The generation also fences late responses after a cross-window change.
    function sendSettings(patch) {
      if (!patch && writing) return
      const generation = ++settingsGeneration
      const body = patch ?? { init: true, enabled, predictOnOpen: prefs.openSession, contextTurns: prefs.contextTurns, memory: prefs.memory }
      const previous = writing
      const request = (async () => {
        if (previous) await previous
        if (!runtime.ctx) return
        const ctrl = new AbortController()
        const timeout = setTimeout(() => ctrl.abort(), MAX_AGE_MS)
        try {
          const res = await fetch(API + '/state', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body), signal: ctrl.signal,
          })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const data = await res.json()
          if (generation === settingsGeneration) receiveSettings(data)
        } catch (error) {
          warn('state update failed', error)
        } finally {
          clearTimeout(timeout)
        }
      })()
      writing = request
      request.then(() => { if (writing === request) writing = null })
    }

    function disposeGhost(sid) {
      const entry = ghostRegistrations.get(sid)
      if (!entry) return
      ghostRegistrations.delete(sid)
      try { entry.dispose() } catch { /* ignore */ }
    }

    function disposeAllGhosts(epoch = null) {
      for (const [sid, entry] of [...ghostRegistrations]) {
        if (epoch !== null && entry.epoch !== epoch) continue
        ghostRegistrations.delete(sid)
        try { entry.dispose() } catch { /* ignore */ }
      }
    }

    // Reconcile placeholder registrations with sessions that currently have
    // something to show. Registrations exist only while the slot declaration
    // is alive (ghostActive, managed via ctx.slots.inject below); when the
    // declaration collapses and returns, still-needed sessions are registered
    // again instead of keeping stale no-op disposers.
    function syncGhosts() {
      const wanted = new Set([...suggestions.keys(), ...issues.keys()])
      for (const sid of [...ghostRegistrations.keys()]) {
        if (!wanted.has(sid)) disposeGhost(sid)
      }
      const ctx = runtime.ctx
      if (!ctx || !ghostActive) return
      for (const sid of wanted) {
        if (ghostRegistrations.has(sid)) continue
        // A pure selector bound to this exact session: other sessions keep the
        // built-in placeholder. The entry is registered only while needed.
        const select = (owner) => (owner && owner.sessionId === sid ? { sessionId: sid } : null)
        try {
          const dispose = ctx.slots.register({ name: 'conversation.input.placeholder', priority: -10, select }, GhostText)
          ghostRegistrations.set(sid, { epoch: ghostEpoch, dispose })
        } catch (error) {
          warn('placeholder registration failed', error)
        }
      }
    }

    function updateSuggestion(sid, next) {
      if (!sid || !enabled) return
      const prev = suggestions.get(sid)
      if (next && typeof next.text === 'string' && next.text.trim()) {
        if (dismissed.has(sid) && dismissed.get(sid) === next.id) return
        dismissed.delete(sid)
        const expiresAt = Date.now() + MAX_AGE_MS
        if (prev && prev.id === next.id && prev.text === next.text) {
          prev.expiresAt = expiresAt
          return
        }
        suggestions.set(sid, { id: next.id, text: next.text, expiresAt })
      } else {
        if (!prev) return
        suggestions.delete(sid)
      }
      notifySug()
      syncGhosts()
    }

    // Surface a prediction failure in the empty composer (and as a dot on the
    // toolbar button) instead of leaving the user wondering why nothing shows.
    function updateIssue(sid, message) {
      if (!sid || !enabled) return
      const text = typeof message === 'string' ? message.trim() : ''
      const prev = issues.get(sid)
      if (!text) {
        if (!prev) return
        issues.delete(sid)
        notifySug()
        syncGhosts()
        return
      }
      if (mutedIssues.get(sid) === text) return
      if (mutedIssues.has(sid)) mutedIssues.delete(sid)
      if (prev && prev.message === text) return
      issues.set(sid, { message: text })
      notifySug()
      syncGhosts()
    }

    function clearLocalSuggestions() {
      dismissed.clear()
      suggestions.clear()
      issues.clear()
      mutedIssues.clear()
      ghostDom.clear()
      syncGhosts()
      notifySug()
    }

    function setEnabled(next) {
      const value = Boolean(next)
      if (value === enabled) return
      installSettings(value, prefs)
      sendSettings({ enabled: value })
    }

    function dismissSuggestion(sid) {
      const current = suggestions.get(sid)
      const issue = issues.get(sid)
      if (current) dismissed.set(sid, current.id)
      if (issue) mutedIssues.set(sid, issue.message)
      updateSuggestion(sid, null)
      updateIssue(sid, null)
      try {
        fetch(API + '/dismiss', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sid, id: current ? current.id : undefined }),
          keepalive: true,
        }).catch(() => {})
      } catch { /* ignore */ }
    }

    function acceptSuggestion(sid) {
      const current = suggestions.get(sid)
      const dom = ghostDom.get(sid)
      if (!current || !dom || !dom.actions) return false
      if (Date.now() >= current.expiresAt) {
        updateSuggestion(sid, null)
        return false
      }
      try {
        dom.actions.setDraft(current.text)
      } catch (error) {
        warn('setDraft failed', error)
        return false
      }
      // Tell the Host this text came from accepting the prediction, so the next
      // real user message can be labelled 采纳未改 / 采纳后修改 instead of 手打.
      try {
        fetch(API + '/provenance', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sid, kind: 'accept', suggestionId: current.id, text: current.text }),
          keepalive: true,
        }).catch(() => {})
      } catch { /* ignore */ }
      // Keep the suggestion alive for the rest of this round: typing only
      // hides the ghost placeholder, and clearing the draft brings it back.
      // It is destroyed by Esc, by the next turn/start, or by turning the
      // toggle off — never by accepting it with Tab.
      return true
    }

    function shorten(text, max = 96) {
      const chars = Array.from(String(text || '').replace(/\s+/g, ' ').trim())
      return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : chars.join('')
    }

    // ---- ghost placeholder component ---------------------------------------

    function GhostText(props) {
      useSugRevision()
      const sid = props.matched?.sessionId || props.sessionId
      const entry = sid ? suggestions.get(sid) : null
      const issue = sid ? issues.get(sid) : null
      const ref = useRef(null)

      useEffect(() => {
        if (!sid) return undefined
        const el = ref.current
        if (!el) return undefined
        // The placeholder lives inside the editor's own wrapper. Find the
        // nearest ancestor that also contains the editable surface; Tab only
        // accepts while focus is inside that same composer.
        let node = el
        let root = null
        for (let i = 0; i < 10 && node; i += 1) {
          if (typeof node.querySelector === 'function' && node.querySelector('[contenteditable="true"], textarea')) { root = node; break }
          node = node.parentElement
        }
        if (!root) return undefined
        ghostDom.set(sid, { root, actions: props.inputActions })
        return () => {
          const cur = ghostDom.get(sid)
          if (cur && cur.root === root) ghostDom.delete(sid)
        }
      }, [sid, props.inputActions])

      if (entry) return h('span', { ref, className: 'dsh-ca-ghost' }, entry.text)
      if (!issue) return null
      const tr = runtime.t
      const prefix = tr ? tr('errorPrefix') : '⚠ 自动补全暂不可用：'
      return h('span', {
        ref, className: 'dsh-ca-ghost dsh-ca-issue', title: issue.message,
        style: { color: 'var(--dsw-alias-state-error-primary, #c0392b)', opacity: 1 },
      }, prefix + shorten(issue.message))
    }

    // ---- toolbar toggle button ---------------------------------------------

    function makeToggle(t) {
      return function ComposerAutocompleteToggle(props) {
        const on = useEnabled()
        useSugRevision()
        const sid = props.sessionId
        const issue = sid ? issues.get(sid) : null
        const title = (on ? t('toggleOnTitle') : t('toggleOffTitle')) +
          (issue ? '\n' + t('errorPrefix') + shorten(issue.message, 160) : '')

        // A poll is a read. No local preference is ever sent in the URL.
        useEffect(() => {
          if (!on || !sid) return undefined
          const owner = {}
          pollOwners.set(sid, owner)
          const active = () => pollOwners.get(sid) === owner && enabled
          let timer = null
          let ctrl = null
          const clear = () => {
            updateSuggestion(sid, null)
            updateIssue(sid, null)
          }
          const tick = async () => {
            if (writing) await writing
            if (!active()) return
            const generation = settingsGeneration
            ctrl = new AbortController()
            const timeout = setTimeout(() => ctrl.abort(), MAX_AGE_MS)
            try {
              if (writing) return
              const res = await fetch(API + '/suggestion?sessionId=' + encodeURIComponent(sid), { cache: 'no-store', signal: ctrl.signal })
              if (!res.ok) throw new Error('HTTP ' + res.status)
              const j = await res.json()
              if (!active() || generation !== settingsGeneration || ctrl.signal.aborted) return
              if (j?.ok && j.settingsReady === false) {
                clearLocalSuggestions()
                sendSettings()
                return
              }
              if (!receiveSettings(j) || !enabled) {
                clear()
                return
              }
              if (j.suggestion && typeof j.suggestion.text === 'string') {
                mutedIssues.delete(sid)
                updateSuggestion(sid, j.suggestion)
                updateIssue(sid, null)
              } else {
                updateSuggestion(sid, null)
                if (j.status === 'error' && j.error) updateIssue(sid, String(j.error))
                else {
                  mutedIssues.delete(sid)
                  updateIssue(sid, null)
                }
              }
            } catch {
              // Do not leave last round's text actionable while disconnected.
              if (active() && generation === settingsGeneration) clear()
            } finally {
              clearTimeout(timeout)
              if (active()) timer = setTimeout(tick, POLL_MS)
            }
          }
          tick()
          return () => {
            if (pollOwners.get(sid) === owner) {
              pollOwners.delete(sid)
              clear()
            }
            if (timer) clearTimeout(timer)
            if (ctrl) ctrl.abort()
          }
        }, [on, sid])

        return h(React.Fragment, null,
          h('style', { key: 'css' }, CSS),
          h('button', {
            key: 'button', type: 'button', className: 'dsh-ca-toggle',
            'data-on': on ? '1' : undefined,
            'aria-pressed': on,
            'aria-label': on ? t('toggleOnAria') : t('toggleOffAria'),
            title,
            onClick: () => setEnabled(!enabled),
          },
            h(IconSparkles),
            issue ? h('span', {
              key: 'issue-dot', className: 'dsh-ca-toggle-issue', 'aria-hidden': true,
              style: {
                position: 'absolute', top: '2px', right: '2px', width: '7px', height: '7px',
                borderRadius: '50%', background: 'var(--dsw-alias-state-error-primary, #e5484d)',
                boxShadow: '0 0 0 2px var(--dsw-alias-bg-layer-1, #fff)',
              },
            }) : null,
          ),
        )
      }
    }

    // ---- settings page (Settings → 自动补全) --------------------------------

    // Critical layout and switch visuals are inline so the switches stay
    // visible even if a stylesheet rule or pseudo-element is not applied.
    // Only theme tokens are used for colors, each with a plain fallback.
    const SETTINGS_STYLE = {
      page: { display: 'flex', flexDirection: 'column', gap: '20px', width: '100%', minWidth: 0, padding: '8px 0', color: 'var(--dsw-alias-label-primary, inherit)' },
      title: { margin: '0 0 -4px', fontSize: '18px', lineHeight: '28px', fontWeight: 500 },
      group: { display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0 },
      groupTitle: { margin: 0, fontSize: '13px', lineHeight: '22px', fontWeight: 500, color: 'var(--dsw-alias-label-primary, inherit)' },
      card: {
        minWidth: 0, padding: '0 16px',
        border: '0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2, rgba(128,128,128,.32)))',
        borderRadius: 'var(--dsw-radius-xl, 12px)',
        background: 'var(--dsw-alias-settings-card-fill, transparent)',
      },
      row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '24px', padding: '14px 0' },
      rowText: { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, flex: '1 1 auto' },
      rowTitle: { fontSize: '13px', lineHeight: '20px', fontWeight: 500, color: 'var(--dsw-alias-label-primary, inherit)' },
      rowDesc: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, inherit)' },
      note: { margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, inherit)' },
      switch: {
        display: 'inline-flex', alignItems: 'center', gap: '8px', flex: 'none', margin: 0, padding: '4px 2px',
        border: 0, background: 'transparent', color: 'var(--dsw-alias-label-secondary, inherit)',
        font: 'inherit', fontSize: '12px', lineHeight: '16px', cursor: 'pointer',
      },
      track: { position: 'relative', display: 'inline-block', flex: 'none', width: '42px', height: '24px', borderRadius: '999px', transition: 'background-color .15s ease' },
      thumb: { position: 'absolute', top: '3px', left: '3px', width: '18px', height: '18px', borderRadius: '50%', boxShadow: '0 1px 2px rgba(0,0,0,.3)', transition: 'transform .15s ease, background-color .15s ease' },
      state: { minWidth: '3em', textAlign: 'left' },
      segments: {
        display: 'inline-flex', alignItems: 'center', gap: '4px', flex: 'none', padding: '3px', borderRadius: '10px',
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,.14))',
        border: '0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,.32))',
      },
      segment: {
        minWidth: '34px', height: '26px', padding: '0 7px', border: 0, borderRadius: '7px',
        background: 'transparent', color: 'var(--dsw-alias-label-secondary, inherit)',
        font: 'inherit', fontSize: '12px', lineHeight: '26px', textAlign: 'center', cursor: 'pointer',
        transition: 'background-color .12s ease, color .12s ease',
      },
      segmentActive: {
        background: 'var(--dsw-alias-brand-primary, #111827)',
        color: 'var(--dsw-alias-bg-layer-1, #ffffff)',
        fontWeight: 600,
      },
    }

    function makeSettings(t) {
      return function ComposerAutocompleteSettings() {
        const on = useEnabled()
        const current = usePrefs()
        const { data: liveStats, error: statsErrorText } = useStats()
        // Refresh while the settings/detail page is open; the Host keeps the
        // counters, this only reads them. In-flight polls stop after unmount.
        useEffect(() => {
          let stopped = false
          const refresh = () => { if (!stopped) loadStatsView() }
          refresh()
          const timer = setInterval(refresh, 5000)
          return () => { stopped = true; clearInterval(timer) }
        }, [])
        // A real, visible pill switch: track + thumb + state word, all as
        // elements with inline styles so nothing depends on CSS pseudo-elements.
        const switchButton = (checked, label, onClick) => h('button', {
          type: 'button', role: 'switch', 'aria-checked': checked, 'aria-label': label + '：' + (checked ? t('switchOn') : t('switchOff')),
          className: 'dsh-ca-switch', onClick, style: SETTINGS_STYLE.switch,
        },
          h('span', {
            key: 'track', className: 'dsh-ca-switch-track', 'aria-hidden': true,
            style: {
              ...SETTINGS_STYLE.track,
              background: checked ? 'var(--dsw-alias-brand-primary, #4d6bfe)' : 'rgba(128,128,128,.42)',
              boxShadow: checked ? 'none' : 'inset 0 0 0 1px rgba(128,128,128,.38)',
            },
          },
            h('span', {
              key: 'thumb', className: 'dsh-ca-switch-thumb', 'aria-hidden': true,
              style: {
                ...SETTINGS_STYLE.thumb,
                background: checked ? 'var(--dsw-alias-bg-layer-1, #ffffff)' : 'var(--dsw-alias-switch-thumb, #ffffff)',
                transform: checked ? 'translateX(18px)' : 'translateX(0px)',
              },
            }),
          ),
          h('span', { key: 'state', className: 'dsh-ca-switch-state', 'aria-hidden': true, style: SETTINGS_STYLE.state }, checked ? t('switchOn') : t('switchOff')),
        )
        const row = (title, desc, control, first) => h('div', {
          className: 'dsh-ca-row', style: first ? SETTINGS_STYLE.row : { ...SETTINGS_STYLE.row, borderTop: '0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,.25))' },
        },
          h('div', { className: 'dsh-ca-row-text', style: SETTINGS_STYLE.rowText },
            h('span', { className: 'dsh-ca-row-title', style: SETTINGS_STYLE.rowTitle }, title),
            h('span', { className: 'dsh-ca-row-desc', style: SETTINGS_STYLE.rowDesc }, desc),
          ),
          control,
        )
        const turns = normalizeTurns(current.contextTurns)
        const turnLabel = t('turnUnit')
        const turnsControl = h('div', {
          role: 'radiogroup', 'aria-label': t('settingsTurnsLabel'), className: 'dsh-ca-seg', style: SETTINGS_STYLE.segments,
        }, [1, 2, 3, 4, 5].map((n) => {
          const active = turns === n
          return h('button', {
            key: String(n), type: 'button', role: 'radio', 'aria-checked': active,
            'aria-label': t('settingsTurnsLabel') + ' ' + n, title: t('settingsTurnsLabel') + ' ' + n,
            className: 'dsh-ca-seg-btn' + (active ? ' dsh-ca-seg-active' : ''),
            onClick: () => setContextTurns(n),
            style: { ...SETTINGS_STYLE.segment, ...(active ? SETTINGS_STYLE.segmentActive : null) },
          }, String(n) + turnLabel)
        }))
        // ---- prediction quality panel (today + per-variant breakdown) ----
        const pct = (rate) => (typeof rate === 'number' && Number.isFinite(rate) ? (rate * 100).toFixed(1) + '%' : '—')
        const fmtMs = (value) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) + ' ms' : '—')
        const formatVariant = (key) => {
          const m = /^turns=(\d+);memory=(on|off);prompt=(.+)$/.exec(String(key || ''))
          if (!m) return String(key || '')
          return t('variantTurns') + ' ' + m[1] + ' · ' + (m[2] === 'on' ? t('memoryOn') : t('memoryOff')) + ' · ' + m[3]
        }
        const today = liveStats && liveStats.today ? liveStats.today : null
        const statCell = (key, label, value) => h('div', {
          key, className: 'dsh-ca-stat',
          style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
        },
          h('span', { key: 'label', style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, inherit)' } }, label),
          h('span', { key: 'value', style: { fontSize: '18px', lineHeight: '26px', fontWeight: 600, color: 'var(--dsw-alias-label-primary, inherit)', whiteSpace: 'nowrap' } }, value),
        )
        const costText = (() => {
          if (!today) return '—'
          if (!liveStats.pricing || !liveStats.pricing.configured) return t('statsCostUnset')
          const v = today.costPer1000
          if (typeof v !== 'number' || !Number.isFinite(v)) return '—'
          return String(liveStats.currency || '') + (v > 0 && v < 0.01 ? v.toFixed(6) : v.toFixed(4))
        })()
        const mutedText = { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, inherit)' }
        let statsContent
        if (!today) {
          statsContent = h('div', { style: { ...mutedText, padding: '14px 0' } },
            statsErrorText ? t('statsError') + statsErrorText : t('statsNoVariants'))
        } else {
          const outcomes = today.outcomes || {}
          const variants = Array.isArray(liveStats.variants) ? liveStats.variants : []
          const tokenInfo = today.tokens || {}
          const cacheRead = tokenInfo.cacheRead || 0
          const cacheWrite = tokenInfo.cacheWrite || 0
          const totalInput = (tokenInfo.input || 0) + cacheRead + cacheWrite
          const tokenLine = t('statsTokensIn') + ' ' + totalInput
            + (cacheRead || cacheWrite ? ' (' + t('statsCacheRead') + ' ' + cacheRead + ' · ' + t('statsCacheWrite') + ' ' + cacheWrite + ')' : '')
            + ' · ' + t('statsTokensOut') + ' ' + (tokenInfo.output || 0)
          statsContent = h(React.Fragment, null,
            h('div', {
              className: 'dsh-ca-stats-grid',
              style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '14px 18px', padding: '14px 0 10px' },
            },
              statCell('predictions', t('statsPredictions'), String(today.predictions || 0)),
              statCell('abstain', t('statsAbstain'), pct(today.abstainRate)),
              statCell('unchanged', t('statsUnchanged'), pct(today.unchangedRate)),
              statCell('edited', t('statsEdited'), pct(today.editedRate)),
              statCell('ignored', t('statsIgnored'), pct(today.ignoredRate)),
              statCell('latency', t('statsLatency'), fmtMs(today.avgLatencyMs)),
              statCell('saved', t('statsSaved'), (today.savedChars || 0) + t('statsSavedUnit')),
              statCell('cost', t('statsCost'), costText),
            ),
            h('div', { style: mutedText },
              t('statsOutcomeSuccess') + ' ' + (outcomes.PREDICTED || 0) + ' · ' +
              t('statsOutcomeAbstain') + ' ' + (outcomes.ABSTAIN || 0) + ' · ' +
              t('statsOutcomeTimeout') + ' ' + (outcomes.TIMEOUT || 0) + ' · ' +
              t('statsOutcomeError') + ' ' + (outcomes.ERROR || 0) + ' · ' +
              t('statsResolved') + ' ' + (today.resolved || 0) + ' · ' +
              t('statsDropped') + ' ' + (today.dropped || 0)),
            h('div', { style: { ...mutedText, marginTop: '2px' } },
              tokenLine),
            h('div', {
              className: 'dsh-ca-stats-variants',
              style: { borderTop: '0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,.25))', marginTop: '12px', paddingTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' },
            },
              h('div', { style: { fontSize: '12px', lineHeight: '18px', fontWeight: 500, color: 'var(--dsw-alias-label-primary, inherit)' } }, t('statsVariants')),
              variants.length
                ? variants.map((v) => h('div', {
                  key: v.key, className: 'dsh-ca-stats-variant',
                  style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, inherit)' },
                }, formatVariant(v.key) + ' — ' +
                  t('statsPredictions') + ' ' + v.predictions + ' · ' +
                  t('statsAbstain') + ' ' + pct(v.abstainRate) + ' · ' +
                  t('statsUnchanged') + ' ' + pct(v.unchangedRate) + ' · ' +
                  t('statsEdited') + ' ' + pct(v.editedRate) + ' · ' +
                  t('statsIgnored') + ' ' + pct(v.ignoredRate) + ' · ' +
                  t('statsLatency') + ' ' + fmtMs(v.avgLatencyMs) + ' · ' +
                  t('statsSaved') + ' ' + v.savedChars + t('statsSavedUnit')))
                : h('div', { style: mutedText }, t('statsNoVariants')),
            ),
            h('div', {
              style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap', borderTop: '0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,.25))', marginTop: '12px', padding: '10px 0 12px' },
            },
              h('span', { style: { ...mutedText, fontSize: '11px', lineHeight: '16px', flex: '1 1 240px', minWidth: 0 } }, t('statsCostHint')),
              h('button', {
                type: 'button', className: 'dsh-ca-stats-reset', title: t('statsResetTitle'),
                onClick: () => { void requestStatsReset() },
                style: { flex: 'none', padding: '4px 10px', border: '0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,.32))', borderRadius: '8px', background: 'transparent', color: 'var(--dsw-alias-label-secondary, inherit)', font: 'inherit', fontSize: '12px', lineHeight: '18px', cursor: 'pointer' },
              }, t('statsReset')),
            ),
          )
        }
        const statsNotes = []
        if (statsErrorText && today) statsNotes.push(t('statsError') + statsErrorText)
        if (liveStats && liveStats.storage && liveStats.storage.lastSaveError) statsNotes.push(t('statsSaveError') + liveStats.storage.lastSaveError)
        if (liveStats && liveStats.storage && liveStats.storage.loadedFromCorrupt) statsNotes.push(t('statsCorruptRecovered'))
        const statsSection = h('section', { className: 'dsh-ca-group dsh-ca-stats-group', style: SETTINGS_STYLE.group },
          h('h3', { className: 'dsh-ca-group-title', style: SETTINGS_STYLE.groupTitle }, t('statsTitle')),
          h('div', { className: 'dsh-ca-card dsh-ca-stats-card', style: SETTINGS_STYLE.card }, statsContent),
          ...(statsNotes.length ? [h('p', { key: 'stats-notes', className: 'dsh-ca-note', style: { ...SETTINGS_STYLE.note, color: 'var(--dsw-alias-state-error-primary, #c0392b)' } }, statsNotes.join(' · '))] : []),
          h('p', { className: 'dsh-ca-note', style: SETTINGS_STYLE.note }, t('statsHint')),
        )
        return h('div', { className: 'dsh-ca-page', style: SETTINGS_STYLE.page },
          h('style', { key: 'css' }, CSS),
          h('h2', { className: 'dsh-ca-title', style: SETTINGS_STYLE.title }, t('settingsTitle')),
          h('section', { className: 'dsh-ca-group', style: SETTINGS_STYLE.group },
            h('h3', { className: 'dsh-ca-group-title', style: SETTINGS_STYLE.groupTitle }, t('settingsGroup')),
            h('div', { className: 'dsh-ca-card', style: SETTINGS_STYLE.card },
              row(t('settingsEnableLabel'), t('settingsEnableDesc'), switchButton(on, t('settingsEnableLabel'), () => setEnabled(!enabled)), true),
              row(t('settingsEscLabel'), t('settingsEscDesc'), switchButton(current.escDismiss, t('settingsEscLabel'), () => setPref('escDismiss', !prefs.escDismiss)), false),
              row(t('settingsOpenLabel'), t('settingsOpenDesc'), switchButton(current.openSession !== false, t('settingsOpenLabel'), () => setPref('openSession', !(prefs.openSession !== false))), false),
              row(t('settingsTurnsLabel'), t('settingsTurnsDesc'), turnsControl, false),
              row(t('settingsMemoryLabel'), t('settingsMemoryDesc'), switchButton(current.memory === true, t('settingsMemoryLabel'), () => setPref('memory', prefs.memory !== true)), false),
            ),
          ),
          statsSection,
          h('p', { className: 'dsh-ca-note', style: SETTINGS_STYLE.note }, t('settingsNote')),
        )
      }
    }

    function SettingsIcon(props) {
      const size = props && Number.isFinite(props.size) ? props.size : 16
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true,
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
        strokeLinecap: 'round', strokeLinejoin: 'round', style: { display: 'block' },
      },
        h('path', { d: 'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z' }),
        h('path', { d: 'M20 3v4' }), h('path', { d: 'M22 5h-4' }),
        h('path', { d: 'M4 17v2' }), h('path', { d: 'M5 18H3' }),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const locale = ctx.locale
        const t = locale.bind(NS)

        ctx.effect(() => locale.register(NS, 'zh', ZH))
        ctx.effect(() => locale.register(NS, 'en', EN))

        ctx.effect(() => {
          runtime.ctx = ctx
          runtime.t = t
          const onStorage = (event) => {
            if (event.key !== null && event.key !== ENABLED_KEY && event.key !== PREFS_KEY) return
            settingsGeneration += 1
            installSettings(readEnabled(), loadPrefs(), false)
          }
          window.addEventListener('storage', onStorage)
          sendSettings()
          return () => {
            window.removeEventListener('storage', onStorage)
            settingsGeneration += 1
            settingsRevision = -1
            pollOwners.clear()
            dismissed.clear()
            runtime.ctx = null
            runtime.t = null
            disposeAllGhosts()
            ghostRegistrations.clear()
            ghostDom.clear()
            ghostActive = false
            suggestions.clear()
            issues.clear()
            mutedIssues.clear()
            notifySug()
          }
        })

        // Dynamic per-session placeholder entries follow the declaration
        // lifetime of conversation.input.placeholder: registered when needed
        // while the slot exists, disposed on collapse, and re-registered for
        // any still-needed session when the declaration comes back.
        ctx.slots.inject('conversation.input.placeholder', () => {
          ghostEpoch += 1
          const epoch = ghostEpoch
          ghostActive = true
          syncGhosts()
          return () => {
            disposeAllGhosts(epoch)
            if (ghostEpoch === epoch) ghostActive = false
          }
        })

        // Global Tab / Esc handling, active only over a composer that is
        // currently showing one of our ghost suggestions.
        ctx.effect(() => {
          const onKey = (event) => {
            if (!event || event.defaultPrevented || event.isComposing) return
            if (event.altKey || event.ctrlKey || event.metaKey) return
            if (event.key !== 'Tab' && event.key !== 'Escape') return
            if (event.key === 'Tab' && event.shiftKey) return
            const active = document.activeElement
            if (!active) return
            let sid = null
            for (const [id, entry] of ghostDom) {
              if (entry.root && entry.root.contains(active)) { sid = id; break }
            }
            if (!sid) return
            const hasSug = suggestions.has(sid)
            const hasIssue = issues.has(sid)
            if (!hasSug && !hasIssue) return
            if (event.key === 'Tab') {
              if (!hasSug) return
              if (!acceptSuggestion(sid)) return
              event.preventDefault()
              event.stopPropagation()
              if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
            } else {
              // Esc is optional: users who prefer Codex semantics can leave
              // Esc to DSH and let the suggestion live until this turn is sent.
              if (!prefs.escDismiss) return
              event.preventDefault()
              event.stopPropagation()
              if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
              dismissSuggestion(sid)
            }
          }
          window.addEventListener('keydown', onKey, true)
          return () => window.removeEventListener('keydown', onKey, true)
        })

        const ToggleEntry = makeToggle(t)
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left', id: 'composer-autocomplete-toggle', order: 21,
        }, ToggleEntry))

        const SettingsPage = makeSettings(t)
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'composer-autocomplete', order: 5,
          label: () => t('settingsNav'), locale: NS,
        }, SettingsPage))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon', id: 'composer-autocomplete', order: 5,
          label: () => t('settingsNav'), locale: NS,
        }, SettingsIcon))
        // Bundle detail page (the Plugins page the user lands on after picking
        // the bundle): render the same switches directly there, between the
        // short bundle detail and the component rows — no drill-down into the
        // row page and no scrolling past the README to find them.
        const BundleConfig = (props) => (props && props.view === 'page' ? h(SettingsPage, null) : null)
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config', key: '@local/dsh-codex-like-composer-autocomplete', locale: NS,
        }, BundleConfig))
      },
    }
  },
})
