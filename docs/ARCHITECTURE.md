# 架构与接口说明 · 0.8.3

`index.js` 在 DSH 宿主内跟踪会话、调用 `ctx.llm` 和提供同源 HTTP 接口。`client.js` 通过 DSH 模块表使用 React，负责设置、占位文字和键盘交互。使用方法见 [README](../README.md)。

## 触发和去重

1. 客户端加载时将保存的偏好连同 `init: true` 交给 `POST /state`。本轮宿主运行只初始化一次。其他窗口后续的初始化只能读回现有值。实际点击设置可以单独提交变化字段。`escDismiss` 在浏览器处理。升级保留已保存的偏好，只有缺失项才采用新默认值。
2. 总开关开启且输入框有会话时，客户端通过 `GET /suggestion?sessionId=…` 获取当前会话状态，每次结束后等约 650 毫秒再查。轮询刷新最近活动时间，但不能修改设置。旧版查询参数 `turns`、`memory` 和 `onOpen` 不再生效。
3. 宿主监听 `session/event`。`turn/start` 取消旧请求，`user/message` 只选真人来源，`assistant/message` 取文本。`turn/end` 正常完成并有问答时，若过去 15 秒有过该会话的有效轮询，允许尝试预测。切走后短时间内仍可能满足活动条件。
4. 允许打开会话预测时，首次访问可由 `sessions.get(sid).readEvents()` 或 `sessionQuery.readSession(sid)` 恢复问答。只有模型选择事件不会将历史标记为已读。加载期间若有新的实时问答，放弃迟到的历史快照。关闭此选项后，即使内存已有旧轮，轮询也不会为它新发预测。
5. `triedKey` 区分当前问答和上下文配置。相同条件下，结果、留空、失败和主动忽略都不会因轮询重试。轮数或记忆变化会使旧建议失效。关闭总开关撤销预测和活动标记。

## 输入和模型调用

- 每个会话保留最近 40 轮已完成问答。`contextTurns` 默认 3，可选 1–5。近期文字共用 `maxInputChars`（默认 3600），优先保留最新问答。内容过长时从中间省略。输入仅含文本，推理块、工具参数和图片不参与。
- `memory` 默认开启。从同会话近期问答之前选最多 `memoryRounds` 轮（默认 6），合计最多 `memoryChars` 个字符（默认 600），含标题、标签与换行。每条可用篇幅约四分之三留给提问，其余空间用于回复摘要。较长的提问和回复都保留首尾。插件在本地截取，关闭短记忆则完全省去这一段。
- 短记忆中已知是原样采纳的消息，只保留采纳标签和回复摘要，省略原建议正文。改写过的消息保留来源标签，能完整放下时也保留片段标记。重启后回填历史的来源仍为未知。
- V2.4 只猜下一句。优先采信最新明确意图，区分助手的提议和用户的要求。`Tab` 的上报只在匹配有效建议时记录，发送后做字符比对，区分手打、采纳未改、采纳后修改或历史来源未知。采纳内容和来源未知的历史消息对口吻的参考价值较低。未发送的灰字不会单独注入历史。
- 明确请预测器发言或投票时，插件会在本地留空，计为一次 `ABSTAIN`，不调用模型。普通技术讨论仍可预测。若候选改写授权含义，或照搬上一条已采纳建议的长句首尾，插件也可能留空。还会检查候选是否复读最近 3 轮里有采纳记录的长句，或把明确暂缓发送、修改、选择的要求误当作同意。后置过滤只能覆盖部分措辞，已调用的模型仍可能产生费用。
- 本轮采纳快照与实际消息前缀完全匹配，且新增内容只有括号内的疑问符号、明确拒绝或犹豫时，命中批注规则会本地留空。此轮只在预测侧保留手打批注，回复缩为省略标记，防止旧提案从近期记录或早期摘要重新进入预测。统计仍按修改后采纳计，原生会话不变。普通括号补充和无采纳快照的消息不套用此规则。

