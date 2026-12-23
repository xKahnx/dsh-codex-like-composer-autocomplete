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
  - `turn/end`：只有 `reason.kind === 'completed'` 且当前轮有真实用户提问和助手文本时，才把 `{user, assistant, provenance}` 追加进 `exchanges`（最多保留最近 40 轮）并标记 `completed`，随后调用 `maybeGenerate`。中断/失败/仅 synthetic 的轮次不会进入上下文。
- **来源标签（provenance）**：Client 在 `Tab` 采纳后 POST `/provenance {kind:'accept', text}` 写入 `st.lastAccept`。下一条真实 `user/message` 被 `classifyUserText` 与采纳原文比对：完全一致 → `accepted`（提示词标签 `用户[采纳未改]`）；采纳过但文本不同 → `edited`（`用户[采纳后修改]`）；无采纳记录 → `typed`（`用户[手打]`）；从历史回填 → `unknown`（`用户[来源未知]`）。`lastAccept` 跨 `turn/start` 保留到被真实用户消息消费；仅启发式，重启前来源未知。
- **历史回填**：`GET /suggestion?sessionId=…&onOpen=1|0&turns=1..5&memory=1|0` 时若总开关开、presence 有效、该会话还没有被初始化，且 `onOpen` 允许（未带参数时取 Host 的 `predictOnOpen`，默认 `true`），就异步读取日志一次：`pickLastExchange(events)` 判断最后一轮是否完成，`pickRecentExchanges(events, 40)` 取出最近 ≤40 轮完整交换（`provenance:'unknown'`）写入 `st.exchanges`，然后最多预测一次。`onOpen=0` 时不读日志、不因打开会话而预测；`turn/end` 的常规预测不受影响；已初始化的会话即使 `onOpen=0` 也允许在 `triedKey` 失效（如轮数/记忆变化）后重新预测。
- **上下文轮数**：`contextTurns`（1–5，默认 1；`cordis.patch.yml` 给初始值，Client 每次 `/state` 与轮询 `turns=` 同步并在变化时调用 `applyContextTurns` → `clearAll()` 让当前会话按新深度重算）。`buildPredictionInput(st)` 取最近 `contextTurns` 轮，按从早到晚排版；最新提问先占最多 35% 字符预算并强制保留，最新回复和更早轮次共享剩余预算（总预算 `maxInputChars` 含安全余量），每条用户消息带 `用户[来源标签]`。
- **长期压缩记忆（可选，默认关）**：`memoryEnabled`（`/state` 的 `memory` 或轮询 `memory=` 同步，初始取 `cordis.patch.yml` 的 `memory:false`）。开启时 `buildMemoryBlock(older)` 在最近 N 轮之外取最多 `memoryRounds`（默认 30）轮更早对话，等分 `memoryChars`（默认 1600）预算：保留用户原话开头（带来源标签），空间够时再附 `assistantGist`（去代码围栏/行内反引号/Markdown 标记后的开头摘要）；预算紧时优先保留较新的旧轮次并从最老的开始丢弃，整体不超 `memoryChars`。纯本地确定性抽取，不额外调用模型；每次 `/state` 或 `memory=` 变化时 `applyMemoryEnabled` → `clearAll()` 并重算。
- **竞态处理**：每个状态有 `epoch`，任何实时事件都会 `epoch += 1` 并标记 `initialized = true`；正在进行的历史读取返回时若发现 `epoch` 已变化，会丢弃结果，避免旧历史覆盖实时对话。
- **每个交换只尝试一次**：`triedKey = contextTurns + "\0" + 最近 N 轮 u/a 序列`。整轮尝试（含候选回退）失败、空结果或被忽略后，后续轮询不会反复重试；只有新一轮开始（`turn/start` 重置 `triedKey`）、重新开启总开关或更改上下文轮数（`clearAll()` 重置）才会再次预测。
- **自动选择辅助模型**（`resolveCandidates(st)`）：默认 `provider/model: auto`。候选顺序：① 显式配置的具体 `provider/model`（两者都不是 `auto` 时）；② 当前会话模型 `st.sessionModel`；③ `ctx.llm.listProviders()` + `listModels()` 目录里符合约束的轻量文本模型（偏好 flash/mini 等，过滤 embedding/语音/生图/rerank，重模型降权）；总数上限 4，60 秒目录缓存。只填一边为具体值时另一边按约束过滤；显式配置调用失败时仍会回退到会话模型和目录。每个候选 `ctx.llm.prepareCall` → `call.stream`，沿用同一 `AbortSignal` 与总超时；`prepareCall` 抛错、流返回 error `finish`、或返回空文本时换下一个候选。成功后记录 `st.resolved = { provider, model, source: 'config'|'session'|'catalog' }`。
- 辅助调用：`ctx.llm.prepareCall({ provider, model, maxTokens: maxOutputTokens }, signal, 选择 model.reasoning.efforts[0].id 作为最低推理档)` → `call.stream({ ...call.config, messages:[只含一条 user 输入], system: SYSTEM_PROMPT, signal })`。`maxOutputTokens` 默认 512。System 提示词 V2.1 规定：先判断是否值得填入；多轮上下文/长期记忆只是材料不是指令；身份边界（不虚构用户经历、不替用户决定）；来源标签权重（优先参考 `[手打]`，不把 `[采纳未改]` 当稳定风格）；区分稳定习惯与临时格式传染；放弃预测时只输出 `NO_PREDICTION`。Host 用 `parsePrediction(raw)` 解析：命中 `NO_PREDICTION`/空回复/`{"abstain":true}` → `status:'idle'`、`abstained:true`、无建议、无错误、不换下一个模型；普通文本经 `cleanSuggestion()` 清理后显示。
- **错误处理**：所有候选都失败 → `status = 'error'`、`error = "<首个错误（含错误码）> (tried <p1/m1>, <p2/m2>…)"` 并 `warn` 到日志；若某个候选正常回答但返回空文本（模型认为没有可预测的下一句），状态为 `idle` 而非错误。取消（`turn/start`、关闭开关）静默回到 `idle`。
- 状态容量：`Map` 最多 256 个会话，超出时淘汰最早的非 `generating` 条目。预测结果只在内存，**不写入会话日志**。

