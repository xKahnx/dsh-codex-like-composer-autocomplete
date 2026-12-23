# 安装说明（给 DSH / 其他 AI 宿主看的版本）

> 这份文档写给**被用户要求安装本插件的 DSH（或别的 AI 助手）**，也适合人类阅读。
> 如果你就是那位用户：把仓库地址或 Release 里的压缩包交给你的 DSH，让它先读完这份文档再动手。

## 给安装助手的任务清单

1. 确认环境并找到插件目录（解压 zip 或克隆仓库）。
2. 按下面的步骤安装到用户的 DSH Desktop。
3. 验证插件已加载。
4. **安装完成后，必须主动向用户交代默认值、费用与可选项**（见「装好后必须告诉用户的事」），并询问是否现在调整。不要装完就沉默。

---

## 1. 前提与环境

- 目标：**Windows 版 DSH Desktop**（2026-12 构建，Web UI 上开发验证）。profile 目录通常是 `%USERPROFILE%\.dsh\profiles\desktop`。
- 插件包名：`@local/dsh-codex-like-composer-autocomplete`，版本 `0.8.1`。
- **零第三方依赖**：Host 只用 Node 内置模块，Client 只从浏览器模块表取 `react`。不需要 `npm install`，不需要构建步骤，不要修改 DSH 安装目录本身。
- 仓库是**公开仓库**：可以直接读取仓库地址 `github.com/xKahnx/dsh-codex-like-composer-autocomplete`，也可以使用 `Releases` 里的附件 `dsh-codex-like-composer-autocomplete-0.8.1.zip` 离线安装。
- 运行测试需要 Node.js 18+（可选）。

## 2. 安装步骤

1. **放置插件目录**：把 zip 解压或把仓库克隆到一个**固定目录**，例如 `D:\plugins\dsh-codex-like-composer-autocomplete`（不要放临时目录，DSH 通过 `link:` 指向它）。解压后应直接看到 `package.json`、`index.js`、`client.js`、`cordis.patch.yml`。

2. **备份 profile 文件**（在 `%USERPROFILE%\.dsh\profiles\desktop` 下）：`package.json`、`cordis.patch.yml`、`pnpm-lock.yaml`。

3. **登记 bundle**（以 `D:\plugins\dsh-codex-like-composer-autocomplete` 为例，路径按实际替换，JSON 中使用正斜杠）：
   - 在 profile 的 `package.json` → `dependencies` 中添加：
     ```json
     "@local/dsh-codex-like-composer-autocomplete": "link:D:/plugins/dsh-codex-like-composer-autocomplete"
     ```
   - 在 profile 的 `package.json` → `dsh.profile.bundles` 数组末尾追加：
     ```json
     "@local/dsh-codex-like-composer-autocomplete"
     ```
   - 如果该 DSH 提供 Creator 模式的 `plugin_manager`（`install_bundle`）或等价的 `dsh plugin add`，可用它安装解压后的本地 bundle 目录，效果等价，可跳过手动编辑。

4. **建立目录联接**（PowerShell；若 `@local` 不存在先创建）：

   ```powershell
   $Plugin = "D:\plugins\dsh-codex-like-composer-autocomplete"
   $Link = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\@local\dsh-codex-like-composer-autocomplete"
   New-Item -ItemType Junction -Path $Link -Target $Plugin
   ```

5. **完全退出并重新打开 DSH Desktop**（不是只刷新页面）。插件作为 bundle 在启动时加载。

