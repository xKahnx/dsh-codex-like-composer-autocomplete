/**
 * Host half of @local/dsh-codex-like-composer-autocomplete.
 *
 * Watches committed session events. After a completed assistant turn in a
 * session whose composer is visible (recently polled by the Client half), asks
 * a bounded helper LLM call for one prediction of the user's next message and
 * keeps it in memory, keyed by session. The Client half polls it over the
 * same-origin routes below and renders it as ghost text.
 *
 * Opening a session whose turn finished before this Host instance started
 * (e.g. an old session after an app restart, or simply clicking another
 * conversation) triggers a one-time read of that session's log: the latest
 * completed human/assistant exchange is extracted and predicted on demand.
 * Every session keeps its own suggestion, so different conversations show
 * different ghost text.
 *
 * Nothing here is appended to the session log; the suggestion is throwaway
 * unless the user accepts it. No external imports: only Node builtins.
 */

const DEFAULTS = {
  // 'auto': resolve the helper model per call — the session's own current
  // model first, then a cheap chat-like model from the Host's model catalog.
  // Set both to a concrete provider/model id to pin one (auto is still used
  // as a fallback if the pinned route cannot be called).
  provider: 'auto',
  model: 'auto',
  maxOutputTokens: 512,
  maxSuggestionChars: 120,
  maxInputChars: 3600,
  contextTurns: 1,
  timeoutMs: 25000,
  presenceTtlMs: 15000,
}

const SYSTEM_PROMPT = [
  '你是一个输入预测器。根据最近一轮用户与助手的对话，预测用户此刻最可能自己输入的下一条消息。',
  '要求：',
  '- 使用用户上一句所用的语言；通常要短，像用户本人随手打出的一句话。',
  '- 必须是用户向助手提问、下令或补充的口吻，不要替助手回答，不要续写助手的话。',
  '- 只输出这一句话本身：不要引号，不要“建议：”之类的前缀，不要解释，不要换行，不要 Markdown。',
  '- 最多 60 个汉字（其他语言约 120 个字符）；越短越好。',
  '- 如果信息不足或没有值得预测的下一步，输出空字符串。',
].join('\n')

function sendJson(res, code, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function readJsonBody(req, limit = 65536) {
  return new Promise((resolveBody, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('request body too large'))
        try { req.destroy() } catch { /* ignore */ }
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) return resolveBody({})
      try { resolveBody(JSON.parse(raw)) } catch { reject(new Error('request body is not valid JSON')) }
    })
    req.on('error', (e) => reject(e))
  })
}

function tailChars(text, limit) {
  const chars = Array.from(String(text || ''))
  if (chars.length <= limit) return chars.join('')
  return '…' + chars.slice(chars.length - limit + 1).join('')
}

function extractText(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n').trim()
}