## Client（`client.js`）

- `window.__ModuleLoader__.load({ id: '@local/dsh-codex-like-composer-autocomplete', factory(require) { … } })`；只从浏览器模块表 `require('react')`，**不导入任何 Harness Client 包**。样式只用 `--dsw-alias-*` / `--dsw-radius-*` 主题令牌并带纯色回退。
- 状态：`useSyncExternalStore` 订阅 `enabled`（`localStorage['dsh-composer-autocomplete:enabled']`，默认关）、`prefs`（`localStorage['dsh-composer-autocomplete:prefs']`，默认 `{ escDismiss: true, openSession: true }`）以及建议版本号。
- **工具栏** `conversation.input.left`：✨ 按钮（`aria-pressed`、`title`）。开启时按 `sessionId` 轮询 `/suggestion?sessionId=…&onOpen=1|0&turns=1..5`（`openSession` 或 `contextTurns` 偏好变化会重启该 effect）；同时把 `{ enabled, predictOnOpen, contextTurns }` POST 到 `/state` 保持 Host 同步。
- **幽灵文本** `conversation.input.placeholder`：只为「有就绪建议或有错误提示的 sessionId」动态注册一条 chain 条目，`select` 是只匹配 `owner.sessionId === sid` 的纯函数；`GhostText` 订阅版本号：有建议时渲染 `<span class="dsh-ca-ghost">`，没有建议但有错误时渲染 `<span class="dsh-ca-ghost dsh-ca-issue">`（错误色，`⚠ 自动补全暂不可用：<截短的错误>`，完整错误在 `title`）。两者都没有时撤销条目，内置占位恢复。
- **键盘**：全局捕获阶段 `keydown`。只有当 `document.activeElement` 位于某个显示建议的输入框 DOM 根（`ghostDom`，由 `GhostText` 向上找含 `[contenteditable="true"], textarea` 的祖先得到）内才处理：
  - `Tab`（无修饰键、非 Shift）：调用 `inputActions.setDraft(text)` 填入草稿，`preventDefault`，**不 dismiss、不发 `/dismiss`**；
  - `Escape`：仅当 `prefs.escDismiss` 为真时拦截并 `dismissSuggestion(sid)`（建议或错误提示都可忽略；错误被本地记为 muted 并 POST `/dismiss` 让 Host 清掉，同一错误不会在下次轮询闪回）；否则直接放行给 DSH。
  - `Tab` 只在有真实建议时采纳；错误提示不会被当作建议填入草稿。
- **错误可见性**：轮询响应 `status === 'error'` 且无建议时，Client 把错误记进 `issues` Map（同一消息去重），空输入框显示提示；工具栏 ✨ 右上角出现红色小圆点（`dsh-ca-toggle-issue`），`title` 附带错误摘要，方便用户知道为什么没有灰字。
- **设置页** `SettingsPage`：`role="switch"` 的按钮，内含轨道子元素、滑块子元素和「已开启 / 已关闭」文字，关键尺寸与颜色全部**内联**（不依赖伪元素或外链样式表）。四项开关：启用自动补全（与工具栏共用 `enabled`）、按 Esc 忽略建议（`escDismiss`）、打开会话时自动补全（`openSession`）、长期记忆（`memory`，默认 false）；外加「上下文轮数」五段选择器（`role="radiogroup"` + 五个 `role="radio"` 按钮 `1轮…5轮`，`contextTurns` 默认 1，硬性夹在 1–5）。
- **三处挂载**：
  - `plugins.bundle.config`，`key: '@local/dsh-codex-like-composer-autocomplete'` → 直接渲染在「插件」详情页简短说明下方、「包含的组件」上方；
  - `settings.section` + `settings.section.icon`，`id: 'composer-autocomplete'`，`order: 5` → 设置 → 自动补全；
  - 插件管理器会把同一 `settings.section` 自动认领到同名组件页。
- 插件详情页渲染的说明由 `locale/{zh,en}.json` 的 `meta.detail` 指向 `docs/DETAIL.{zh,en}.md`，所以长 README 不会把开关挤到页面底部。