- 优先试已配置的组合或当前会话模型。两项都指定时仍可回退到会话模型。只指定一项时会筛选符合该项的候选。需要时才查询模型目录，优先轻量文本模型。总计最多 4 个候选。`provider` 和 `model` 默认均为 `auto`。
- `timeoutMs` 默认 25000，覆盖模型目录、准备和流式输出。超时后宿主结算并请求停止，迟到的结果失效。上游是否停止执行及计费取决于提供商。切换设置、新一轮或卸载导致的取消不算已完成预测。
- `status` 是当前状态，取 `idle`、`generating`、`ready` 或 `error`。`outcome` 是已结算结果，取 `PREDICTED`、`ABSTAIN`、`TIMEOUT` 或 `ERROR`。留空不触发错误或候选重试。多行候选、超过字符上限的建议、因输出上限中断的回复和明显代答等也计入 `ABSTAIN`。

## 客户端

- `conversation.input.left` 注册 ✨。`conversation.input.placeholder` 按会话匹配，按需注册和释放。`plugins.bundle.config` 与 `settings.section` 共用设置界面，统计每 5 秒刷新。
- 窗口保留 `dsh-composer-autocomplete:enabled`、`dsh-composer-autocomplete:prefs`，通过同源 `storage` 事件接收变化。宿主用 `settingsEpoch` 标识本次运行，`settingsRevision` 标识当前设置版本。轮询只接受当前有效的响应，不能把旧偏好写回宿主。
- 焦点位于对应输入框且灰字有效时，`Tab` 通过 `inputActions.setDraft` 写入草稿。`Esc` 可按会话屏蔽当前建议 ID 并通知宿主，迟到的同一条不会闪回。客户端在轮询失败后清理旧建议，5 秒没刷新时拒绝采纳。正常轮询会延长有效期。

## 同源 HTTP 接口

以下路径均带前缀 `/composer-autocomplete`。设置快照包含 `settingsReady`、`settingsEpoch`、`settingsRevision`、`enabled`、`predictOnOpen`、`contextTurns`、`memory`。

| 方法和路径 | 输入 | 行为 |
|---|---|---|
| `POST /state` | 首次可传 `{"init":true,"enabled":false,"predictOnOpen":true,"contextTurns":3,"memory":true}`，变更时如 `{"contextTurns":2}` | 返回设置快照。已初始化时忽略后续初始化。轮数只接受 1–5 的整数，开关只接受布尔值 |
| `GET /suggestion` | `?sessionId=…` | 返回设置快照及 `status`、`suggestion`、`error`、`abstained`、`outcome`。可能按规则触发打开会话预测 |
| `POST /provenance` | `{sessionId, kind:"accept", suggestionId, text}` | 匹配当前建议并保存采纳快照。迟到或不匹配时返回 `ignored:true` |
| `POST /dismiss` | `{sessionId,id}` | 撤下匹配建议。清理错误提示可不传 ID |
| `GET /status` | 无 | 返回设置、`promptVersion`、`config`、`present` 及 `sessions`。包含会话标识、模型和错误诊断，避免对外公开 |
| `GET /stats` | 无 | 按 `today`、`totals`、`variants` 展示计数和比率，含 `pricing`、`storage` 和持久化状态 |
| `POST /stats/reset` | `{"action":"reset"}` | 清空全部数字统计。未开启持久化时 `persisted:false`，写盘失败返回 HTTP 500 |

统计文件只存汇总。清空时切换统计代次，不删除草稿，也不让旧预测的迟到结果、采纳、忽略或撤销重新计入。插件的宿主日志只记录事件名与选定元数据，避免写出建议、聊天原文或提供商错误正文。详见 [统计口径与实验](./EXPERIMENT.md)。

## 开发验证

在源码目录执行 `npm run check` 和 `npm test`。合成用例覆盖宿主事件、历史竞态、输入预算、短记忆范围、超时与迟到结果、来源比对、统计重置、拒绝标记、插件槽位、快捷键和窗口同步。真实模型的预测表现与桌面加载需要单独验证。
