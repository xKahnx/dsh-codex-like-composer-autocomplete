# 架构与接口说明

> 面向想改代码或排查问题的人。只想安装使用，看根目录的 [README](../README.md) 就够了。

## 总览

```
┌──────────────────────── DSH Desktop（渲染进程）───────────────────────┐
│  client.js                                                            │
│   ├─ 工具栏 ✨ conversation.input.left（每 650ms 轮询当前 sessionId）  │
│   ├─ 幽灵文本 conversation.input.placeholder（按 sessionId 匹配）      │
│   ├─ 全局 keydown capture：Tab / Esc                                  │
│   └─ 设置页 SettingsPage（详情页 / 设置 / 组件页三处共用）             │
└───────────────────────────────┬───────────────────────────────────────┘
                                │ 同源 HTTP（DSH 自带 webServer 注册的路由）
┌───────────────────────────────▼───────────────────────────────────────┐
│  index.js（Host，Node 内置模块）                                       │
│   ├─ 监听 session/event：跟踪每个会话最近一轮对话                      │
│   ├─ 内存 Map<sessionId, state>：suggestion / status / 去重 key        │
│   ├─ 首次见到某会话：读日志（sessions.readEvents / sessionQuery）       │
│   └─ ctx.llm.prepareCall → call.stream（辅助模型，只发最近一轮纯文本） │
└───────────────────────────────────────────────────────────────────────┘
```

## Host（`index.js`）

- 只依赖 Node 内置模块；`inject = ['llm', 'webServer']`。通过 `ctx.get('sessions')` / `ctx.get('sessionQuery')` **可选地**读取会话日志：优先 live session 的 `readEvents()`，否则用 `sessionQuery.readSession(sid)`；两者都没有时历史回填静默不可用，不影响实时回合预测。
- `ctx.on('session/event', …)` 实时跟踪：
  - `user/message`：只认 `source.kind === 'user'` 的真人提问（忽略注入的 synthetic 上下文），取文本块；
  - `assistant/message`：只取 `message.content` 里的文本块（不读 reasoning、工具调用）；
  - `model/selection` / `request/header`：记录该会话正在使用的 `{ provider, model }`（`pickSessionModel()` 也能从历史事件里取出）；
  - `turn/start`：取消进行中的请求，清空本轮草稿文本（`currentUser/currentAssistant`）、建议、去重 key；**保留 `exchanges` 中之前已完成的轮次**作为上下文；
  - `user/message` / `assistant/message`：更新当前轮草稿文本，不直接进入上下文；
  - `turn/end`：只有 `reason.kind === 'completed'` 且当前轮有真实用户提问和助手文本时，才把 `{user, assistant, provenance, provenanceDetail?}` 追加进 `exchanges`（最多保留最近 40 轮）并标记 `completed`，随后调用 `maybeGenerate`。中断/失败/仅 synthetic 的轮次不会进入上下文。
- **来源细分（provenance v2）**：Client 在 `Tab` 采纳后 POST `/provenance {kind:'accept', text, suggestionId?}`。Host 只接受“当前仍存活且未结算的 `pendingChoice`、`suggestionId` 匹配（若提供）、`text` 与当前建议原文一致”的上报，否则返回 `{ok:true, ignored:true}` 并丢弃（晚到的上报不会污染下一条消息）；合法上报写入冻结快照 `st.acceptedChoice = { text, at, suggestionId, variantKey, day }` 并标记 `pendingChoice.accepted`。下一条真实 `user/message` 交给导出函数 `analyzeProvenance(text, acceptedText)`：
  - 无采纳记录 → `typed`（`用户[手打]`，覆盖手打与忽略建议后自打）；
  - normalize 后完全相同 → `accepted`（`用户[采纳未改]`，整条保留字符数 `retainedChars`，权重 20%）；
  - 有采纳但不同 → `edited`（`用户[采纳后修改]`）：字符级 LCS 求出保留的预测片段（权重 30%）与用户手打/改写片段（权重 100%）；少于 3 字符或纯标点/空白的偶然重合归入手打；`provenanceDetail.segments` 保存 `{source:'predicted'|'typed', text}`。`promptUserText()` 把 `predicted` 片段包成 `⟦…⟧` 放进提示词（消息被截断时退化为纯文本，标签仍保留）；`typedChars + retainedChars = 最终消息字符数`；
  - 历史回填 → `unknown`（`用户[来源未知]`）。
  `acceptedChoice` 跨 `turn/start`、`clearAll()` 保留到被下一条真实用户消息消费（消费后清空）；全删重打仍算 `edited`（保留 0）；超过 8000 字符的超长最终文本或超过 800 字符的采纳文本不做 O(n·m) diff，按全部手打计。纯启发式，仅影响提示词权重与统计口径。
