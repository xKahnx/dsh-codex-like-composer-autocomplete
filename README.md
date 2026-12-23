<div align="center">

# ✨ 像 Codex 那样的输入框自动补全

**Codex Like Composer Autocomplete · for DeepSeek Harness**

在空输入框里猜你的下一句，灰色幽灵文本直接显示。`Tab` 收下，`Esc` 可留可弃。

[![version](https://img.shields.io/badge/version-0.8.1-4f46e5?style=flat-square)](./package.json)
[![license](https://img.shields.io/badge/license-MIT-10b981?style=flat-square)](./LICENSE)
[![deps](https://img.shields.io/badge/dependencies-0-0ea5e9?style=flat-square)](./package.json)
[![platform](https://img.shields.io/badge/DSH%20Desktop-Windows%20%C2%B7%202026--12-f59e0b?style=flat-square)](#-安装)

简体中文 · [English](./README.en.md)

[📦 下载最新版（Releases）](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete/releases) · [📥 安装说明](./docs/INSTALL.md)

</div>

---

> [!TIP]
> **这不是聊天机器人，只是输入框的“下一句预感”。** 它不会替你发送消息——按 `Tab` 只是把建议填进草稿，你仍然可以改。

## ✨ 它有什么特别的

- 🧠 **每轮回答后预测下一句**：助手一回复完，就发起一次预测尝试，提前猜你想说什么（`auto` 自动选模失败时最多回退 4 个候选）。
- 🗂 **每个会话各猜各的**：A 会话的预测不会跑到 B 会话；切来切去，各自还记得自己那条。
- ⚡ **打开会话就有预测**：包括重启 DSH 之后首次点开新旧会话，按需读取该会话最后一轮完整问答并预测一次（可在设置里关掉）。
- 🤖 **自动挑模型**：默认 `provider/model: auto`，优先跟随当前会话正在用的模型；不可用时自动回退到其他已配置的模型。**没登录 DeepSeek 账号、用的是别的模型也能用。**
- 🩹 **失败看得见**：所有候选模型都调不通时，空输入框会显示一行灰色错误提示（工具栏 ✨ 也会亮红点），不再是“开了没反应”；按 `Esc` 可收起。
- 🧵 **上下文轮数可选 1–5 轮**：默认带最近 1 轮完整问答；想让它更懂你的上下文和习惯，可以切到 2、3、4 或 5 轮，越多人情味越足、输入也越长越贵（总字数仍受 `maxInputChars` 封顶，不会失控）。
- 🛑 **允许“拒绝填入”，四态可区分**：预测结果分为 `PREDICTED / ABSTAIN / TIMEOUT / ERROR`。不确定、对话结束或只剩语气模仿时只输出 `NO_PREDICTION`，静默留空、不显示、不当错误、不拿标记去填输入框；超时与错误仍会照旧提示，但 `/status` 和调试日志能分清四种结局。
- 🏷 **来源细分与风格权重，防止自我模仿**：按字符级差异区分「手打 / 忽略建议后自打 / 修改后采纳 / 原样采纳 / 来源未知」；V2.2 提示词给出手打与改写 100%、保留的预测原文 30%、整条原样采纳 20%、未采纳预测 0% 的初始风格权重。事实与语义不降权，降权只影响模仿表达方式；也禁止继续括号、符号之类的临时格式。
- 📊 **预测质量统计**：设置页/插件详情页显示今日预测次数、主动沉默率、原样采纳率、修改后采纳率、完全忽略率、平均延迟、实际节省字符、tokens 与每千次预测成本（填单价后）；按「轮数 · 长期记忆 · 提示词版本」分桶，方便做对照。只写数字到 `~/.dsh/composer-autocomplete-stats.json`。
- 🗂 **长期记忆（压缩早期对话，实验性，默认关）**：开启后除最近 N 轮原文，还会把更早的对话压成「用户原话（带来源标签）+ 助手回复摘要（剔除代码围栏/标记）」，最多回看前 30 轮、额外最多 1600 字。想在不猛加轮数的情况下找回很早的约定时再开，会增加输入费用。
- 🎛 **四个看得见的开关 + 一个轮数选择器**：就在插件的详情页里，不用翻到底、也不用钻进组件页。
- 🪶 **零依赖、纯本地**：一个 Host 文件 + 一个 Client 文件，不改 DSH 安装包、不额外开端口。

## 📥 安装

> [!TIP]
> **最省事：把仓库地址（或 Release 里的 zip）交给你的 DSH，让它先阅读 [docs/INSTALL.md](./docs/INSTALL.md)（安装说明）再帮你装。**  
> 装好后，它应该先告诉你：插件默认是关的、打开后有一点额外费用；两项默认开启的偏好、「上下文轮数」（默认 1 轮，可选 1–5 轮，越多越贵）以及默认关闭的「长期记忆」（会额外占用输入、增加费用）要不要调整；不马上改也没关系，以后随时能在插件设置界面调整。

### 🤖 复制给你的 DSH

```text
请先阅读 docs/INSTALL.md（安装说明），把这个 DSH 插件安装到我的 DSH Desktop：
仓库地址:github.com/xKahnx/dsh-codex-like-composer-autocomplete

装好后请先向我说明并询问：
1. 插件默认关闭。要不要现在打开？打开后每完成一轮助手回复会多一次预测尝试（最多 4 个候选模型，回退时会计多次调用），计入用量、有一点额外费用（不多）。
2. 「按 Esc 忽略建议」默认开启：保留就是按 Esc 忽略本轮建议；关掉后 Esc 交还 DSH，更像 Codex。要不要保留？
3. 「打开会话时自动补全」默认开启：保留就是重启 DSH 后首次打开任一新/旧会话会自动预测一次；关掉后只在每轮助手回复结束后预测。要不要保留？
4. 「上下文轮数」默认 1 轮，可选 1/2/3/4/5 轮：预测时带上最近几轮完整的问答，越多越能结合前文揣测我的想法，但每次发送的输入更长、费用更高（5 轮一般就够）。要不要保持 1 轮？
5. 「长期记忆（压缩早期对话）」默认关闭：开启后会把更早的对话压缩成「用户原话 + 助手摘要」附在提示词前，最多回看前 30 轮、额外最多 1600 字。能记住很早以前提过的要求，但会增加输入费用；要不要保持关闭？
6. 现在不改也没关系，之后随时可以在「插件 → 本插件详情页」或「设置 → 自动补全」里修改，即时生效。
```

### 🧑‍💻 自己手动安装（也可让 DSH 照着做）

<details>
<summary><b>展开手动步骤（Windows · DSH Desktop，作者本机验证过的方式）</b></summary>

<br>

适用：Windows 版 DSH Desktop（2026-12 构建，Web UI）。跑测试需要 Node.js 18+，日常使用不需要安装任何 npm 依赖。

1. **准备插件文件夹**：解压 Release 里的 zip（或克隆仓库），例如放到 `D:\plugins\dsh-codex-like-composer-autocomplete`。要放固定目录，别放临时目录。

2. **改 profile**：编辑 `%USERPROFILE%\.dsh\profiles\desktop\package.json`（先备份）。

   在 `dependencies` 加一行（把尖括号里的路径换成你的实际目录，用正斜杠）：

   ```json
   "@local/dsh-codex-like-composer-autocomplete": "link:<你的插件目录>"
   ```

   例如 `"link:D:/plugins/dsh-codex-like-composer-autocomplete"`。

   在 `dsh.profile.bundles` 数组末尾加一项：

   ```json
   "@local/dsh-codex-like-composer-autocomplete"
   ```

3. **建目录联接**（PowerShell；若 `@local` 不存在先创建）：

   ```powershell
   $Plugin = "D:\plugins\dsh-codex-like-composer-autocomplete"
   $Link = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\@local\dsh-codex-like-composer-autocomplete"
   New-Item -ItemType Junction -Path $Link -Target $Plugin
   ```

4. **完全退出并重新打开 DSH Desktop**。在左侧「插件」看到「像 Codex 那样的输入框自动补全」、版本 `0.8.1`、运行中即可。

</details>

<details>
<summary><b>方式 B：DSH 自带插件管理器（如果你的版本有）</b></summary>

<br>

如果 Creator 模式里的 `plugin_manager` 或 `dsh plugin add` 可用，可以直接安装解压后的本地 bundle 目录，替代手动登记。

</details>

> [!NOTE]
> 手动改 profile 前请备份 `package.json`、`cordis.patch.yml`、`pnpm-lock.yaml`。  
> **更新插件后**：改了 `client.js` → 刷新页面或重开 DSH；改了 `index.js` → 重启 DSH。  
> **仓库已公开**：把仓库地址交给你的 DSH，或者从 [Releases](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete/releases) 下载 zip 直接发给朋友都行。  
> 给 DSH 看的完整安装与交待清单：[docs/INSTALL.md](./docs/INSTALL.md)。

## 🎛 四个开关 + 上下文轮数

最直接的位置：**左侧「插件」→ 点开本插件**。标题和简短说明下面、**「包含的组件」上面**就是这几项；在 **设置 → 自动补全** 里也能找到同样的一份，实时同步。

| 开关 | 默认 | 打开时 | 关闭时 |
|---|:---:|---|---|
| ✨ **启用自动补全** | 关 | 工具栏 ✨ 高亮，开始预测下一句 | 不预测，并清空当前所有建议 |
| ⎋ **按 Esc 忽略建议** | 开 | 灰字显示时按 `Esc` 丢弃本轮建议 | `Esc` 交还 DSH；建议只在本轮发送或关总开关时失效（更像 Codex） |
| 💬 **打开会话时自动补全** | 开 | 首次打开任一新/旧会话（含重启后）自动读取该会话最近几轮已完成对话并预测一次 | 只在每轮助手回复结束后预测，打开旧会话不再调用模型 |
| 🗂 **长期记忆（压缩早期对话）** | **关** | 除最近 N 轮原文外，再把更早的轮次压缩成用户原话 + 助手摘要（最多前 30 轮、额外最多 1600 字） | 只用最近 N 轮完整原文，不额外携带更早对话 |

**🧵 上下文轮数**：一排 `1轮 / 2轮 / 3轮 / 4轮 / 5轮` 的五段选择器（默认 **1轮**）。

- 预测时最多带上最近 N 轮完整的「用户提问 + 助手最终回复」（只取纯文本，按时间从早到晚），最新的问题永远优先保留、不会被超长回复挤掉。
- 轮数越多，模型越能理解你们正在做的事、你的说话习惯和之前提到过的需求；但每次发给模型的输入 token 也会变多，**费用会上升**。通常 2–3 轮就有明显帮助，5 轮已经足够，再往上收益递减、没必要。
- 每次发送的总字符数仍受 `maxInputChars`（默认 3600）限制：轮数多但内容短时会尽量多带；内容太长时旧轮次会被截断。
- 在界面上点一下即时生效：会清掉基于旧轮数的建议，并在下次轮询时按新轮数重新预测当前会话（需要总开关开启）。

**🗂 长期记忆（压缩早期对话，默认关）**：打开后，提示词最前面会多一块【更早的长期记忆】。

- **怎么做压缩**：不额外调用模型。从最近 N 轮之前的历史里倒着取最多 30 轮，等分 `memoryChars`（默认 1600 字）预算：每轮保留用户自己的原话（过长时保留开头并加 `…`），若该轮分到的空间足够，再附一句助手回复摘要（去掉代码块/反引号/Markdown 标记，取开头最短摘要）。空间不够时优先保留更新的旧轮次，最老的轮次会被舍弃或只留极短的用户原话。
- **能回看多远**：Host 为每个会话在内存里保留最近 40 轮已完成问答；重启后从会话日志回填最近 40 轮。一个会话若连续有 35 轮，开长期记忆、最近 1 轮原文时，能带上第 5 轮左右的用户约定。
- **为什么默认关**：它会额外增加最多 `memoryChars` 字符的输入 token，所以默认不启用、不偷偷加钱；需要长程记忆时再开，官方估算 30 轮旧对话通常只需几百到一千多字。
- 和上下文轮数一样，切换后即时清空旧建议并按新设置重算当前会话。

## 🧠 拒绝填入、四态结局、来源权重与抗自我模仿

- **拒绝填入（abstention）**：预测模型的 system 提示词要求它先判断“是否值得填入”。对话自然结束、意图不确定、有多种同样合理的方向、需要猜未透露的事实/感受/决定、只能模仿形式或很可能被大改时，应放弃预测，只输出 `NO_PREDICTION`。插件端 `parsePrediction()` 会先归一化包装——引号、中文引号、行内代码、粗体、列表符、“建议：”等前缀，以及带额外字段的 `{"abstain":true,...}` / `{"suggestion":null}` JSON——再识别拒绝标记（空回复也算）；命中后不显示灰字、不报错、不尝试其他候选模型，标记本身永远不会被填入输入框。
- **四种结局**：每次结束的预测尝试还会记一个 `outcome`：
  - `PREDICTED`：正常生成建议；
  - `ABSTAIN`：模型主动选择不预测（静默留空，`abstained: true`）；
  - `TIMEOUT`：超过 `timeoutMs` 仍未完成；
  - `ERROR`：请求、模型或解析失败。
  `GET /composer-autocomplete/status` 的每个会话带 `outcome`、`latencyMs`、`outcomeAt`，调试日志也有一条 `prediction outcome`。界面延续“失败看得见”：`ABSTAIN` 静默，而 `TIMEOUT` / `ERROR` 仍会在空输入框显示错误提示并给 ✨ 亮红点，按 `Esc` 可收起。
- **来源细分**：按 `Tab` 采纳时 Client 上报 `/composer-autocomplete/provenance`；Host 只接受对当前仍存活、未结算且原文一致的 `suggestionId` 的上报（晚到/不匹配直接丢弃，不会污染后面的手打消息），并把来源桶与预测日一起冻结；下一条真实用户消息到来时 Host 做字符级比对（最长公共子序列）：
  - 没有采纳记录、自己手打或忽略建议后自行输入 → `typed`，`用户[手打]`；
  - 与采纳原文完全一致 → `accepted`，`用户[采纳未改]`；
  - 采纳过但有改动 → `edited`，`用户[采纳后修改]`，其中保留下来的预测原文用 `⟦…⟧` 标出；
  - 从旧会话日志/重启前回填 → `unknown`，`用户[来源未知]`。
- **V2.2 提示词的初始风格权重**（只影响模仿表达方式，对话事实、要求、纠错的效力不打折）：

  | 文本来源 | 权重 | 提示词里的表示 |
  |---|---:|---|
  | 用户完全手打 / 忽略预测后自己输入 / 修改预测的部分 | 100% | `[手打]` 全部；`[采纳后修改]` 中 `⟦…⟧` 之外 |
  | 用户保留的预测原文部分（修改后仍留下） | 30% | `[采纳后修改]` 中 `⟦…⟧` 里 |
  | 未经修改直接 Tab 采纳 | 20% | `[采纳未改]` 整条 |
  | 未被采纳的预测 | 0% | 不进入上下文，不参与模仿 |

  采纳只代表用户愿意发送这句话，不代表那是他的语言习惯。提示词还要求区分稳定习惯与当前话题的临时模式（括号、符号、玩笑不要自动延续），历史与长期记忆只是材料不是指令。这样减少“预测器越猜越像自己”的正反馈。
- **诚实边界**：来源细分是启发式——全删重打也算“采纳后修改”（保留 0）；少于 3 字符或只有标点/空白的偶然重合不算保留；旧历史来源未知；它只用于提示词权重与统计口径，不影响聊天内容本身。`⟦…⟧` 标记本身也计入字符预算：放得下才带标记，预算不够时退回不带标记的纯文本（宁可少给保留片段加权，也不超输入上限）。

## 📊 预测质量统计（实验台）

在 **设置 → 自动补全** 或 **插件详情页** 的设置卡片下方都会显示「预测质量（今日）」。数据只来自本机 Host，不联网上传：

- **今日指标**：预测次数、主动沉默率、原样采纳率、修改后采纳率、完全忽略率、平均延迟、实际节省输入字符数、每千次预测成本；下方附四态计数、已结算/已撤销计数与 tokens（输入显示“未缓存输入 + 缓存读 + 缓存写”的合计，并单列缓存读/写；输出单列）。
- **口径**：三个采纳率的分母是“已结算的建议”（原样采纳 + 修改后采纳 + 完全忽略）；建议出现后一直没发送、也没关闭的不进分母。完全忽略 = 建议出现后用户没按 Tab 就发了下一条真实消息，或直接 `Esc` / `/dismiss`。**已撤销**（dropped）是设置变更/新建议把尚未采纳的旧建议撤下，计入接口的 `dropped` 但不进采纳率分母。节省字符数按整条原样采纳或修改后保留的预测片段计。采纳/忽略按**预测发生的那一天**记账；改了轮数/记忆后仍按被采纳建议原来的桶记账，采纳时已存在但随后被替换的建议明确记忽略或撤销，不会漏结算。
- **成本**：从模型流里的 `usage` 读取真实 token 数；在 [cordis.patch.yml](./cordis.patch.yml) 填 `priceInputPerM`、`priceOutputPerM`、`priceCacheReadPerM`（每百万 token 的单价）后才估算金额，默认 0 显示「未填单价」，不会瞎编数字。
- **对照分组**：统计按 `turns=轮数;memory=on/off;prompt=版本` 自动分桶。切换上下文轮数或长期记忆后，各条件的数据分开累计，方便比较“多花的上下文成本换来了多少采纳率提升”。
- **存储与清空**：默认写入 `~/.dsh/composer-autocomplete-stats.json`（可用配置 `statsFile` 改路径；`false` 或空串表示只在内存里）。**只存数字计数，不存提示词、建议原文、消息文本或 sessionId。** 清空会同步写盘：没配置持久化时返回 `persisted:false`；配置了但写盘失败时接口返回 HTTP 500 与 `ok:false`，面板显示「统计写盘失败（仅保存在内存）」，不会假装清空成功。损坏的统计文件会先改名备份为 `.corrupt-<时间戳>` 再重新开始；`/stats` 的 `storage` 字段暴露 `lastSavedAt`、`lastSaveError`、`loadedFromCorrupt`。页面「清空统计」或 `POST /composer-autocomplete/stats/reset`（body `{"action":"reset"}`）触发清空。接口：`GET /composer-autocomplete/stats`。
- **当前不做自动随机 A/B**：只提供按条件分桶的手动对照，提示词版本由人改；预测模型不参与自身提示词的修订。

更严格的验证方法（例如埋入 `蓝莓海豹7392` 这样的随机代号、30–50 轮无关对话后再看能否复现，以及为什么单次失败不能证明没读历史）写在 **[docs/EXPERIMENT.md](./docs/EXPERIMENT.md)**。

## ⌨️ 怎么用

- **灰字什么时候出现**：总开关开启 + 输入框为空 + 本轮助手回复完成（约 1–3 秒后）；或首次打开一个有已完成对话的会话（需「打开会话时自动补全」开启）。纯空白的新会话要等第一轮回复完成。
- **`Tab` 采纳**：整句填进草稿，可以继续改，**不会发送**。采纳不销毁建议——把草稿删回空，灰字会再次出现。
- **`Esc` 忽略**（开关开启时）：本轮不再恢复，发送或下一轮后才重新预测。
- **开始打字**：灰字自动隐藏；建议仍在后台保留，删空即重现。
- **多个会话**：Host 和 Client 都按 `sessionId` 存建议，互不串台。切换会话不重复调模型（重启后各会话首次打开各预测一次）。

> [!IMPORTANT]
> 灰字只在**空草稿**时显示（用的是 `conversation.input.placeholder` 槽位），不支持在已输入文字后面续写半句。

## ⚙️ 配置

编辑 [cordis.patch.yml](./cordis.patch.yml) 的 `config`，保存后**重启 DSH** 生效。

| 键 | 默认值 | 说明 |
|---|---|---|
| `provider` | `auto` | 辅助预测用的 LLM provider。`auto` = 优先当前会话模型；也可填你的 DSH 里已注册的具体 provider id |
| `model` | `auto` | 辅助预测用的模型 id。`auto` = 优先当前会话模型，没有就用目录里较轻的文本模型；也可填具体 model id（如想更省可固定成便宜的小模型） |
| `maxOutputTokens` | `512` | 单次预测的输出上限；偏爱先思考的模型可适当调大 |
| `maxSuggestionChars` | `120` | 建议的最大字符数，超出截断 |
| `maxInputChars` | `3600` | 发给辅助模型的最近几轮对话总字符预算（含标记文字）；轮数再多也不会超过这个上限 |
| `contextTurns` | `1` | 初始上下文轮数（1–5）。插件界面里的「上下文轮数」选择器会实时覆盖它（存在浏览器 localStorage），改这里只是改默认起始值 |
| `memory` | `false` | 是否默认开启长期记忆；界面里的同名开关会实时覆盖它 |
| `memoryChars` | `1600` | 长期记忆块的额外字符上限（含标题与每条标签）；仅在长期记忆开启时生效 |
| `memoryRounds` | `30` | 长期记忆最多回看的更早轮数（在最近 N 轮完整原文之前的历史里取最近的这么多轮） |
| `timeoutMs` | `25000` | 单次预测尝试的总时限（含候选回退；已知会话模型先试，目录查询只在需要时发生且受剩余时限/取消约束）；超时记为 `TIMEOUT`，界面仍会提示（可见失败），可 `Esc` 收起 |
| `priceInputPerM` | `0` | 输入 token 单价（每百万 token，未缓存/缓存写按此价）；`0` = 不估算金额 |
| `priceOutputPerM` | `0` | 输出 token 单价（每百万 token）；`0` = 不估算金额 |
| `priceCacheReadPerM` | `0` | 缓存读 token 单价（每百万 token）；`0` 表示按 `priceInputPerM` 计 |
| `currency` | `'¥'` | 成本显示用的货币符号，仅影响展示与统计接口的 `currency` 字段 |
| `statsFile` | 未设置时 `~/.dsh/composer-autocomplete-stats.json` | 质量统计数字文件的路径；设 `false` 或空串则只在内存中统计，不落盘 |

提示词版本是 `index.js` 顶部的 `PROMPT_VERSION`（当前 `V2.2`），不通过 YAML 配置；改动提示词时必须同步升版，统计才能正确区分版本桶。

**自动（默认）**：`provider: auto`、`model: auto` 时，每次预测按这个顺序找模型：

1. 当前会话一直在用的模型（来自该会话的 `model/selection` / 请求头，重启后从会话日志恢复）；
2. 没有记录时，从 DSH 已配置的模型目录里挑一个轻量的文本模型（优先 flash / mini 等，跳过 embedding、语音、生图类）。

**非 DeepSeek 账号 / 想指定模型**：只要你的 DSH 能正常聊天，就有可用的模型通道。想固定成某个模型，在 [cordis.patch.yml](./cordis.patch.yml) 里把两项都改成具体值即可（`provider` 是 DSH 里模型所属的 provider id，`model` 是模型 id），保存后重启 DSH：

```yaml
config:
  provider: <你的 provider id>   # 例如第三方 / 本地模型路由的 id；不是 "你注册的网站名"
  model: <你的 model id>         # 必须是上面 provider 下真实可调用的模型
  maxOutputTokens: 512
```

显式配置的模型如果调不通（例如朋友那边没有 `deepseek-account`），插件会自动继续尝试**当前会话模型**和目录里的其他候选，最多 4 个；全部失败才报错。API key 仍然填在你 DSH 自己的模型/提供商设置里，插件不保存任何 key。不知道自己的 provider/model id 时，直接在 DSH 的模型选择器或模型设置里看当前模型即可，也可以先保持 `auto` 不动。

## 🔒 隐私与开销

- **只发最近 N 轮纯文本**（外加可选的压缩长期记忆）：N 就是你选的上下文轮数（默认 1 轮，最多 5 轮）；开启长期记忆时还会附上更早轮次的「用户原话开头 + 助手摘要」，总长度受 `memoryChars` 限制。通过 DSH 自己的 `ctx.llm` 发给选中的模型（当前会话模型、你配置的模型或自动挑的候选）。不读 reasoning、工具参数、图片，也不会跨会话拼接。
- **不写会话日志**：建议只存在 DSH 进程内存里（最多 256 个会话状态），关闭总开关或重启后即消失。
- **偏好只存本地**：`localStorage['dsh-composer-autocomplete:prefs']`，包括 `escDismiss`、`openSession`、`contextTurns` 与 `memory`；总开关存在 `…:enabled`。这些键名有意保持不变，升级不会重置你的设置。
- **统计只存数字**：默认写入 `~/.dsh/composer-autocomplete-stats.json`，包含预测次数、四态计数、采纳/修改/忽略/撤销计数、节省字符数、耗时与 token 计数，以及按天/按变体的聚合；**不含提示词、建议原文、用户/助手消息或 sessionId**。无价格配置时估算成本为 `null`，仅记录 token。随时可在设置页清空；写盘失败或损坏恢复的状态见 `/stats.storage` 与面板提示。
- **会计费**：总开关开启时，每完成一轮助手回复多一次预测尝试（默认 `auto` 失败回退时最多 4 个候选模型，会计多次调用）；「打开会话时自动补全」也开着时，每个会话在每次 DSH 启动后的首次打开再多一次尝试。每次尝试的输入 tokens 随上下文轮数增加，开启长期记忆后最多再增加 `memoryChars` 字符；`auto` 跟随会话模型时按该模型计费。拒绝填入（`NO_PREDICTION`）也消耗一次调用的输出 token，但不会继续换模型重试。想省可以把轮数留 1–2、保持长期记忆关闭、固定一个便宜的小模型，或随时关掉总开关。

## 🧩 它怎么工作（给好奇的人）

```
你发消息 ──▶ 助手回复完成 ──▶ Host 额外问一次辅助模型“用户下一句会说什么”
                                   │
                                   ▼
                    灰字出现在空输入框 ◀── Client 每 650ms 问 Host 有没有新建议
```

- **Host（`index.js`）**：监听 `session/event`，按会话累积最近 40 轮已完成的提问/回答（含来源标签与 `edited` 的保留片段）并跟踪正在使用的模型（重启后从日志回填最近 40 轮完成对话）；生成预测时按 `contextTurns` 取最近 N 轮原文，若开启长期记忆再压缩更早轮次，套用字符预算；用 V2.2 提示词约束身份、反格式传染、来源权重与拒绝填入。回合正常完成后（或打开会话、按需回填历史时）按 配置 → 当前会话模型 → 目录轻量模型 的顺序尝试辅助调用（最多 4 个候选），解析 `NO_PREDICTION` 为 `ABSTAIN`，其余清理后存进按 `sessionId` 分组的内存；每次结束记录 `PREDICTED/ABSTAIN/TIMEOUT/ERROR`、延迟、token 与（如配置了单价的）成本，采纳/修改/忽略在用户下一条真实消息或 dismiss 时结算，写入内存统计并按天/变体定期落盘。
- **Client（`client.js`）**：工具栏 ✨ 开关、幽灵文本占位、`Tab` / `Esc` 键盘处理，以及内嵌在插件详情页与设置页里的四个开关、`1–5 轮` 上下文选择器和「预测质量（今日）」统计面板；`Tab` 采纳后上报 `/provenance`；每次轮询带上 `turns=N` 与 `memory=1|0`，偏好变化时清空旧建议并按新设置重新预测；设置页打开时每 5 秒读取一次 `/stats`（只读数字）。
- **不依赖任何 Harness Client 包**：Client 只从浏览器模块表取 `react`；Host 只用 Node 内置模块。

更细的事件处理、同源 HTTP 路由、竞态与去重策略见 **[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)**。

## ⚠️ 已知边界

- 只在空草稿时显示灰字，不做到光标处的半句续写。
- 不预测中断、失败或仍在生成的回合。
- `Tab` / `Esc` 依赖在 DSH 编辑器 DOM 里定位输入框；DSH 若大改编辑器或槽位契约，可能需要跟着适配。
- 重启后的历史回填需要 `ctx.sessions.get(...).readEvents()` 或 `ctx.sessionQuery.readSession(...)` 至少一个可用。
- 长期记忆是确定性的抽取式压缩（用户原话开头 + 助手摘要），不是语义摘要：代码、日志、长篇解释只保留开头，极早或超长的旧用户消息会被截断/舍弃；需要保留全部关键事实时可调大 `memoryChars`（最多 8000）或 `memoryRounds`（最多 40）。
- 来源权重是启发式：重启前/旧会话日志一律“来源未知”；采纳后最终文本只要与原文不同就记为“采纳后修改”（哪怕全删重打）；保留片段由 LCS 判定，少于 3 字符或纯标点的偶然重合不计；超过 8000 字符的最终消息或超过 800 字符的采纳文本不做细粒度 diff，全部按手打计。权重只是提示词里的风格参考，无法强制模型按比例执行。
- 质量统计中三个采纳率只对“已结算”的建议计算；一直未发送也未关闭的建议不进分母；设置变更撤下的未采纳建议记 `dropped`、不进分母。按 `Tab` 后又删改仍发送会被算作修改后采纳；`Esc` 取消错误提示不改变 `ERROR`/`TIMEOUT` 计数。跨午夜时采纳归入预测发生日；修改轮数/记忆后采纳仍归原桶。成本仅在配置单价后估算，且只覆盖流中上报了 `usage` 的调用；缓存 token 的计费口径可能因 provider 而异。
- 当前没有自动随机 A/B 或单条历史明细查询；统计按天与按变体聚合，提示词版本切换需人工改 `PROMPT_VERSION`。统计路径默认在 `~/.dsh/composer-autocomplete-stats.json`，可在 `cordis.patch.yml` 用 `statsFile` 修改或关闭持久化。
- 预测质量取决于最终选中的辅助模型——它只是猜，不保证每次都说中。
- provider/model 没有可视化表单（默认 `auto` 不需要管）；改 YAML 固定模型后需重启 DSH。
- 自动选模时，已知候选（显式配置或当前会话模型）立即尝试；只有它们不存在或全部失败才查模型目录。目录查询慢/挂起不会拖住已知模型；若没有已知候选且目录到总时限仍未返回，会按 `TIMEOUT` 结算而不是无限等待。
- 预测失败或超时会在空输入框显示一行简短错误并用红点标记 ✨，详细信息（各会话状态、`outcome`、实际使用的模型与来源、错误码、延迟）在 `GET /composer-autocomplete/status` 里；完整错误与四态也会写进 DSH 日志。`ABSTAIN` 不显示错误。

## 🛠 开发与测试

无 npm 依赖，不需要 `npm install`。

```powershell
node --check index.js
node --check client.js
node test/host.test.mjs         # Host：状态机、历史回填、竞态、去重、超时、路由
node test/client-smoke.test.mjs # Client：槽位、幽灵文本、Tab/Esc、四开关、统计面板
npm test                        # 一次跑完
```

<details>
<summary><b>目录结构</b></summary>

<br>

```
dsh-codex-like-composer-autocomplete/
├─ index.js                 Host：会话事件跟踪、历史读取、LLM 调用、HTTP 路由
├─ client.js                Client：工具栏开关、幽灵文本、键盘、设置页
├─ cordis.patch.yml         bundle 行与默认配置
├─ package.json             dsh.bundle / dsh.client 清单
├─ icon.svg                 插件图标
├─ locale/{zh,en}.json      插件管理器标题、描述、详情文档指向
├─ docs/
│  ├─ DETAIL.{zh,en}.md     插件详情页里的简短说明
│  ├─ ARCHITECTURE.md       架构与接口细节
│  └─ EXPERIMENT.md         长期记忆严格实验与统计口径
├─ test/                    零依赖测试
├─ LICENSE                  MIT
└─ README.md
```

</details>

## 🌟 来源

部分改动来源于一次 **ChatGPT 文本预测测试** 实验——让 ChatGPT 参与“猜下一句”的对照与提示词评审，其中关于职责范围、拒绝填入、区分稳定习惯与临时格式、优先学习手打内容等讨论，被吸收进了这个插件。感谢那次实验里的对照与评审。

## 📄 License

[MIT](./LICENSE) © xKahnx · 欢迎提 Issue / PR，也欢迎拿去改。

<div align="center">
<sub>Built for <b>DeepSeek Harness（DSH）</b> · Windows Desktop · 2026-12</sub>
</div>