/** Normalize the helper model's output into one plain suggestion line. */
export function cleanSuggestion(raw, maxChars = 120) {
  let s = String(raw ?? '').replace(/\r/g, '').trim()
  if (!s) return ''
  s = s.replace(/^```[a-zA-Z0-9_-]*\s*\n?/, '').replace(/\n?```\s*$/, '').trim()
  if (s.startsWith('{') && s.endsWith('}')) {
    try {
      const obj = JSON.parse(s)
      if (obj && typeof obj === 'object') {
        const picked = obj.suggestion ?? obj.text ?? obj.next ?? obj.prompt ?? obj.message
        if (typeof picked === 'string') s = picked
      }
    } catch { /* not JSON; keep text */ }
  }
  const lines = s.split('\n').map((line) => line.trim()).filter(Boolean)
  s = lines[0] || ''
  s = s.replace(/^["'“”‘’「」『』]+/, '').replace(/["'“”‘’「」『』]+$/, '').trim()
  s = s.replace(/^(?:建议|下一句|预测|可能的下一句|回复建议|suggestion|prediction|next(?:\s+(?:prompt|message))?)\s*[:：]\s*/i, '')
  s = s.replace(/^["'“”‘’「」『』]+/, '').replace(/["'“”‘’「」『』]+$/, '').trim()
  if (/^(?:空|空字符串|无|没有|none|null|n\/a|（空）|\(空\))$/i.test(s)) return ''
  const chars = Array.from(s)
  if (chars.length > maxChars) s = chars.slice(0, maxChars).join('')
  return s.trim()
}

/**
 * Latest completed human/assistant exchange in a session event log.
 * Mirrors the live event rules: only real human prompts count (synthetic
 * user-role context is ignored), only text blocks are read (reasoning and
 * tool payloads never leave the log), and only a completed turn is usable.
 * @param events session events in log order (or any iterable of them).
 */
export function pickLastExchange(events) {
  let user = ''
  let assistant = ''
  let completed = false
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || typeof ev.type !== 'string') continue
    if (ev.type === 'turn/start') {
      user = ''
      assistant = ''
      completed = false
    } else if (ev.type === 'user/message') {
      const data = ev.data
      if (data && data.source && data.source.kind === 'user') {
        const text = extractText(data.content)
        if (text) {
          user = text
          assistant = ''
          completed = false
        }
      }
    } else if (ev.type === 'assistant/message') {
      const text = extractText(ev.data?.message?.content)
      if (text) assistant = text
    } else if (ev.type === 'turn/end') {
      completed = ev.data?.reason?.kind === 'completed'
    }
  }
  return { user, assistant, completed }
}

/**
 * The most recent completed human/assistant exchanges in a session log
 * (oldest → newest, at most `maxTurns`). A turn only counts once it ends as
 * `completed` with both a real human prompt and assistant text; interrupted
 * or still-running turns are ignored. Used to seed multi-round context after
 * a restart or when opening a past session.
 */
export function pickRecentExchanges(events, maxTurns = 5) {
  const limit = Math.max(1, Math.min(5, Math.round(Number(maxTurns) || 5)))
  const list = []
  let user = ''
  let assistant = ''
  let hasHuman = false
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || typeof ev.type !== 'string') continue
    if (ev.type === 'turn/start') {
      user = ''
      assistant = ''
      hasHuman = false
    } else if (ev.type === 'user/message') {
      const data = ev.data
      if (data && data.source && data.source.kind === 'user') {
        const text = extractText(data.content)
        if (text) {
          user = text
          assistant = ''
          hasHuman = true
        }
      }
    } else if (ev.type === 'assistant/message') {
      const text = extractText(ev.data?.message?.content)
      if (text) assistant = text
    } else if (ev.type === 'turn/end') {
      if (ev.data?.reason?.kind === 'completed' && hasHuman && user && assistant) {
        list.push({ user, assistant })
        if (list.length > limit) list.shift()
      }
      user = ''
      assistant = ''
      hasHuman = false
    }
  }
  return list
}

/**
 * The last model selection recorded in a session log: `model/selection`
 * events and per-request `request/header` configs both name provider + model.
 * Used to follow the model the conversation itself is using.
 */
export function pickSessionModel(events) {
  let model = null
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || typeof ev.type !== 'string') continue
    if (ev.type === 'model/selection') {
      const d = ev.data
      if (d && typeof d.provider === 'string' && d.provider && typeof d.model === 'string' && d.model) {
        model = { provider: d.provider, model: d.model }
      }
    } else if (ev.type === 'request/header') {
      const c = ev.data?.header?.config
      if (c && typeof c.provider === 'string' && c.provider && typeof c.model === 'string' && c.model) {
        model = { provider: c.provider, model: c.model }
      }
    }
  }
  return model
}

/** Clamp a user-supplied context-round count to the supported 1–5 range. */
export function clampContextTurns(value, fallback = 1) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : fallback
}

export const name = 'composer-autocomplete'
export const inject = ['llm', 'webServer']