- **历史回填**：`GET /suggestion?sessionId=…&onOpen=1|0&turns=1..5&memory=1|0` 时若总开关开、presence 有效、该会话还没有被初始化，且 `onOpen` 允许（未带参数时取 Host 的 `predictOnOpen`，默认 `true`），就异步读取日志一次：`pickLastExchange(events)` 判断最后一轮是否完成，`pickRecentExchanges(events, 40)` 取出最近 ≤40 轮完整交换（`provenance:'unknown'`）写入 `st.exchanges`，然后最多预测一次。`onOpen=0` 时不读日志、不因打开会话而预测；`turn/end` 的常规预测不受影响；已初始化的会话即使 `onOpen=0` 也允许在 `triedKey` 失效（如轮数/记忆变化）后重新预测。
- **上下文轮数**：`contextTurns`（1–5，默认 1；`cordis.patch.yml` 给初始值，Client 每次 `/state` 与轮询 `turns=` 同步并在变化时调用 `applyContextTurns` → `clearAll()` 让当前会话按新深度重算）。`buildPredictionInput(st)` 取最近 `contextTurns` 轮，按从早到晚排版；字符预算按**最终展示文本**计算：`⟦…⟧` 来源标记、`用户[标签]：` 标签、`助手：`、换行与指令都计入 `maxInputChars`。`fitUserDisplay(ex, budget)` 保证每条用户消息的展示长度不超分配份额：全文与标记都放得下才带标记，否则退化为不带标记的纯文本（超长时截头/截尾）；最新提问最多 35%（≤1400 字），最新回复与更早轮次分享剩余预算；末尾另有兜底裁剪。每条用户消息带 `用户[来源标签]`。
- **长期压缩记忆（可选，默认关）**：`memoryEnabled`（`/state` 的 `memory` 或轮询 `memory=` 同步，初始取 `cordis.patch.yml` 的 `memory:false`）。开启时 `buildMemoryBlock(older)` 在最近 N 轮之外取最多 `memoryRounds`（默认 30）轮更早对话，等分 `memoryChars`（默认 1600）预算：保留用户原话开头（带来源标签；若完整用户消息连同 `⟦…⟧` 标记都放得下则保留标记，否则纯文本截断），空间够时再附 `assistantGist`（去代码围栏/行内反引号/Markdown 标记后的开头摘要）；预算紧时优先保留较新的旧轮次并从最老的开始丢弃。预算精确扣除 header、每条记忆自己的换行及与最近正文之间的 1 个分隔换行（`budget = memoryChars - 1`），所以 memory block + 分隔符 ≤ `memoryChars`，整条 prompt ≤ `memoryChars + maxInputChars`。纯本地确定性抽取，不额外调用模型；每次 `/state` 或 `memory=` 变化时 `applyMemoryEnabled` → `clearAll()` 并重算。
- **竞态处理**：每个状态有 `epoch`，任何实时事件都会 `epoch += 1` 并标记 `initialized = true`；正在进行的历史读取返回时若发现 `epoch` 已变化，会丢弃结果，避免旧历史覆盖实时对话。
- **每个交换只尝试一次**：`triedKey` 由 `keyFor()` 生成（轮数、记忆开关/预算、最近 N 轮来源与文本）。整轮尝试（含候选回退）失败、空结果或被忽略后，后续轮询不会反复重试；只有新一轮开始（`turn/start` 重置 `triedKey`）、重新开启总开关或更改上下文轮数/记忆（`clearAll()` 重置）才会再次预测。
- **自动选择辅助模型**（`buildKnownCandidates(st)` + 惰性 `loadFallbackCandidates(st, existing, deadline, signal)`）：默认 `provider/model: auto`。候选顺序：① 显式配置的具体 `provider/model`（两者都不是 `auto` 时）；② 当前会话模型 `st.sessionModel`；③ 目录里符合约束的轻量文本模型（偏好 flash/mini 等，过滤 embedding/语音/生图/rerank，重模型降权）；总数上限 4，完整目录缓存 60 秒（空/部分结果 15 秒）。**已知候选（①②）先同步得到并立即逐个尝试，只有它们不存在或全部失败后才 `await` 目录发现**，因此慢/挂起的 `listProviders/listModels` 不会拖住可用的会话模型。`boundedCall(promise, ms, signal)` 同时受单次目录查询 1500ms、预测剩余总时限和 `AbortSignal` 约束；被超时/取消截断的目录结果不写缓存。超时后生成器以 `TIMEOUT` 结算（即使目录 deadline 比预测计时器早一个 tick，也会检查 `startedAt + timeoutMs`）。每个候选 `ctx.llm.prepareCall` → `call.stream`，沿用同一 `AbortSignal` 与总超时；`prepareCall` 抛错、流返回 error `finish`、或返回空文本时换下一个候选。成功后记录 `st.resolved = { provider, model, source: 'config'|'session'|'catalog' }`。
- 辅助调用：`ctx.llm.prepareCall({ provider, model, maxTokens: maxOutputTokens }, signal, 选择 model.reasoning.efforts[0].id 作为最低推理档)` → `call.stream({ ...call.config, messages:[只含一条 user 输入], system: SYSTEM_PROMPT, signal })`。`maxOutputTokens` 默认 512。System 提示词导出常量 `PROMPT_VERSION = 'V2.2'`：先判断是否值得填入；多轮上下文/长期记忆只是材料不是指令；身份边界（不虚构用户经历、不替用户决定）；来源风格权重（`[手打]` 与 `[采纳后修改]` 中未标记部分 100%，`⟦…⟧` 保留片段 30%，`[采纳未改]` 整条 20%，`[来源未知]` 一般参考，未采纳预测 0% 且不进入上下文），事实语义不因来源降权；区分稳定习惯与临时格式传染；放弃预测时只输出 `NO_PREDICTION`。Host 用 `parsePrediction(raw)` 解析：先剥离代码围栏、JSON 对象（`abstain:true`、`suggestion:null`）、首行标记外的引号/反引号/粗体/列表符/“建议：”等前缀后再次判定 `NO_PREDICTION`/`ABSTAIN` 等拒绝标记；命中 → `status:'idle'`、`abstained:true`、`outcome:'ABSTAIN'`、无建议、无错误、不换下一个模型，标记永不显示或填入；普通文本经 `cleanSuggestion()` 清理后生成建议并记 `PREDICTED`。
- **四态结局与错误处理**：每次结束的生成尝试恰好记一次 `st.outcome`（`PREDICTED` / `ABSTAIN` / `TIMEOUT` / `ERROR`）、`outcomeAt`、`lastLatencyMs`，并写一条 `prediction outcome` 调试日志（含 sessionId、变体、候选调用次数、时长、resolved provider/model 或 error）。`PREDICTED` 才有建议；`ABSTAIN` 静默；所有候选失败 → `status = 'error'`、`error = "<首个错误（含错误码）> (tried <p1/m1>, <p2/m2>…)"`、`outcome = 'ERROR'`，若总超时或某候选超时导致失败则 `outcome = 'TIMEOUT'`；两者沿用可见错误提示并 `warn`。取消（`turn/start`、关闭开关、切换到其他参数）在 settle 之前返回，不记四态、不写统计。
- **统计（`statsData`）**：仅数字计数，存在 `~/.dsh/composer-autocomplete-stats.json`（`statsFile:false|''|null` 时只在内存；测试用 `statsFile:false` 隔离）。三个作用域同时累加：`totals`、按本地日期 `days[YYYY-MM-DD]`、按变体 `variants['turns=N;memory=on|off;prompt=V2.2']`。
  - `generate` 的 `settle(outcome)`：`predictions += 1`、`outcomes[outcome] += 1`、`modelCalls`（实际启动的候选流次数，含回退）、`latencyMsSum += latencyMs`；流里 `usage` 块累加 `inputTokens / outputTokens / cacheReadTokens / cacheWriteTokens`，有任一非零则 `callsWithUsage += 1`（每个结算尝试最多计一次）。
  - 建议产出时记 `st.pendingChoice = { suggestionId, variantKey, day, resolved:false, accepted:false }`（`day` 是生成本地日）；合法 `/provenance` 另存冻结的 `st.acceptedChoice`。下一条真实用户消息到来时由 `classifyUserText` 结算：先消费并清空 `acceptedChoice`；若有未结算 `pendingChoice`，当它不是被采纳的那条建议时记一次 `ignored` 并结算。存在 `acceptedChoice` 时始终按它的 `variantKey` 与 `day` 记账（与当前设置无关）：文本相同 → `acceptedUnchanged += 1`、`savedChars += retainedChars`（整条长度）；不同 → `acceptedEdited += 1`、`savedChars += retainedChars`（LCS 保留字符数）。没有 accepted 且存在未结算建议 → `ignored += 1`。只结算一次。
  - `dropped`：新建议替换未结算旧建议、或 `clearAll()` 撤下未被采纳的建议时记 `dropped += 1`（输出字段 `dropped`，不进 `resolved` 分母）；已采纳但尚未发送的 `acceptedChoice` 不受 `clearAll()` 影响，仍会随下一条消息结算。`/dismiss` 移除尚未采纳也未结算的建议时记 `ignored`；采纳后再 dismiss 不算忽略。跨午夜时，选择的计数归入**预测发生日 `pendingChoice.day`**（totals/variants 照常累加），所以同一天的 `predictions` 与 `resolved` 同源。
  - 读接口时实时派生：`abstainRate = ABSTAIN/predictions`、`timeoutRate`、`errorRate`；`resolved = acceptedUnchanged+acceptedEdited+ignored`，`unchangedRate/editedRate/ignoredRate` 的分母是 `resolved`；`avgLatencyMs = round(latencyMsSum/predictions)`；`estimatedCost = (inputTokens*priceInputPerM + cacheReadTokens*cacheRate + cacheWriteTokens*priceInputPerM + outputTokens*priceOutputPerM)/1e6`，其中 `cacheRate = priceCacheReadPerM>0 ? priceCacheReadPerM : priceInputPerM`；单价全 0 时 `estimatedCost/costPer1000` 为 `null`、`pricing.configured=false`；`costPer1000 = estimatedCost/predictions*1000`。`estimatedCost` 四舍五入到 6 位小数。
  - 写入约 150ms 防抖（临时文件 + rename 原子替换），`dispose` 与 reset 时同步 flush。`saveStatsNow()` 返回 `{ok, error?, savedAt?}` 并维护 `statsLastSaveError/statsLastSavedAt`；写失败只 warn 一次、统计保留在内存，但 `/stats` 的 `storage.lastSaveError` 会暴露错误，Client 面板也显示保存失败与“仅内存”。`POST /stats/reset` 同步落盘；未配置持久化时返回 200 `{ok:true,persisted:false}`，配置了但写盘失败时返回 **500** `{ok:false,persisted:false,error,...summary}`（内存仍归零）。损坏/非对象 JSON 在加载时先改名为 `<statsFile>.corrupt-<timestamp>` 备份（若改名失败则标记 pending，写新文件前再试），`storage.loadedFromCorrupt/corruptBackupCreated` 暴露状态；未知/非法变体 key（如 `__proto__`）不加载也不回显。
