# 像 Codex 那样的输入框自动补全（Codex Like Composer Autocomplete）

给 DeepSeek Harness（DSH）的输入框加一个「下一句预测」：每轮助手回复结束后，Host 插件额外调用一次辅助模型，预测你下一句最可能自己输入的话；还可在开关开启时，**首次点开任一新/旧会话（包括重启 DSH 之后）自动为该会话预测一次**。建议以灰色幽灵文本显示在空输入框里，按 `Tab` 采纳进草稿（可继续编辑，不会自动发送）。

- 纯本地插件：一个 Host 文件 + 一个 Client 文件，**零第三方依赖**，不改 DSH 安装包、不额外开端口。
- **每个会话各自保存自己的预测**：两个会话不会串台，来回切换直接显示各自那条。
- 三个清晰可见的胶囊开关（带「已开启 / 已关闭」文字）：**启用自动补全**、**按 Esc 忽略建议**、**打开会话时自动补全**。它们直接显示在 **插件 → 本插件详情页**（简短说明的下方、「包含的组件」上方），也在 **设置 → 自动补全** 和组件页里。
- MIT License，欢迎分享给朋友、提 Issue / PR。

> 适用版本说明：在 Windows 版 DSH Desktop（2026-12 构建，Web UI）上开发，用到了 `conversation.input.left`、`conversation.input.placeholder`、`settings.section`、`plugins.bundle.config`、`ctx.llm.prepareCall`、`ctx.sessionQuery.readSession` 等扩展点。DSH 更新较快，升级后如果槽位或 DOM 结构变了，可能需要跟着改；见「已知边界」。

---

## 功能

| 功能 | 说明 |
|---|---|
| 每轮自动预测 | 开关开启、输入框挂载时，助手回复正常完成（`turn/end.reason.kind = completed`）后调用一次辅助模型 |
| 打开会话即预测（可选，默认开） | 受「打开会话时自动补全」开关控制。开启时 Host 第一次看到某个会话的输入框（包括重启后打开任意新/旧会话），如果内存里没有它的记录，就从该会话日志里取出**最后一轮完整的真人提问 + 助手回复**，按需预测一次并缓存；关掉后只在每轮助手回复结束时预测 |
| 每会话独立 | Host 和 Client 都按 `sessionId` 存建议；切回已预测过的会话直接用它自己那条，不重复调用模型 |
| 幽灵文本 | 空输入框里以灰色整句显示；开始打字后隐藏，草稿清空后重现 |
| `Tab` 采纳 | 通过公开的 `inputActions.setDraft` 整句填入草稿，不自动发送；**采纳不销毁建议**，删回空草稿还会出现 |
| `Esc` 可配置 | 默认开：灰字显示时 `Esc` 忽略本轮建议；关掉后 `Esc` 完全交还 DSH，建议只在本轮发送（`turn/start`）或关总开关时失效（更像 Codex） |
| 可视化开关 | 工具栏 ✨ 图标按钮 + 插件详情页内嵌的三项设置；与「设置 → 自动补全」、所属组件页共用同一份状态并实时同步 |

---

## 安装（Windows / DSH Desktop）

需要本机已安装 DSH Desktop，并能访问其 profile 目录（`%USERPROFILE%\.dsh\profiles\desktop`）。

1. 把本仓库放到一个**固定目录**，例如 `D:\plugins\dsh-codex-like-composer-autocomplete`（后面用 `link:` 指回它，别放临时目录）。

2. 编辑 `%USERPROFILE%\.dsh\profiles\desktop\package.json`（先备份）：
   - 在 `dependencies` 里加一行（路径换成你的实际目录，用正斜杠）：
     ```json
     "@local/dsh-codex-like-composer-autocomplete": "link:D:/plugins/dsh-codex-like-composer-autocomplete"
     ```
   - 在 `dsh.profile.bundles` 数组末尾加一项：
     ```json
     "@local/dsh-codex-like-composer-autocomplete"
     ```