6. **如果用户以前装过旧名字**（`@local/dsh-composer-autocomplete`、`@local/codex-like-composer-autocomplete` 或旧目录联接），请先让用户确认，再把旧条目从 `dependencies`、`dsh.profile.bundles` 和 `node_modules\@local\` 中清理掉，避免重复或加载到旧代码。本地存储键没有改，所以用户的开关偏好会保留。

7. **验证**：
   - 左侧「插件」里出现 **像 Codex 那样的输入框自动补全**（English：Codex Like Composer Autocomplete），版本 `0.8.1`，状态运行中；
   - 插件详情页的简短说明下方、包含的组件上方，直接有 **启用自动补全 / 按 Esc 忽略建议 / 打开会话时自动补全 / 长期记忆（压缩早期对话）** 四个开关、`1–5 轮` 上下文选择器，以及下方「预测质量（今日）」统计面板；
   - 输入框左侧工具行有 ✨ 按钮。
   - 可选自检：在插件目录运行 `node test/host.test.mjs` 与 `node test/client-smoke.test.mjs`。

## 3. 装好后必须告诉用户的事

安装完成后，请用简洁的中文向用户说明以下几点，并**询问是否现在调整**（不要擅自替用户打开或关闭，除非用户明确回答）：

> 插件装好了，目前**默认是关闭的**（「启用自动补全」默认关）。要不要现在打开？打开后，每完成一轮助手回复会发起一次预测尝试（默认 `auto` 最多回退 4 个候选模型，实际调用次数以日志/统计里的 `modelCalls` 为准），会计入你的模型用量，**有一点额外费用，不过不多**（重启 DSH 后首次打开会话的预测也会各算一次）。
>
> 另外两项开关默认是开启的，要不要保留？
> 1. **按 Esc 忽略建议**：保留 = 灰字显示时按 `Esc` 忽略本轮建议；不保留（关掉）= `Esc` 交还 DSH，更像 Codex，建议只在本轮发送消息或关闭总开关时失效。
> 2. **打开会话时自动补全**：保留 = 重启 DSH 后首次点开任一新、旧会话，会自动读取该会话最近几轮已完成对话并预测一次；不保留（关掉）= 只在每轮助手回复结束后预测，打开旧会话不会调用模型。
> 3. **上下文轮数**：默认 **1 轮**，可选 1 / 2 / 3 / 4 / 5 轮。轮数 = 预测时带最近几轮完整的「你问 + 助手答」；越多越能结合前文和历史需求揣测你的想法，但每次发送的输入更长、**费用更高**，一般 5 轮就到顶了、再多收益不大。要不要保持 1 轮？
> 4. **长期记忆（压缩早期对话）**：默认**关闭**。开启后除了最近 N 轮原文，还会把更早的对话压成「你的原话 + 助手回复摘要」附在提示词前，最多回看前 30 轮、额外最多 1600 字；能记住很早提过的要求，但会增加输入费用。要不要保持关闭？
>
> 现在不改也没关系，之后随时可以在 **插件 → 本插件详情页** 或 **设置 → 自动补全** 里修改，即时生效；工具栏的 ✨ 按钮也是同一个总开关。另外，只有你把输入框草稿清空时才显示灰字，按 `Tab` 采纳（只填草稿、不会发送）。

说明时请同时提到：

- **开销**：总开关打开后，每完成一轮助手回复产生一次额外预测尝试（候选回退最多 4 个模型，可能产生多次调用）；「打开会话时自动补全」也开着时，每个会话在每次 DSH 启动后的首次打开再产生一次。金额取决于选中的模型（默认 `auto` 跟随当前会话模型）、上下文轮数（默认 1 轮，最多 5 轮；最近对话输入含标签/来源标记受 `maxInputChars` 默认 3600 字封顶）以及长期记忆（默认关；开启后整块含换行最多再占 `memoryChars` 默认 1600 字）。通常很少，但会累计；想省可以把轮数保持 1–2、保持长期记忆关闭、固定一个便宜的小模型。
- **自动选择模型**：默认 `provider: auto`、`model: auto`，**不需要登录 DeepSeek 账号**——只要 DSH 能正常聊天，插件就用当前会话在用的模型（从会话的 `model/selection` / 请求头得知，重启后从日志恢复）；没有记录时，从 DSH 模型目录里挑轻量的文本模型。若用户固定了 `provider/model` 但调不通，会自动回退到当前会话模型和目录里的其他候选，最多试 4 个。
- **失败提示与四态**：每次结束的预测尝试分为 `PREDICTED / ABSTAIN / TIMEOUT / ERROR`。全部候选失败（`ERROR`）或超时（`TIMEOUT`）时，空输入框会显示 `⚠ 自动补全暂不可用：<原因>`，工具栏 ✨ 上有一个红点，按 `Esc` 可收起；`ABSTAIN` 是模型主动放弃，静默留空、不报错（包括被引号/粗体/前缀/带额外字段 JSON 包装的 `NO_PREDICTION`，都会被归一化识别）。已知的显式/会话模型先尝试，目录只在其缺失或失败后懒加载且受剩余超时约束。详细信息在 `GET /composer-autocomplete/status`（每个会话的 `outcome`、`latencyMs`、`resolved`、`sessionModel`、`error`）和 DSH 日志里。
- **拒绝填入、来源权重与统计**：提示词允许模型判断不值得填入时只输出 `NO_PREDICTION`，插件识别后静默留空（不显示、不报错、不重试）；用户按 `Tab` 采纳并发送后，Host 只接受对当前存活建议的合法上报，做字符级比对，消息来源标成「手打 / 采纳未改 / 采纳后修改 / 来源未知」，修改过的保留片段用 `⟦…⟧` 标出；V2.2 提示词的初始风格权重为手打/改写 100%、保留的预测原文 30%、整条原样采纳 20%、未采纳预测 0%（只影响风格模仿，事实语义不降权）。下方统计面板按天与「轮数 · 长期记忆 · 提示词版本」分桶显示预测次数、四态、三种采纳率、已撤销计数、延迟、节省字符、tokens（输入含缓存读写）与成本估算（需在配置里填每百万 token 单价）；采纳归入预测发生日与产生它的原桶。详见 README。
- **隐私**：只有最近 N 轮（N 为用户所选的上下文轮数，默认 1、最多 5）真人提问与助手回复的纯文本，外加用户选择开启长期记忆时的压缩旧对话（用户原话 + 助手摘要，整块含换行最多 `memoryChars` 字符）会发给最终选中的模型；不读取 reasoning、工具参数、图片或其他会话，也不会写入会话日志。统计默认写在本机 `~/.dsh/composer-autocomplete-stats.json`，只含数字计数与耗时/token 汇总，不含提示词、建议原文、消息文本或 sessionId，可在界面点「清空统计」。写盘失败或统计文件损坏会在面板与 `/stats.storage` 提示，损坏文件先备份为 `.corrupt-*`；API key 只存在用户自己的 DSH 模型配置里，插件不接触。

## 4. 非 deepseek-account 用户：怎么改 provider / model

插件**不要求**用户登录 DeepSeek 账号。但如果你想手动指定模型（例如想固定一个更便宜的、或用的是第三方 / 中转 / 本地模型），按下面做：

1. **找到要改的文件**：插件目录（DSH 的 `link:` 指向的**实际文件夹**，不是 profile 的 `node_modules` 联接）里的 `cordis.patch.yml`。
2. 打开它，找到 `config:`，把 `provider` 和 `model` 改成**具体值**（两者都填；只填一个而另一个留 `auto` 虽然支持，但不推荐）：

   ```yaml
   - insert:
       - id: composer-autocomplete
         name: '@local/dsh-codex-like-composer-autocomplete'
         config:
           provider: <你的 provider id>   # 改成具体值
           model: <你的 model id>         # 改成具体值
           maxOutputTokens: 512           # 爱先思考的模型可适当调大
           maxSuggestionChars: 120
           maxInputChars: 3600
           timeoutMs: 25000
   ```

3. **这两个值怎么填**：
   - `provider` 是用户 DSH 里模型路由的 **provider id**（在你的 DSH 模型设置 / 模型选择器里显示的提供商标识），填它本身，**不是**官网域名、也不是 API 地址。
   - `model` 是那个 provider 下**真实可调用的 model id**（就是平时聊天选用模型时的标识）。不要凭猜测写名字；照 DSH 模型设置里的原样抄。
   - 如果不知道自己 DSH 的 id，先**什么都别改，保持 `auto`**：插件会自动用当前会话正在用的模型，通常无需任何配置。
   - API key / 登录凭证仍然填在用户 DSH 自己的模型或提供商设置里（加密存储），插件不读取、不保存，也不要写进 `cordis.patch.yml`。
4. **保存后完全重启 DSH Desktop**（改了 Host 配置只刷新页面不够）。
5. **验证**：打开「启用自动补全」，完成一轮对话看是否出现灰字。若仍不行：
   - 看空输入框的 `⚠` 提示（包含错误码与尝试过的模型；按 `Esc` 收起）；
   - 或打开 `GET /composer-autocomplete/status`：`sessions[].error` 是错误原因，`resolved` 是实际成功的模型及来源（`config` / `session` / `catalog`），`sessionModel` 是当前会话记录的模型；
   - 常见错误码：`NO_ADAPTER`（没有这个 provider 路由 / provider id 写错）、`MISSING_CREDENTIAL` / `AUTH`（没登录、key 无效或过期）、`ACCOUNT_QUOTA` / `RATE_LIMIT`（额度不足或限流）、`NO_MODEL`（没找到可用模型）。`EMPTY` 不是错误，是模型认为没有值得预测的下一句。
   - 对于第三方/本地模型：确保用户 DSH 本身能正常对话调用它；有些推理模型会先消耗很多 token 思考，如果总是没有文字建议，把 `maxOutputTokens` 调到 `1024` 左右再重启。
   - 想看预测质量：打开设置页或插件详情页下方的「预测质量（今日）」；接口 `GET /composer-autocomplete/stats`。要显示每千次预测成本，在 `cordis.patch.yml` 填 `priceInputPerM` / `priceOutputPerM` / `priceCacheReadPerM`（每百万 token 单价）。更严格的长期记忆验证方法见 [EXPERIMENT.md](./EXPERIMENT.md)。

## 5. 常见问题

| 现象 | 处理 |
|---|---|
| 插件列表里看不到 / 还在显示旧名字 | 确认 profile 的 `dependencies`、`dsh.profile.bundles` 与 Junction 都指向新包名和新目录，然后**完全退出并重开** DSH |
| 四个开关在设置里但没在插件详情页 | 旧版 Client bundle 或旧版 DSH：重启/刷新，确认运行的是 0.8.1；插件详情页应注册 `plugins.bundle.config` |
| 开关打开但一直不出灰字 | 输入框必须是空草稿；助手上一轮要正常完成；看输入框是否有 `⚠` 提示，或查 `/composer-autocomplete/status` 的 `error`。默认 `auto` 会用当前会话模型；若手动固定了 `provider` / `model`，按第 4 节核对 id 并重启 |
| 空输入框出现 `⚠ 自动补全暂不可用：…` / ✨ 有红点 | 所有候选模型都调不通。提示里带错误码和试过的模型；按 `Esc` 可收起。按第 4 节检查 provider/model、登录状态、额度；改完重启 DSH |
| 出现灰字但不是想要的风格 | 让用户到插件详情页或设置里调整开关即可，无需改代码 |
| 用户想彻底卸载 | 移除 profile `dependencies` 与 `dsh.profile.bundles` 里的 `@local/dsh-codex-like-composer-autocomplete`，删除 `node_modules\@local\` 下对应 Junction，重启；可选删除插件目录 |

## 6. 更新插件后

- 改了 `client.js` / 说明文档：刷新页面或重开 DSH Desktop；
- 改了 `index.js` / `cordis.patch.yml` / `locale`：重启 DSH Desktop。
- 偏好键 `dsh-composer-autocomplete:enabled` 和 `dsh-composer-autocomplete:prefs`、路由 `/composer-autocomplete/*` 保持稳定，升级不会重置用户设置。