- 状态容量：`Map` 最多 256 个会话，超出时淘汰最早的非 `generating` 条目。预测结果只在内存，**不写入会话日志**。
- 状态新增字段：`currentProvenanceDetail`、`outcome`、`outcomeAt`、`lastLatencyMs`、`pendingChoice`、`acceptedChoice`。`/status` 的 `sessions[]` 带 `outcome`、`latencyMs`、`outcomeAt`；`/suggestion` 响应带 `outcome`；顶层 `/status` 带 `promptVersion` 与价格配置。

## Client（`client.js`）

- `window.__ModuleLoader__.load({ id: '@local/dsh-codex-like-composer-autocomplete', factory(require) { … } })`；只从浏览器模块表 `require('react')`，**不导入任何 Harness Client 包**。样式只用 `--dsw-alias-*` / `--dsw-radius-*` 主题令牌并带纯色回退。
- 状态：`useSyncExternalStore` 订阅 `enabled`（`localStorage['dsh-composer-autocomplete:enabled']`，默认关）、`prefs`（`localStorage['dsh-composer-autocomplete:prefs']`，默认 `{ escDismiss: true, openSession: true, contextTurns: 1, memory: false }`）、建议版本号与统计快照 `statsSnapshot`。
- **工具栏** `conversation.input.left`：✨ 按钮（`aria-pressed`、`title`）。开启时按 `sessionId` 轮询 `/suggestion?sessionId=…&onOpen=1|0&turns=1..5`（`openSession` 或 `contextTurns` 偏好变化会重启该 effect）；同时把 `{ enabled, predictOnOpen, contextTurns }` POST 到 `/state` 保持 Host 同步。
- **幽灵文本** `conversation.input.placeholder`：通过 `ctx.slots.inject('conversation.input.placeholder', callback)` 跟随槽位声明生命周期。`callback` 每次声明生效时把 `ghostActive=true`、`ghostEpoch += 1` 并 `syncGhosts()`；清理时 `disposeAllGhosts(epoch)` 并置 `ghostActive=false`。`syncGhosts()` 只为「有就绪建议或有错误提示的 sessionId」注册/撤销 chain 条目（`ghostRegistrations: sid -> {epoch, dispose}`），`select` 是只匹配 `owner.sessionId === sid` 的纯函数；因此声明折叠后重建会自动为仍需要的会话重新注册，而不是留下失效 disposer 后因去重不再尝试。`GhostText` 订阅版本号：有建议时渲染 `<span class="dsh-ca-ghost">`，没有建议但有错误时渲染 `<span class="dsh-ca-ghost dsh-ca-issue">`（错误色，`⚠ 自动补全暂不可用：<截短的错误>`，完整错误在 `title`）。两者都没有时撤销条目，内置占位恢复。
- **键盘**：全局捕获阶段 `keydown`。只有当 `document.activeElement` 位于某个显示建议的输入框 DOM 根（`ghostDom`，由 `GhostText` 向上找含 `[contenteditable="true"], textarea` 的祖先得到）内才处理：
  - `Tab`（无修饰键、非 Shift）：调用 `inputActions.setDraft(text)` 填入草稿，`preventDefault`，**不 dismiss、不发 `/dismiss`**；
  - `Escape`：仅当 `prefs.escDismiss` 为真时拦截并 `dismissSuggestion(sid)`（建议或错误提示都可忽略；错误被本地记为 muted 并 POST `/dismiss` 让 Host 清掉，同一错误不会在下次轮询闪回）；否则直接放行给 DSH。
  - `Tab` 只在有真实建议时采纳；错误提示不会被当作建议填入草稿。