export function apply(ctx, rawConfig = {}) {
  const cfg = { ...DEFAULTS, ...(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}) }
  const maxSuggestionChars = Math.max(10, Math.min(400, Number(cfg.maxSuggestionChars) || DEFAULTS.maxSuggestionChars))
  const maxOutputTokens = Math.max(16, Math.min(1024, Number(cfg.maxOutputTokens) || DEFAULTS.maxOutputTokens))
  const timeoutMs = Math.max(100, Math.min(120000, Number(cfg.timeoutMs) || DEFAULTS.timeoutMs))
  const maxInputChars = Math.max(400, Math.min(20000, Number(cfg.maxInputChars) || DEFAULTS.maxInputChars))
  const presenceTtlMs = DEFAULTS.presenceTtlMs
  // How many recent completed exchanges are included in each prediction.
  // 1–5; the Client mirrors this preference from its settings UI (`turns=`).
  let contextTurns = clampContextTurns(cfg.contextTurns, 1)

  let disposed = false
  let enabled = false
  // User preference (default ON): the first time a composer is seen for a
  // session in this Host lifetime (opening/switching to any conversation,
  // including after a restart), hydrate its latest completed exchange and
  // predict once. Turning it OFF leaves only the per-completed-turn trigger.
  // The Client sends the authoritative value with each poll (`onOpen=1|0`), so
  // a stale Host default can never fire history prediction for a user who
  // turned the option off; `/state` may also carry it.
  let predictOnOpen = true
  let idSeq = 0
  /** @type {Map<string, {exchanges:Array<{user:string,assistant:string}>,currentUser:string,currentAssistant:string,lastEvent:string,lastEventAt:number,completed:boolean,initialized:boolean,historyLoading:boolean,epoch:number,sessionModel:null|{provider:string,model:string},resolved:null|{provider:string,model:string,source:string},suggestion:null|{id:number,text:string,createdAt:number},status:'idle'|'generating'|'ready'|'error',error:string|null,token:null|symbol,abort:null|AbortController,timer:any,key:string,triedKey:string}>} */
  const states = new Map()
  const presence = new Map()

  const log = (...args) => { try { (ctx.logger?.info ?? ctx.logger?.debug ?? (() => {})).apply(ctx.logger ?? console, '[composer-autocomplete]', ...args) } catch { /* ignore */ } }
  const warn = (...args) => { try { (ctx.logger?.warn ?? console.warn).apply(ctx.logger ?? console, '[composer-autocomplete]', ...args) } catch { /* ignore */ } }

  function sessionIdOf(session) {
    return session?.id ?? session?.header?.id ?? null
  }

  function newState() {
    return {
      // exchanges: completed human/assistant pairs, oldest → newest (max 5).
      // The in-progress turn lives in currentUser/currentAssistant and only
      // enters `exchanges` when it ends as `completed`.
      exchanges: [], currentUser: '', currentAssistant: '',
      lastEvent: '', lastEventAt: 0,
      // completed: the last turn ended as `completed`; only then may we predict.
      // initialized: either live events or a log read now own this session's
      //   transcript, so GET polling never re-reads history for it.
      // epoch: bumped by every live event; a history read that raced with a
      //   new turn is discarded instead of overwriting live state.
      completed: false, initialized: false, historyLoading: false, epoch: 0,
      sessionModel: null, resolved: null,
      suggestion: null, status: 'idle', error: null,
      token: null, abort: null, timer: null, key: '', triedKey: '',
    }
  }

  function stateOf(sid) {
    let st = states.get(sid)
    if (!st) {
      if (states.size >= 256) {
        for (const [key, old] of states) {
          if (key !== sid && old.status !== 'generating') { states.delete(key); break }
        }
      }
      st = newState()
      states.set(sid, st)
    }
    return st
  }

  function isPresent(sid) {
    const at = presence.get(sid)
    return typeof at === 'number' && Date.now() - at < presenceTtlMs
  }

  function cancelPending(st) {
    if (st.timer) { clearTimeout(st.timer); st.timer = null }
    if (st.abort) { try { st.abort.abort() } catch { /* ignore */ } st.abort = null }
    st.token = null
    if (st.status === 'generating') st.status = 'idle'
  }

  function clearAll() {
    for (const st of states.values()) {
      cancelPending(st)
      st.suggestion = null
      st.status = 'idle'
      st.error = null
      st.key = ''
      st.triedKey = ''
      st.resolved = null
    }
  }

  function buildPredictionInput(st) {
    const all = Array.isArray(st.exchanges) ? st.exchanges : []
    const keep = clampContextTurns(contextTurns, 1)
    const picked = all.slice(-keep)
    if (!picked.length) return ''
    const latest = picked[picked.length - 1]
    const older = picked.slice(0, -1)
    // Reserve room for labels and instructions; keep the latest human prompt
    // intact first (up to 35% of the budget), then give the rest to its reply
    // and to older rounds. The transcript never exceeds maxInputChars, so
    // choosing more rounds does not mean unbounded input cost.
    const overhead = 260
    const usable = Math.max(400, maxInputChars - overhead)
    const latestUserLimit = Math.max(160, Math.min(1400, Math.floor(usable * 0.35)))
    const latestUser = tailChars(latest.user, latestUserLimit)
    const olderReserve = older.length ? Math.floor(usable * 0.2) : 0
    const latestAssistantLimit = Math.max(160, usable - Array.from(latestUser).length - olderReserve)
    const latestAssistant = tailChars(latest.assistant, latestAssistantLimit)
    const usedByLatest = Array.from(latestUser).length + Array.from(latestAssistant).length
    const remaining = Math.max(0, usable - usedByLatest)
    const olderIncluded = []
    if (older.length && remaining >= 60 * older.length) {
      const share = Math.floor(remaining / older.length)
      for (const ex of older) {
        const uLimit = Math.max(30, Math.floor(share * 0.4))
        const user = tailChars(ex.user, uLimit)
        const aLimit = Math.max(20, share - Array.from(user).length - 4)
        const assistant = tailChars(ex.assistant, aLimit)
        olderIncluded.push({ user, assistant })
      }
    }
    const parts = []
    if (olderIncluded.length) {
      parts.push(`【更早的对话（前 ${olderIncluded.length} 轮，过长时只保留末尾）】`)
      for (const ex of olderIncluded) {
        parts.push(`用户：${ex.user}`)
        parts.push(`助手：${ex.assistant}`)
        parts.push('')
      }
    }
    parts.push('【最近一轮对话】')
    parts.push(`用户：${latestUser}`)
    parts.push(`助手：${latestAssistant}`)
    parts.push('')
    parts.push('请预测用户（也就是最后提问的一方）接下来最可能输入的一句话：')
    return parts.join('\n')
  }

  function keyFor(st) {
    const keep = clampContextTurns(contextTurns, 1)
    const picked = (Array.isArray(st.exchanges) ? st.exchanges : []).slice(-keep)
    return String(keep) + '\u0000' + picked.map((ex) => ex.user + '\u0001' + ex.assistant).join('\u0002')
  }

  /**
   * Read one session's event log without making it live. Prefers the already
   * live session (cheap in-memory snapshot); falls back to the session query
   * service for sessions that are only persisted (the usual case after a
   * restart). Returns null when neither service is available.
   */
  async function readSessionEvents(sid) {
    const lookup = (serviceName) => {
      try {
        if (typeof ctx.get === 'function') return ctx.get(serviceName)
        return ctx[serviceName]
      } catch { return undefined }
    }
    const sessions = lookup('sessions')
    const live = sessions && typeof sessions.get === 'function' ? sessions.get(sid) : undefined
    if (live && typeof live.readEvents === 'function') {
      const events = await live.readEvents()
      return Array.isArray(events) ? events : []
    }
    const query = lookup('sessionQuery')
    if (query && typeof query.readSession === 'function') {
      const snapshot = await query.readSession(sid)
      return snapshot && Array.isArray(snapshot.events) ? snapshot.events : []
    }
    return null
  }

  /**
   * Hydrate a session's latest exchange from its log the first time its
   * composer is seen by this Host instance, then predict for it.
   */
  function ensureHistory(sid, st) {
    if (st.initialized || st.historyLoading || disposed) return
    st.historyLoading = true
    const epoch = st.epoch
    Promise.resolve()
      .then(() => readSessionEvents(sid))
      .then((events) => {
        if (disposed || st.epoch !== epoch) return
        st.initialized = true
        if (events) {
          const hx = pickLastExchange(events)
          const recent = pickRecentExchanges(events, 5)
          st.exchanges = recent
          st.currentUser = ''
          st.currentAssistant = ''
          st.completed = Boolean(hx.completed && recent.length)
          const recordedModel = pickSessionModel(events)
          if (recordedModel) st.sessionModel = recordedModel
          if (recent.length) {
            st.lastEvent = 'history'
            st.lastEventAt = Date.now()
          }
        }
        maybeGenerate(sid, st)
      })
      .catch((err) => {
        if (disposed || st.epoch !== epoch) return
        st.initialized = true
        warn('history read failed', { sessionId: sid, error: String(err?.message || err) })
      })
      .finally(() => { st.historyLoading = false })
  }

  // ---- helper-model resolution -------------------------------------------------

  const isAutoValue = (value) => {
    const s = String(value ?? '').trim().toLowerCase()
    return s === '' || s === 'auto'
  }

  // Model catalog from the Host's own LLM service. Cached briefly so opening
  // several sessions in a row does not re-list every provider each time.
  let catalogCache = { at: 0, items: [] }
  function boundedCall(promise, ms = 1500) {
    let timer
    return Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('catalog lookup timed out')), ms) }),
    ]).finally(() => clearTimeout(timer))
  }
  async function loadModelCatalog() {
    const ttl = catalogCache.items.length ? 60000 : 15000
    if (catalogCache.at && Date.now() - catalogCache.at < ttl) return catalogCache.items
    const items = []
    const llm = ctx.llm
    if (llm && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function') {
      let providers = []
      try { providers = await boundedCall(llm.listProviders()) } catch { providers = [] }
      for (const prov of Array.isArray(providers) ? providers : []) {
        if (!prov || typeof prov.id !== 'string' || !prov.id) continue
        try {
          const models = await boundedCall(llm.listModels(prov.id))
          for (const m of Array.isArray(models) ? models : []) {
            if (m && typeof m.id === 'string' && m.id) items.push({ provider: prov.id, id: m.id, name: String(m.name || m.id) })
          }
        } catch { /* this provider's catalog is unavailable; skip it */ }
      }
    }
    catalogCache = { at: Date.now(), items }
    return items
  }

  // Heuristic for the automatic fallback: prefer light chat models, avoid
  // non-text models (embeddings, speech, image generators, rerankers, ...).
  function catalogScore(item) {
    const text = (item.id + ' ' + item.name).toLowerCase()
    let score = 0
    if (/(embed|rerank|moderation|whisper|tts|speech|audio|realtime|image|video|dall|flux|sora|imagen)/.test(text)) return -1000
    if (/(flash|mini|lite|light|small|haiku|nano|turbo|instant|fast)/.test(text)) score += 30
    if (/(^|[^a-z])chat([^a-z]|$)/.test(text)) score += 12
    if (/(reason|thinking|pro\b|opus|max\b|ultra)/.test(text)) score -= 12
    if (item.provider === 'deepseek-account') score += 4
    return score
  }

  /**
   * Ordered helper-model candidates for one session:
   *   1. an explicit configured provider/model pair (if both are not 'auto');
   *   2. the model this session is actually using (tracked from live
   *      `model/selection` / `request/header` events or read from its log);
   *   3. cheap chat-like models from the Host's catalog, respecting any
   *      half-explicit provider/model constraint.
   * Each candidate is tried in order until one returns text.
   */
  async function resolveCandidates(st) {
    const autoP = isAutoValue(cfg.provider)
    const autoM = isAutoValue(cfg.model)
    const explicit = !autoP && !autoM
    const out = []
    const seen = new Set()
    const add = (provider, model, source) => {
      if (!provider || !model || out.length >= 4) return
      const k = provider + '\u0000' + model
      if (seen.has(k)) return
      seen.add(k)
      out.push({ provider, model, source })
    }
    if (explicit) add(cfg.provider, cfg.model, 'config')
    const sm = st.sessionModel
    if (sm) {
      const fits = (autoP || sm.provider === cfg.provider) && (autoM || sm.model === cfg.model)
      if (fits || explicit) add(sm.provider, sm.model, 'session')
    }
    const catalog = await loadModelCatalog()
    const ranked = catalog
      .filter((m) => (autoP || m.provider === cfg.provider) && (autoM || m.id === cfg.model))
      .filter((m) => catalogScore(m) > -1000)
      .sort((a, b) => catalogScore(b) - catalogScore(a))
    for (const m of ranked) add(m.provider, m.id, 'catalog')
    if (!out.length && sm) add(sm.provider, sm.model, 'session')
    return out
  }

  function describeError(err) {
    const failure = err && typeof err === 'object' ? (err.failure || {}) : {}
    const code = String(err?.code || failure.code || '').trim()
    const message = String(err?.message || failure.message || err || 'unknown error')
    return { code, message, text: code && !message.includes(code) ? code + ': ' + message : message }
  }

  async function generate(st, sid) {
    const token = Symbol('prediction')
    const key = keyFor(st)
    st.token = token
    st.key = key
    // One attempt per exchange. A failed or empty attempt stays settled until
    // the exchange changes (new turn/end), the user re-enables the toggle, or
    // the session is dismissed/reopened with fresh live state — polling GETs
    // must never turn into an unbounded retry loop.
    st.triedKey = key
    st.status = 'generating'
    st.error = null
    st.suggestion = null
    st.resolved = null

    const controller = new AbortController()
    st.abort = controller
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; try { controller.abort() } catch { /* ignore */ } }, timeoutMs)
    st.timer = timer
    const signal = controller.signal
    const isCurrent = () => !disposed && st.token === token
    const failures = []
    let succeeded = false
    let completedEmpty = false

    try {
      const input = buildPredictionInput(st)
      if (!ctx.llm || typeof ctx.llm.prepareCall !== 'function') {
        const e = new Error('LLM service is unavailable')
        e.code = 'LLM_UNAVAILABLE'
        throw e
      }
      const candidates = await resolveCandidates(st)
      if (!candidates.length) {
        const e = new Error('no usable model found; configure provider/model in cordis.patch.yml')
        e.code = 'NO_MODEL'
        throw e
      }
      for (const cand of candidates) {
        if (!isCurrent()) return
        if (timedOut || signal.aborted) break
        try {
          const call = await ctx.llm.prepareCall(
            { provider: cand.provider, model: cand.model, maxTokens: maxOutputTokens },
            signal,
            (controls, model) => {
              const effort = model?.reasoning?.efforts?.[0]?.id
              return effort === undefined ? controls : { ...controls, reasoningEffort: effort }
            },
          )
          const options = {
            ...call.config,
            messages: [{ role: 'user', content: [{ type: 'text', text: input }] }],
            system: SYSTEM_PROMPT,
            signal,
          }
          let raw = ''
          let finish = null
          for await (const chunk of call.stream(options)) {
            if (!isCurrent()) return
            if (chunk?.type === 'text-delta') raw += chunk.text || ''
            else if (chunk?.type === 'finish') finish = chunk.reason
          }
          if (!isCurrent()) return
          if (finish && typeof finish === 'object' && finish.kind !== 'stop' && finish.kind !== 'max-tokens') {
            const failure = finish.failure || {}
            const e = new Error(failure.message || `helper call ended with ${finish.kind}`)
            e.code = failure.code || finish.kind
            throw e
          }
          if (timedOut) {
            const e = new Error(`prediction timed out after ${timeoutMs} ms`)
            e.code = 'TIMEOUT'
            throw e
          }
          const text = cleanSuggestion(raw, maxSuggestionChars)
          if (!text) {
            completedEmpty = true
            log('empty suggestion from candidate', { sessionId: sid, provider: cand.provider, model: cand.model, source: cand.source })
            continue
          }
          succeeded = true
          st.token = null
          st.resolved = { provider: cand.provider, model: cand.model, source: cand.source }
          st.suggestion = { id: ++idSeq, text, createdAt: Date.now() }
          st.status = 'ready'
          st.error = null
          log('suggestion ready', { sessionId: sid, chars: Array.from(text).length, provider: cand.provider, model: cand.model, source: cand.source })
          break
        } catch (err) {
          if (!isCurrent()) return
          if (signal.aborted && !timedOut) {
            st.token = null
            st.status = 'idle'
            st.suggestion = null
            return
          }
          if (timedOut) {
            failures.push({ cand, code: 'TIMEOUT', text: `timed out after ${timeoutMs} ms` })
            break
          }
          const info = describeError(err)
          failures.push({ cand, ...info })
          warn('helper candidate failed', { sessionId: sid, provider: cand.provider, model: cand.model, error: info.text })
          continue
        }
      }
      if (!isCurrent()) return
      if (succeeded) return
      st.token = null
      if (completedEmpty) {
        // A model answered normally but chose to say nothing (the prompt asks
        // for an empty string when there is no useful prediction).
        st.status = 'idle'
        st.error = null
        log('empty suggestion; nothing to show', { sessionId: sid })
        return
      }
      if (failures.length) {
        const tried = failures.map((f) => `${f.cand.provider}/${f.cand.model}`).join(', ')
        st.status = 'error'
        st.error = `${failures[0].text} (tried ${tried})`
        warn('prediction failed', { sessionId: sid, error: st.error })
        return
      }
      st.status = 'idle'
    } catch (err) {
      if (!isCurrent()) return
      st.token = null
      if (signal.aborted && !timedOut) {
        // Cancelled because of turn/toggle/session state change; stay quiet.
        st.status = 'idle'
        st.suggestion = null
        return
      }
      st.status = 'error'
      st.error = timedOut ? `timed out after ${timeoutMs} ms` : describeError(err).text
      warn('prediction failed', { sessionId: sid, error: st.error })
    } finally {
      clearTimeout(timer)
      if (st.timer === timer) st.timer = null
      if (st.abort === controller) st.abort = null
    }
  }

  function maybeGenerate(sid, st) {
    if (disposed || !enabled || !isPresent(sid)) return
    if (!st.completed) return
    const latest = Array.isArray(st.exchanges) ? st.exchanges[st.exchanges.length - 1] : null
    if (!latest || !latest.user.trim() || !latest.assistant.trim()) return
    const key = keyFor(st)
    if (st.status === 'generating') return
    if (st.triedKey === key) return
    void generate(st, sid)
  }

  function onSessionEvent(session, event) {
    if (disposed || !event || typeof event.type !== 'string') return
    const sid = sessionIdOf(session)
    if (!sid) return
    const st = stateOf(sid)
    st.initialized = true
    st.epoch += 1
    st.lastEvent = event.type
    st.lastEventAt = Date.now()
    // Follow the model this conversation itself is using. Both the durable
    // selection event and each request header name a concrete provider/model.
    if (event.type === 'model/selection') {
      const d = event.data
      if (d && typeof d.provider === 'string' && d.provider && typeof d.model === 'string' && d.model) {
        st.sessionModel = { provider: d.provider, model: d.model }
      }
    } else if (event.type === 'request/header') {
      const c = event.data?.header?.config
      if (c && typeof c.provider === 'string' && c.provider && typeof c.model === 'string' && c.model) {
        st.sessionModel = { provider: c.provider, model: c.model }
      }
    }

    switch (event.type) {
      case 'turn/start': {
        cancelPending(st)
        st.currentUser = ''
        st.currentAssistant = ''
        st.suggestion = null
        st.error = null
        st.status = 'idle'
        st.key = ''
        st.triedKey = ''
        st.completed = false
        break
      }
      case 'user/message': {
        const data = event.data
        if (data && data.source && data.source.kind === 'user') {
          const text = extractText(data.content)
          if (text) {
            st.currentUser = text
            st.currentAssistant = ''
            st.completed = false
          }
        }
        break
      }
      case 'assistant/message': {
        const text = extractText(event.data?.message?.content)
        if (text) st.currentAssistant = text
        break
      }
      case 'turn/end': {
        if (event.data?.reason?.kind === 'completed' && st.currentUser && st.currentAssistant) {
          st.exchanges.push({ user: st.currentUser, assistant: st.currentAssistant })
          while (st.exchanges.length > 5) st.exchanges.shift()
          st.completed = true
        } else {
          st.completed = false
        }
        st.currentUser = ''
        st.currentAssistant = ''
        if (st.completed) maybeGenerate(sid, st)
        break
      }
      default:
        break
    }
  }

  // ---- same-origin routes used by the Client half ----------------------------

  function applyContextTurns(next) {
    const n = clampContextTurns(next, contextTurns)
    if (n === contextTurns) return false
    contextTurns = n
    // Existing suggestions were built from a different depth: drop them and
    // allow the next poll/turn to predict again with the new context size.
    clearAll()
    log('context turns changed', { contextTurns })
    return true
  }

  function registerRoutes() {
    const disposers = []
    const webServer = ctx.webServer ?? (typeof ctx.get === 'function' ? ctx.get('webServer') : null)
    if (!webServer || typeof webServer.register !== 'function') {
      warn('webServer service is unavailable; HTTP routes were not registered')
      return disposers
    }
    const route = (method, path, fn) => {
      disposers.push(webServer.register({
        kind: 'exact',
        path,
        async handler(req, res) {
          try {
            if (String(req.method || '').toUpperCase() !== method) {
              sendJson(res, 405, { ok: false, error: 'method not allowed' })
              return
            }
            await fn(req, res)
          } catch (e) {
            sendJson(res, 500, { ok: false, error: String(e?.message || e) })
          }
        },
      }))
    }

    route('GET', '/composer-autocomplete/suggestion', async (req, res) => {
      const url = new URL(req.url || '/', 'http://localhost')
      const sid = url.searchParams.get('sessionId') || ''
      if (!sid) { sendJson(res, 400, { ok: false, error: 'sessionId is required' }); return }
      let st = states.get(sid)
      if (enabled) {
        presence.set(sid, Date.now())
        const turnsParam = url.searchParams.get('turns')
        if (turnsParam !== null) {
          const parsedTurns = Number(turnsParam)
          if (Number.isInteger(parsedTurns) && parsedTurns >= 1 && parsedTurns <= 5) applyContextTurns(parsedTurns)
        }
        const openParam = url.searchParams.get('onOpen')
        const allowOpenPredict = openParam === null ? predictOnOpen : openParam !== '0'
        if (!st && allowOpenPredict) st = stateOf(sid)
        if (st) {
          if (!st.initialized) {
            // A composer is open on this session right now: if this Host has
            // not seen its events yet, read the log once and predict from it.
            if (allowOpenPredict) ensureHistory(sid, st)
          } else {
            // Safe even when opening a session should not predict: triedKey
            // dedupes, so this only regenerates after reset (e.g. depth change).
            maybeGenerate(sid, st)
          }
        }
      }
      sendJson(res, 200, {
        ok: true,
        enabled,
        status: st?.status || 'idle',
        suggestion: st?.suggestion || null,
        error: st?.error || null,
        contextTurns,
      })
    })

    route('POST', '/composer-autocomplete/state', async (req, res) => {
      const body = await readJsonBody(req)
      if (typeof body?.enabled !== 'boolean') { sendJson(res, 400, { ok: false, error: 'enabled must be a boolean' }); return }
      let nextTurns = null
      if (body.contextTurns !== undefined) {
        if (!Number.isInteger(body.contextTurns) || body.contextTurns < 1 || body.contextTurns > 5) {
          sendJson(res, 400, { ok: false, error: 'contextTurns must be an integer from 1 to 5' })
          return
        }
        nextTurns = body.contextTurns
      }
      const next = body.enabled
      if (!next && enabled) clearAll()
      enabled = next
      if (typeof body.predictOnOpen === 'boolean') predictOnOpen = body.predictOnOpen
      if (nextTurns !== null) applyContextTurns(nextTurns)
      log(enabled ? 'enabled by client' : 'disabled by client')
      sendJson(res, 200, { ok: true, enabled, predictOnOpen, contextTurns })
    })

    route('POST', '/composer-autocomplete/dismiss', async (req, res) => {
      const body = await readJsonBody(req)
      const sid = typeof body?.sessionId === 'string' ? body.sessionId : ''
      if (!sid) { sendJson(res, 400, { ok: false, error: 'sessionId is required' }); return }
      const st = states.get(sid)
      if (st && st.status !== 'generating') {
        if (st.suggestion) {
          if (body.id === undefined || body.id === null || body.id === st.suggestion.id) {
            st.suggestion = null
            st.status = 'idle'
            st.error = null
            st.resolved = null
            st.key = ''
            // Keep triedKey: the dismissed exchange must not be re-predicted by
            // the next poll. A new turn/start clears it.
          }
        } else if (st.status === 'error') {
          // Esc on the inline error hint clears it until the next turn/toggle.
          st.status = 'idle'
          st.error = null
        }
      }
      sendJson(res, 200, { ok: true })
    })

    route('GET', '/composer-autocomplete/status', async (_req, res) => {
      const now = Date.now()
      const present = []
      for (const [sid, at] of presence) if (now - at < presenceTtlMs) present.push(sid)
      const sessions = []
      for (const [sid, st] of states) {
        sessions.push({
          sessionId: sid, status: st.status, hasSuggestion: Boolean(st.suggestion),
          suggestionChars: st.suggestion ? Array.from(st.suggestion.text).length : 0,
          error: st.error, lastEvent: st.lastEvent, lastEventAt: st.lastEventAt,
          initialized: st.initialized, completed: st.completed,
          exchanges: Array.isArray(st.exchanges) ? st.exchanges.length : 0,
          sessionModel: st.sessionModel || null, resolved: st.resolved || null,
          present: present.includes(sid),
        })
      }
      sendJson(res, 200, { ok: true, enabled, predictOnOpen, contextTurns, config: { provider: cfg.provider, model: cfg.model, maxOutputTokens, maxSuggestionChars, maxInputChars, contextTurns, timeoutMs }, present, sessions })
    })

    return disposers
  }

  const disposers = []
  const offEvent = typeof ctx.on === 'function' ? ctx.on('session/event', onSessionEvent) : null
  if (typeof offEvent === 'function') disposers.push(offEvent)
  for (const d of registerRoutes()) if (typeof d === 'function') disposers.push(d)

  return () => {
    disposed = true
    for (const st of states.values()) cancelPending(st)
    for (const d of disposers) { try { if (typeof d === 'function') d() } catch { /* ignore */ } }
    states.clear()
    presence.clear()
  }
}