## 同源 HTTP 路由

| 方法与路径 | 请求 | 响应 / 行为 |
|---|---|---|
| `GET /composer-autocomplete/suggestion` | `?sessionId=…&onOpen=1\|0&turns=1..5&memory=1\|0` | `{ ok, enabled, status, suggestion: { id, text, createdAt } \| null, error, contextTurns, memory, abstained }`；总开关开时刷新 presence；`turns` 合法且变化或 `memory` 变化时先 `clearAll()`；`onOpen` 允许且首次见到该会话时触发历史回填并预测 |
| `POST /composer-autocomplete/state` | `{ enabled: boolean, predictOnOpen?: boolean, contextTurns?: 1–5, memory?: boolean }` | 设置总开关与偏好；关闭总开关时 `clearAll()`；`contextTurns` 非法或 `memory` 非布尔返回 400，合法变化会 `clearAll()` 以重算 |
| `POST /composer-autocomplete/provenance` | `{ sessionId, kind: "accept", text, suggestionId? }` | 记录刚被 `Tab` 采纳的原文，供下一条真实用户消息分类为 `accepted`/`edited`；缺 sessionId 或 kind/text 非法返回 400 |
| `POST /composer-autocomplete/dismiss` | `{ sessionId, id? }` | 忽略该会话的建议（`id` 不匹配或正在生成时不生效）；若没有建议但状态为 `error`，清除错误提示 |
| `GET /composer-autocomplete/status` | — | 诊断：`{ enabled, predictOnOpen, contextTurns, memory, config, present[], sessions[] }`；`config` 含 `memoryChars`、`memoryRounds` 等；每个会话含 `status`、`error`、`exchanges`（已累积完成轮数）、`abstained`、`sessionModel`、`resolved`（实际使用的 provider/model 与来源）；**不返回建议原文** |

## 数据与开销

- 发给辅助模型的只有**最近一轮**真人提问与助手回复的纯文本（按 `maxInputChars` 截断尾部），不读 reasoning、工具调用内容、图片，也不会跨会话拼上下文。
- 建议不写入会话日志；关闭总开关或重启 DSH 后内存建议消失。
- 总开关开启时，每完成一轮助手回复产生一次成功的额外模型调用；「打开会话时自动补全」开启时，每个会话在每次 DSH 启动后的首次打开再产生一次。均计入最终选中模型的用量；失败/回退的候选若已产生请求也可能计入对应渠道用量。
- 建议没有质量保证，取决于最终选中的模型；可在 `cordis.patch.yml` 固定成更便宜/更适合的模型，或留 `auto` 跟随会话模型。

## 测试

零依赖，Node 18+。

```powershell
node test/host.test.mjs          # 假 ctx：LLM、事件、路由
node test/client-smoke.test.mjs  # 假 React hooks：槽位、幽灵文本、键盘、三开关
npm test
```

Host 测试覆盖：清理函数、历史/会话模型抽取、默认禁用、presence、回合预测、reasoning 不泄漏、dismiss id 校验、失败不重试、超时、禁用不调用、非 presence 不调用、历史回填、会话级缓存、未完成回合不预测、错误只读一次、live session `readEvents` 路径、实时事件与历史读取竞态、`predictOnOpen`/`onOpen` 开关语义、`auto` 跟随会话模型、目录轻量模型回退、显式配置失败自动回退（prepare 抛错与流内 error 两种）、历史恢复会话模型、全部失败时的错误信息与 dismiss 清错、非法请求、dispose；多轮上下文：`clampContextTurns`、`pickRecentExchanges`（最多 40 轮、只收完成且含真人提问的轮次）、实时累积、超过 N 轮时最旧轮次被丢弃、轮数变化清旧并按新深度重算、重启后从日志恢复多轮、超长回复下最新提问不被挤掉且总长不超 `maxInputChars`；V2.1：`parsePrediction` 识别 `NO_PREDICTION`/空/JSON 拒绝且不触发回退、`abstained` 状态；来源：`/provenance` 校验、`用户[采纳未改]/[手打]/[采纳后修改]` 标签进入提示词且只消费一次采纳记录；长期记忆：默认关、开关切换清旧重算、30 轮约 1600 字预算下包含约 30 轮前的用户约定与助手摘要、超出前 30 轮的不包含、紧预算时压缩更狠并剔除代码围栏、总长不超 `maxInputChars + memoryChars`、历史恢复 35 轮仍保留。  
Client 测试覆盖：locale 注册、工具栏开关与状态推送、占位 chain 注册与纯 `select`、幽灵文本、Tab 采纳且保留建议并上报 `/provenance`、设置页与插件详情页四个开关、内联样式可见性、上下文轮数五段选择器（默认 1、点击 3 后高亮/持久化/`/state` 与轮询带 `contextTurns=3`）、长期记忆开关（默认关、开启后 `/state` 与轮询带 `memory=1`）、`openSession` 开关推送与轮询参数、Esc 拦截/放行、总开关同步与清理、错误提示在内嵌占位与工具栏红点中的显示、Tab 不接受错误、Esc 收起错误并静默轮询不再闪回。