- **错误可见性**：轮询响应 `status === 'error'` 且无建议时，Client 把错误记进 `issues` Map（同一消息去重），空输入框显示提示；工具栏 ✨ 右上角出现红色小圆点（`dsh-ca-toggle-issue`），`title` 附带错误摘要，方便用户知道为什么没有灰字。
- **设置页** `SettingsPage`：`role="switch"` 的按钮，内含轨道子元素、滑块子元素和「已开启 / 已关闭」文字，关键尺寸与颜色全部**内联**（不依赖伪元素或外链样式表）。四项开关：启用自动补全（与工具栏共用 `enabled`）、按 Esc 忽略建议（`escDismiss`）、打开会话时自动补全（`openSession`）、长期记忆（`memory`，默认 false）；外加「上下文轮数」五段选择器（`role="radiogroup"` + 五个 `role="radio"` 按钮 `1轮…5轮`，`contextTurns` 默认 1，硬性夹在 1–5）。
- **预测质量面板**：`SettingsPage` 挂载时 `useEffect` 立即 `loadStatsView()` 并每 5 秒 `GET /composer-autocomplete/stats`（卸载清 interval）；`useStats()` 订阅 `statsSnapshot`。有 `today` 数据时显示 8 个指标格（预测次数、主动沉默率、原样/修改后/忽略率、平均延迟、节省字符、每千次成本）＋四态计数、`已结算/已撤销`计数、token 行（输入显示未缓存输入 + cacheRead + cacheWrite 的总和，并单列缓存读/写；输出单列）、按 `formatVariant(key)` 分桶列表与「清空统计」按钮（`POST /stats/reset`，body `{action:'reset'}`）；`pricing.configured=false` 时成本显示本地化「未填单价」；`storage.lastSaveError` / `storage.loadedFromCorrupt` 以错误色提示；无数据时显示 `statsError` 或空态提示。统计加载失败只更新 `statsErrorText`，不影响设置页其他功能。
- **三处挂载**：
  - `plugins.bundle.config`，`key: '@local/dsh-codex-like-composer-autocomplete'` → 直接渲染在「插件」详情页简短说明下方、「包含的组件」上方；
  - `settings.section` + `settings.section.icon`，`id: 'composer-autocomplete'`，`order: 5` → 设置 → 自动补全；
  - 插件管理器会把同一 `settings.section` 自动认领到同名组件页。