3. 在 profile 的 `node_modules\@local\` 下建目录联接（若 `@local` 不存在先创建；PowerShell 可用管理员或开发者模式）：
   ```powershell
   New-Item -ItemType Junction `
     -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\@local\dsh-composer-autocomplete" `
     -Target "D:\plugins\dsh-codex-like-composer-autocomplete"
   ```

4. 完全退出并重新打开 DSH Desktop。插件会在启动时作为 bundle 加载。

> - 如果你的 DSH 版本自带插件管理器（Creator 模式里的 `plugin_manager`，或 `dsh plugin add`），也可以用它安装本地 bundle 目录，替代第 2–3 步的手动登记。
> - 手动改 profile 前请备份 `package.json`、`cordis.patch.yml`、`pnpm-lock.yaml`。
> - **更新插件后**：改了 `client.js` 需要刷新页面或重开 DSH Desktop；改了 `index.js` 需要重启 DSH。

---

## 配置

配置在插件目录的 [`cordis.patch.yml`](./cordis.patch.yml) 的 `config` 里（改了之后重启 DSH 生效）：

| 键 | 默认值 | 说明 |
|---|---|---|
| `provider` | `deepseek-account` | 辅助预测使用的 LLM provider（必须是你的 DSH 里 `ctx.llm` 已注册的 provider id） |
| `model` | `deepseek-flash` | 辅助预测使用的模型 id；换更便宜的模型可以降低开销 |
| `maxOutputTokens` | `320` | 单次预测输出上限（实际建议长度还受 `maxSuggestionChars` 限制） |
| `maxSuggestionChars` | `120` | 建议最大字符数，超出截断 |
| `maxInputChars` | `3600` | 发给辅助模型的最近对话字符预算（只截取最近一轮的尾部） |
| `timeoutMs` | `25000` | 单次预测超时；超时会静默丢弃并在状态里记为 error |

**注意**：默认的 `deepseek-account` / `deepseek-flash` 是作者本机 DeepSeek 账号路由的名字。你的 DSH 如果用的是别的 provider/model 名称，请改成你那边可用的；判断标准很简单——这个模型能被你的 DSH 正常对话调用即可。

---

## 使用

- **工具栏开关**：输入框左侧工具行（预设按钮旁边）的 ✨ 按钮。开启时图标高亮；状态记在 `localStorage['dsh-composer-autocomplete:enabled']`，默认关。开启状态下关闭 DSH 再打开，它仍然保持开启。
- **开关在哪儿**：最直接的是 **插件（左侧栏）→ 点开本插件 → 标题和简短说明下方、包含的组件上方**，三项设置就内嵌在插件详情页里，不用再点进组件页、也不用翻到最后。**设置 → 自动补全**（左侧导航靠上，✨ 图标）里有同样三项；组件自己的页面也保留了一份。三处都是同一份实时状态。
  - **启用自动补全**（默认关）—— 与工具栏 ✨ 是同一个总开关，旁边显示「已开启 / 已关闭」；
  - **按 Esc 忽略建议**（默认开）—— 关掉后 Esc 不再被插件拦截；
  - **打开会话时自动补全**（默认开）—— 开启时，首次打开任一新/旧会话（重启 DSH 后也算）会读取该会话最后一轮完整问答并预测一次；关掉后只在每轮助手回复结束后预测，打开旧会话不再产生模型调用。
- **灰字出现时机**：总开关开启 + 助手回复完成并保持空草稿，约 1–3 秒后出现；若「打开会话时自动补全」也开着，**首次打开一个有已完成对话的会话**（包括重启 DSH 后）也会自动为该会话生成。纯空白的新会话没有历史，要等第一轮回复完成才有。
- **键盘**：
  - `Tab`：把当前会话的灰字整句填入草稿，可继续编辑，不会发送；建议仍保留，草稿清空会重新显示灰字。
  - `Esc`（开关开时）：忽略当前会话的建议，本轮不再恢复；发送/新一轮后才重新预测。开关关时：`Esc` 由 DSH 自己处理。
  - 草稿非空时灰字不显示，但建议仍在后台保留；删空即重现。
- **多会话**：每个会话一条独立建议，存在该 DSH 进程内存里。切换会话不用重新调模型（重启后除外，重启后的各会话在首次打开时各预测一次）。预测进行中切走也不会取消，生成完保存在该会话名下，切回来即可看到。

---

## 工作方式

### Host（`index.js`）

- 只依赖 Node 内置模块；`inject = ['llm', 'webServer']`，通过 `ctx.get('sessions')` / `ctx.get('sessionQuery')` 可选地读取会话日志（没有 `sessionQuery` 也能用 live session 的 `readEvents()`）。
- `ctx.on('session/event', …)` 实时跟踪每个会话最近一轮的真人 `user/message`（只认 `source.kind === 'user'`，忽略注入的 synthetic 上下文）和助手 `assistant/message` 的文本块（不读 reasoning、工具参数）；只有 `turn/end` 且 `reason.kind === 'completed'` 才算可预测的完整一轮。
- **按需回填历史**：`GET /suggestion?sessionId=…&onOpen=1|0` 时若总开关开、存在输入框（presence）、该会话还没有被初始化，且 `onOpen` 允许（未带该参数时用 `/state` 收到的 `predictOnOpen`，默认 `true`），就调用 `pickLastExchange(events)` 取出最近一轮完整的真人/助手交换，然后最多预测一次。`onOpen=0` 时不读取历史、不因打开会话而预测；助手回合正常结束时仍会照常预测。`turn/start` 会取消正在进行的请求并清空；历史读取若与新实时事件竞态，旧结果会被丢弃。
- **每个交换只尝试一次**：失败、空结果或用户忽略后不会因为轮询而反复重试；要等新一轮完成、重新打开开关或 dismiss 后新一轮才开始。
- 辅助调用：`ctx.llm.prepareCall({provider, model, maxTokens}, signal, 最低推理档)` → `call.stream(...)`，输入只有最近一轮对话文本；输出经 `cleanSuggestion()` 清理（去代码围栏、引号、「建议：」前缀，只取第一行，截断）。
- 预测结果只存在内存 `Map`（最多保留 256 个会话的状态，超出淘汰最旧的非生成中会话），**不会写入会话日志**。

### Client（`client.js`）

- 用 `window.__ModuleLoader__.load` 注册，只从浏览器模块表 `require('react')`，**不导入任何 Harness Client 包**；样式只用 `--dsw-alias-*` / `--dsw-radius-*` 主题令牌并带纯色回退。
- `conversation.input.left`：✨ 工具按钮（`aria-pressed`、`title` 提示）。开启时按当前 `sessionId` 每 650ms 轮询 `/suggestion`。
- `conversation.input.placeholder`：对每个有建议的 session 动态注册一条 chain 条目，`select` 是只匹配该 `owner.sessionId` 的纯函数；`GhostText` 订阅本地 store 渲染灰色建议。没有建议时撤销条目，恢复 DSH 内置占位提示。
- 全局捕获阶段 `keydown`：只有焦点在显示建议的输入框 DOM 根内时才处理 `Tab` / `Esc`。
- 设置界面：`SettingsPage` 用 `role="switch"` 的按钮、轨道与滑块子元素以及「已开启/已关闭」文字；关键布局和开关视觉全部内联，**不依赖伪元素或外链样式表**。同一组件注册在三个位置：`plugins.bundle.config`（键为本插件包名，直接内嵌在插件详情页简短说明下方）、`settings.section` + `settings.section.icon`（设置 → 自动补全，`order: 5` 靠前），以及由插件管理器自动认领到组件页的 `settings.section`。
- 插件详情页的内嵌说明由 `locale/{zh,en}.json` 的 `meta.detail` 指向简短的 `docs/DETAIL.{zh,en}.md`，所以长 README 不会把开关挤到页面底部。
- 偏好存 `localStorage['dsh-composer-autocomplete:prefs']`（`{ "escDismiss": true, "openSession": true }`，两项默认都是 `true`），即时生效；每次轮询把 `onOpen=1|0` 带给 Host，`POST /state` 也附带 `predictOnOpen`，避免重启后旧默认值抢先触发。

### 同源 HTTP 路由（注册在 DSH 自带的 `webServer` 上）

| 方法与路径 | 用途 |
|---|---|
| `GET /composer-autocomplete/suggestion?sessionId=…&onOpen=1\|0` | 取该会话的建议；总开关开启时刷新 presence；仅当 `onOpen` 允许（未带时取 Host 的 `predictOnOpen`，默认开）且首次见到该会话时按需回填历史、触发预测 |
| `POST /composer-autocomplete/state` `{enabled:boolean, predictOnOpen?:boolean}` | 总开关与「打开会话时预测」偏好；关闭总开关时清空所有会话的建议并取消进行中的请求 |
| `POST /composer-autocomplete/dismiss` `{sessionId, id}` | 忽略某会话的建议（会校验 `id`，过期的 id 不会误删新建议） |
| `GET /composer-autocomplete/status` | 诊断信息：开关、配置、presence、各会话状态（**不返回建议原文**） |

### 数据与隐私

- 预测只把**最近一轮**真人提问与助手回复的**纯文本**（有字符预算截断）通过 DSH 自己的 `ctx.llm` 发给你在配置里指定的 provider/model；不读 reasoning、工具调用内容、图片或其他会话历史，也不会跨会话拼接上下文。
- **建议不会写入会话日志**；撤销开关或重启后内存建议即消失。
- 开关与偏好只存在当前浏览器/渲染进程的 `localStorage`；`enabled` 在重启 DSH Desktop 后保留（同一 WebView 数据目录）。
- 总开关开启时，每完成一轮助手回复都会产生一次额外模型调用；「打开会话时自动补全」也开着时，每个会话在每次 DSH 启动后的首次打开还会再各产生一次。这些都**计入你的模型用量/额度**。不想付费时可关掉「打开会话时自动补全」、换便宜的小模型或随时关闭总开关。

---

## 已知边界

- **只在空草稿时显示灰字**：显示位置是 `conversation.input.placeholder` 槽位，草稿非空（包括用 Tab 填入后）就不显示；不做到光标位置的半句续写或行内补全（那需要改编辑器，易碎）。
- **不预测进行中的回合**：最后一条不是已完成轮次（如中断/失败/还在生成）时不会预测；`turn/start` 会立即清掉当前会话的旧建议。
- **依赖 DSH 的插件 API 与 DOM**：`Tab` 采纳通过从占位节点向上找最近的 `[contenteditable="true"], textarea` 祖先判断焦点；DSH 大改编辑器 DOM 或槽位契约后可能失效。重启后的历史回填依赖 `ctx.sessions.get(...).readEvents()` 或 `ctx.sessionQuery.readSession(...)` 至少一个可用。
- 预测质量取决于所配的辅助模型；它只是猜测下一句，不保证对。
- 没有设置 provider/model 的可视化表单：改 `cordis.patch.yml` 后重启。设置页只放开关类偏好。
- 插件状态按 DSH 进程保存在内存；多开多个 DSH 实例时，每个实例各自维护、各自计费。

---

## 开发与测试

需要 Node.js 18+（无任何 npm 依赖，不需要 `npm install`）。

```powershell
node --check index.js
node --check client.js
node test/host.test.mjs        # Host 状态机、历史回填、竞态、去重、超时、路由
node test/client-smoke.test.mjs # Client 槽位、幽灵文本、Tab/Esc、设置页开关
# 或一次跑完：
npm test
```

目录结构：

```
composer-autocomplete-plugin/
├─ index.js            Host 半：会话事件跟踪、历史读取、辅助 LLM 调用、HTTP 路由
├─ client.js           Client 半：工具栏开关、幽灵文本、键盘处理、设置页
├─ cordis.patch.yml    bundle 行与默认配置
├─ package.json        dsh.bundle / dsh.client 清单
├─ locale/{zh,en}.json 插件管理器的标题、描述与详情文档指向
├─ docs/DETAIL.{zh,en}.md 插件详情页内嵌的简短说明
├─ icon.svg            插件图标
├─ test/               零依赖测试（假 ctx / 假 React hook 驱动）
├─ LICENSE             MIT
└─ README.md
```

---

## English quick start

**Codex Like Composer Autocomplete** for DSH predicts your next message after each completed assistant reply and — optionally, on by default — the first time any new or past session is opened (including after restarting DSH). Each session keeps its own suggestion. Suggestions appear as grey ghost text in an empty composer; `Tab` fills the draft without sending, `Esc` optionally dismisses the suggestion. Three visible pill switches (**Enable autocomplete**, **Esc dismisses the suggestion**, **Predict when opening a session**) appear directly on the plugin's detail page under **Plugins** (between the short built-in summary and the component rows), as well as in **Settings → Autocomplete**.

Requirements: DSH Desktop with the `conversation.input.left`, `conversation.input.placeholder`, `settings.section`, `ctx.llm`, and session-query/live-session APIs (developed against the Windows DSH Desktop build from 2026-12). Zero third-party dependencies, Node built-ins only on the Host side.

Install: place the folder at a permanent path, add `"@local/dsh-codex-like-composer-autocomplete": "link:<your-path>"` to your DSH profile's `dependencies` and `"@local/dsh-codex-like-composer-autocomplete"` to `dsh.profile.bundles`, create a junction at `<profile>/node_modules/@local/dsh-codex-like-composer-autocomplete` pointing at this folder, then restart DSH Desktop. If your DSH build has `plugin_manager` / `dsh plugin add`, installing the local bundle directory with it is equivalent.

Configure `provider`, `model`, `maxOutputTokens`, `maxSuggestionChars`, `maxInputChars`, and `timeoutMs` in `cordis.patch.yml`. The defaults (`deepseek-account` / `deepseek-flash`) target the DeepSeek-account route available in the author's DSH; set them to a provider/model your own DSH can call. Only the latest human/assistant exchange text is sent to that model through DSH's LLM service; reasoning, tool payloads, and other sessions are never sent, and suggestions are never written to session logs. Each finished reply makes one extra model call; with **Predict when opening a session** on, each session's first open per DSH run makes one more. These count toward your usage.

Run tests with `npm test` (Node 18+, no install needed). MIT licensed — contributions welcome.
