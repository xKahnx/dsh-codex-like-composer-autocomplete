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
  provider: 'deepseek-account',
  model: 'deepseek-flash',
  maxOutputTokens: 320,
  maxSuggestionChars: 120,
  maxInputChars: 3600,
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

export const name = 'composer-autocomplete'
export const inject = ['llm', 'webServer']

export function apply(ctx, rawConfig = {}) {
  const cfg = { ...DEFAULTS, ...(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}) }
  const maxSuggestionChars = Math.max(10, Math.min(400, Number(cfg.maxSuggestionChars) || DEFAULTS.maxSuggestionChars))
  const maxOutputTokens = Math.max(16, Math.min(1024, Number(cfg.maxOutputTokens) || DEFAULTS.maxOutputTokens))
  const timeoutMs = Math.max(100, Math.min(120000, Number(cfg.timeoutMs) || DEFAULTS.timeoutMs))
  const maxInputChars = Math.max(400, Math.min(20000, Number(cfg.maxInputChars) || DEFAULTS.maxInputChars))
  const presenceTtlMs = DEFAULTS.presenceTtlMs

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
  /** @type {Map<string, {lastUser:string,lastAssistant:string,lastEvent:string,lastEventAt:number,completed:boolean,initialized:boolean,historyLoading:boolean,epoch:number,suggestion:null|{id:number,text:string,createdAt:number},status:'idle'|'generating'|'ready'|'error',error:string|null,token:null|symbol,abort:null|AbortController,timer:any,key:string,triedKey:string}>} */
  const states = new Map()
  const presence = new Map()

  const log = (...args) => { try { (ctx.logger?.info ?? ctx.logger?.debug ?? (() => {})).apply(ctx.logger ?? console, '[composer-autocomplete]', ...args) } catch { /* ignore */ } }
  const warn = (...args) => { try { (ctx.logger?.warn ?? console.warn).apply(ctx.logger ?? console, '[composer-autocomplete]', ...args) } catch { /* ignore */ } }

  function sessionIdOf(session) {
    return session?.id ?? session?.header?.id ?? null
  }

  function newState() {
    return {
      lastUser: '', lastAssistant: '', lastEvent: '', lastEventAt: 0,
      // completed: the last turn ended as `completed`; only then may we predict.
      // initialized: either live events or a log read now own this session's
      //   transcript, so GET polling never re-reads history for it.
      // epoch: bumped by every live event; a history read that raced with a
      //   new turn is discarded instead of overwriting live state.
      completed: false, initialized: false, historyLoading: false, epoch: 0,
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
    }
  }

  function buildPredictionInput(st) {
    const userLimit = Math.max(200, Math.floor(maxInputChars * 0.4))
    const assistantLimit = Math.max(300, maxInputChars - userLimit - 120)
    const userText = tailChars(st.lastUser, userLimit)
    const assistantText = tailChars(st.lastAssistant, assistantLimit)
    return `【用户刚才说】\n${userText}\n\n【助手刚才回复】\n${assistantText}\n\n请预测用户接下来最可能输入的一句话：`
  }

  function keyFor(st) {
    return st.lastUser + '\u0000' + st.lastAssistant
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
          st.lastUser = hx.user
          st.lastAssistant = hx.assistant
          st.completed = hx.completed
          if (hx.user || hx.assistant) {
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

  async function generate(st, sid) {
    const token = Symbol('prediction')
    const key = keyFor(st)
    st.token = token
    st.key = key
    // One attempt per exchange. A failed or empty attempt stays failed until
    // the exchange changes (new turn/end), the user re-enables the toggle, or
    // the session is dismissed/reopened with fresh live state — polling GETs
    // must never turn into an unbounded retry loop.
    st.triedKey = key
    st.status = 'generating'
    st.error = null
    st.suggestion = null

    const controller = new AbortController()
    st.abort = controller
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; try { controller.abort() } catch { /* ignore */ } }, timeoutMs)
    st.timer = timer
    const signal = controller.signal
    const isCurrent = () => !disposed && st.token === token

    try {
      const input = buildPredictionInput(st)
      if (!ctx.llm || typeof ctx.llm.prepareCall !== 'function') throw new Error('LLM service is unavailable')
      const call = await ctx.llm.prepareCall(
        { provider: cfg.provider, model: cfg.model, maxTokens: maxOutputTokens },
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
        if (chunk?.type === 'text-delta') raw += chunk.text || ''
        else if (chunk?.type === 'finish') finish = chunk.reason
      }
      clearTimeout(timer)
      if (st.timer === timer) st.timer = null
      if (st.abort === controller) st.abort = null
      if (!isCurrent()) return
      if (finish && typeof finish === 'object' && finish.kind !== 'stop' && finish.kind !== 'max-tokens') {
        const failure = finish.failure || {}
        throw new Error(failure.message || `helper call ended with ${finish.kind}`)
      }
      if (timedOut) throw new Error(`prediction timed out after ${timeoutMs} ms`)
      const text = cleanSuggestion(raw, maxSuggestionChars)
      st.token = null
      if (!text) {
        st.status = 'idle'
        st.error = null
        log('empty suggestion; nothing to show', { sessionId: sid })
        return
      }
      st.suggestion = { id: ++idSeq, text, createdAt: Date.now() }
      st.status = 'ready'
      log('suggestion ready', { sessionId: sid, chars: Array.from(text).length })
    } catch (err) {
      clearTimeout(timer)
      if (st.timer === timer) st.timer = null
      if (st.abort === controller) st.abort = null
      if (!isCurrent()) return
      st.token = null
      if (controller.signal.aborted && !timedOut) {
        // Cancelled because of turn/toggle/session state change; stay quiet.
        st.status = 'idle'
        st.suggestion = null
        return
      }
      st.status = 'error'
      st.error = timedOut ? `timed out after ${timeoutMs} ms` : String(err?.message || err)
      warn('prediction failed', { sessionId: sid, error: st.error })
    }
  }

  function maybeGenerate(sid, st) {
    if (disposed || !enabled || !isPresent(sid)) return
    if (!st.completed) return
    if (!st.lastUser.trim() || !st.lastAssistant.trim()) return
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

    switch (event.type) {
      case 'turn/start': {
        cancelPending(st)
        st.lastUser = ''
        st.lastAssistant = ''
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
            st.lastUser = text
            st.lastAssistant = ''
            st.completed = false
          }
        }
        break
      }
      case 'assistant/message': {
        const text = extractText(event.data?.message?.content)
        if (text) st.lastAssistant = text
        break
      }
      case 'turn/end': {
        st.completed = event.data?.reason?.kind === 'completed'
        if (st.completed) maybeGenerate(sid, st)
        break
      }
      default:
        break
    }
  }

  // ---- same-origin routes used by the Client half ----------------------------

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
        const openParam = url.searchParams.get('onOpen')
        const allowOpenPredict = openParam === null ? predictOnOpen : openParam !== '0'
        if (allowOpenPredict) {
          if (!st) st = stateOf(sid)
          // A composer is open on this session right now: if this Host has not
          // seen its events yet, read the log once and predict from it.
          if (!st.initialized) ensureHistory(sid, st)
          else maybeGenerate(sid, st)
        }
      }
      sendJson(res, 200, {
        ok: true,
        enabled,
        status: st?.status || 'idle',
        suggestion: st?.suggestion || null,
        error: st?.error || null,
      })
    })

    route('POST', '/composer-autocomplete/state', async (req, res) => {
      const body = await readJsonBody(req)
      if (typeof body?.enabled !== 'boolean') { sendJson(res, 400, { ok: false, error: 'enabled must be a boolean' }); return }
      const next = body.enabled
      if (!next && enabled) clearAll()
      enabled = next
      if (typeof body.predictOnOpen === 'boolean') predictOnOpen = body.predictOnOpen
      log(enabled ? 'enabled by client' : 'disabled by client')
      sendJson(res, 200, { ok: true, enabled, predictOnOpen })
    })

    route('POST', '/composer-autocomplete/dismiss', async (req, res) => {
      const body = await readJsonBody(req)
      const sid = typeof body?.sessionId === 'string' ? body.sessionId : ''
      if (!sid) { sendJson(res, 400, { ok: false, error: 'sessionId is required' }); return }
      const st = states.get(sid)
      if (st && st.status !== 'generating' && st.suggestion) {
        if (body.id === undefined || body.id === null || body.id === st.suggestion.id) {
          st.suggestion = null
          st.status = 'idle'
          st.error = null
          st.key = ''
          // Keep triedKey: the dismissed exchange must not be re-predicted by
          // the next poll. A new turn/start clears it.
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
          present: present.includes(sid),
        })
      }
      sendJson(res, 200, { ok: true, enabled, predictOnOpen, config: { provider: cfg.provider, model: cfg.model, maxOutputTokens, maxSuggestionChars, maxInputChars, timeoutMs }, present, sessions })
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