- 插件详情页渲染的说明由 `locale/{zh,en}.json` 的 `meta.detail` 指向 `docs/DETAIL.{zh,en}.md`，所以长 README 不会把开关挤到页面底部。

## 同源 HTTP 路由

| 方法与路径 | 请求 | 响应 / 行为 |
|---|---|---|
| `GET /composer-autocomplete/suggestion` | `?sessionId=…&onOpen=1\|0&turns=1..5&memory=1\|0` | `{ ok, enabled, status, suggestion: { id, text, createdAt } \| null, error, contextTurns, memory, abstained, outcome }`；总开关开时刷新 presence；`turns` 合法且变化或 `memory` 变化时先 `clearAll()`；`onOpen` 允许且首次见到该会话时触发历史回填并预测 |
| `POST /composer-autocomplete/state` | `{ enabled: boolean, predictOnOpen?: boolean, contextTurns?: 1–5, memory?: boolean }` | 设置总开关与偏好；关闭总开关时 `clearAll()`；`contextTurns` 非法或 `memory` 非布尔返回 400，合法变化会 `clearAll()` 以重算 |
| `POST /composer-autocomplete/provenance` | `{ sessionId, kind: "accept", text, suggestionId? }` | 仅当存在未结算且存活的 `pendingChoice`、`suggestionId` 匹配（若给出）且 `text` 等于当前建议原文时，写入冻结快照 `acceptedChoice` 并标记 `pendingChoice.accepted=true`；晚到/不匹配返回 `{ok:true, ignored:true}` 且不保留。缺 sessionId 或 kind/text 非法返回 400 |
| `POST /composer-autocomplete/dismiss` | `{ sessionId, id? }` | 忽略该会话的建议（`id` 不匹配或正在生成时不生效）；若没有建议但状态为 `error`，清除错误提示 |
| `GET /composer-autocomplete/stats` | — | 质量统计：`{ ok, version, updatedAt, currency, promptVersion, persistent, storage{persistent,lastSavedAt,lastSaveError,loadedFromCorrupt,corruptBackupCreated}, pricing{configured,inputPerM,outputPerM,cacheReadPerM}, today{date,...counters}, totals{...}, variants[{key,...}] }`；计数器含 `predictions/outcomes/modelCalls/abstainRate/timeoutRate/errorRate/acceptedUnchanged/acceptedEdited/ignored/dropped/resolved/unchangedRate/editedRate/ignoredRate/savedChars/avgLatencyMs/tokens{callsWithUsage,input,output,cacheRead,cacheWrite}/estimatedCost/costPer1000` |
| `POST /composer-autocomplete/stats/reset` | `{ action: "reset" }` | 清空 totals/days/variants 并同步落盘；其他 action 返回 400。未持久化返回 200 `{ok:true,persisted:false}`；配置了持久化但写盘失败返回 500 `{ok:false,persisted:false,error,...summary}`。重置不影响当前建议与四态状态 |
| `GET /composer-autocomplete/status` | — | 诊断：`{ enabled, predictOnOpen, contextTurns, memory, promptVersion, config, present[], sessions[] }`；`config` 含 `memoryChars`、`memoryRounds`、价格、`statsPersistent` 等；每个会话含 `status`、`error`、`exchanges`（已累积完成轮数）、`abstained`、`outcome`、`latencyMs`、`outcomeAt`、`sessionModel`、`resolved`（实际使用的 provider/model 与来源）；**不返回建议原文** |

## 数据与开销

- 发给辅助模型的是**最近 N 轮**（N=`contextTurns`，1–5，默认 1）真人提问与助手回复的纯文本，受 `maxInputChars` 截断；若开启长期记忆，另附最多 `memoryChars` 的更早轮次确定性压缩块。不读 reasoning、工具调用内容、图片，也不会跨会话拼上下文。
- 建议不写入会话日志；关闭总开关或重启 DSH 后内存建议消失。统计默认持久化纯数字到 `~/.dsh/composer-autocomplete-stats.json`（可用 `statsFile` 改路径或设 false 仅内存），不包含文本内容。
- 总开关开启时，每完成一轮助手回复产生一次额外预测尝试（含候选回退时可能多次模型调用）；「打开会话时自动补全」开启时，每个会话在每次 DSH 启动后的首次打开再产生一次。均计入最终选中模型的用量，具体 token 以流上报的 `usage` 为准；失败/回退的候选若已产生请求也可能计入对应渠道用量。拒绝填入（`ABSTAIN`）也消耗输出 token，但不换模型重试。
- 建议没有质量保证，取决于最终选中的模型；可在 `cordis.patch.yml` 固定成更便宜/更适合的模型，或留 `auto` 跟随会话模型。

## 测试

零依赖，Node 18+。

```powershell
node test/host.test.mjs          # 假 ctx：LLM、事件、路由
node test/client-smoke.test.mjs  # 假 React hooks：槽位、幽灵文本、键盘、四开关与统计面板
npm test
```

Host 测试覆盖：清理函数、历史/会话模型抽取、默认禁用、presence、回合预测、reasoning 不泄漏、dismiss id 校验、失败不重试、超时、禁用不调用、非 presence 不调用、历史回填、会话级缓存、未完成回合不预测、错误只读一次、live session `readEvents` 路径、实时事件与历史读取竞态、`predictOnOpen`/`onOpen` 开关语义、`auto` 跟随会话模型、目录轻量模型回退、显式配置失败自动回退（prepare 抛错与流内 error 两种）、历史恢复会话模型、全部失败时的错误信息与 dismiss 清错、非法请求、dispose；多轮上下文：`clampContextTurns`、`pickRecentExchanges`（最多 40 轮、只收完成且含真人提问的轮次）、实时累积、超过 N 轮时最旧轮次被丢弃、轮数变化清旧并按新深度重算、重启后从日志恢复多轮、超长回复下最新提问不被挤掉且总长不超 `maxInputChars`；拒绝填入：`parsePrediction` 识别 `NO_PREDICTION`/空/JSON 拒绝且不触发回退、`abstained` 状态；来源：`/provenance` 校验、`用户[采纳未改]/[手打]/[采纳后修改]` 标签进入提示词且只消费一次采纳记录；长期记忆：默认关、开关切换清旧重算、30 轮约 1600 字预算下包含约 30 轮前的用户约定与助手摘要、超出前 30 轮的不包含、紧预算时压缩更狠并剔除代码围栏、总长不超 `maxInputChars + memoryChars`、历史恢复 35 轮仍保留。  
Client 测试覆盖：locale 注册、工具栏开关与状态推送、占位 chain 注册与纯 `select`、幽灵文本、Tab 采纳且保留建议并上报 `/provenance`、设置页与插件详情页四个开关、内联样式可见性、上下文轮数五段选择器（默认 1、点击 3 后高亮/持久化/`/state` 与轮询带 `contextTurns=3`）、长期记忆开关（默认关、开启后 `/state` 与轮询带 `memory=1`）、`openSession` 开关推送与轮询参数、Esc 拦截/放行、总开关同步与清理、错误提示在内嵌占位与工具栏红点中的显示、Tab 不接受错误、Esc 收起错误并静默轮询不再闪回。

v0.8 新增测试：Host 直接测试 `analyzeProvenance`（手打、原样采纳、追加手写、改写部分保留、全量重打、2 字偶然重合不计保留、字符数守恒）与 V2.2 权重文本进入 system；`PREDICTED/ABSTAIN/TIMEOUT/ERROR` 四种 `outcome` 写入 `/suggestion`、`/status` 与 `/stats`；统计的未改动/修改后/忽略计数与 `resolved` 分母、dismiss 记忽略、手动输入在有/无待结算建议时的区别、节省字符数、平均延迟、usage token 与按每百万 token 单价估算的成本/每千次成本、`turns=1` 与 `turns=3` 变体分桶、reset 的 400 校验与归零；TIMEOUT（短超时）与 ERROR（流内错误）分别落桶；使用临时 `statsFile` 验证仅写数字计数器、重启后重新载入、reset 同步落盘且文件中不出现建议/消息文本。Client 新增：设置页挂载读取 `/stats`、渲染今日 8 项指标（百分比/毫秒/字符/货币四舍五入）、四态与 token 行、`turns/memory/prompt` 变体分桶、统计不增加开关数量、点击「清空统计」POST `/stats/reset` 且 body 为 `{action:'reset'}`。

v0.8.1 评审修复测试：`parsePrediction` 对引号/中文引号/反引号/粗体/列表符/建议前缀/带额外字段 JSON 的包装拒绝标记全部判 `ABSTAIN`（含流式集成：统计只记 `ABSTAIN`）；4 轮高密度 `⟦…⟧` 保留片段下 prompt ≤ `maxInputChars`，短消息带标记时确实保留标记且不超限；长期记忆保留 `⟦…⟧` 并验证 memory block（含换行）≤ `memoryChars`；会话模型先于永不 resolve 的目录被尝试而成功，无已知候选且目录挂起时在 `timeoutMs` 附近结算为 `TIMEOUT`；采纳后改 `contextTurns` 仍记到原桶、新建议明确记 `ignored`，未采纳建议被设置变更撤下记 `dropped`；先发 `user/message` 后到 `/provenance`（含缺 suggestionId 的晚到旧文本）返回 `ignored:true` 且不污染下一条手打消息；统计文件损坏先备份为 `.corrupt-*` 再写新文件、不可写路径的 reset 返回 500/`ok:false`/`persisted:false` 且 `/stats.storage.lastSaveError` 可见、非法变体 key 不加载；伪造 `Date.now` 跨午夜验证选择记入预测日。Client 新增：输入 token 总数含缓存读写并分列展示、保存失败与损坏恢复提示、模拟 placeholder 声明折叠后重建仍为需要的会话重新注册条目。
