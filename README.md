# <img src="./icon.svg" width="30" height="30" alt=""> 像 Codex 那样的输入框自动补全

DeepSeek Harness（DSH）桌面插件。助手回复后，空输入框里会用一行灰字提示你可能想说的下一句。**按 <kbd>Tab</kbd> 只填入草稿，发送由你决定。**

**[下载 v0.8.3 ZIP](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete/releases/download/v0.8.3/dsh-codex-like-composer-autocomplete-0.8.3.zip)**　·　[安装指南](./docs/INSTALL.md)　·　[更新记录](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete/releases)　·　[English](./README.en.md)　·　[MITNC-1.0](#许可证)

> 助手刚列出三条徒步路线，输入框里出现一句灰字。
>
> *按难度排一下。*
>
> 按 <kbd>Tab</kbd> 后，可以把「难度」改成「车程」再发送。下次预测会参考你发出的那一句。

## 开始使用

1. **安装**　将 ZIP 解压到固定目录，按[安装指南](./docs/INSTALL.md)登记插件，完全退出并重开 DSH Desktop。支持 Windows 桌面版，无需安装 npm 依赖。
2. **开启**　在输入框旁点 ✨，或进入「设置 → 自动补全」。新装默认关闭，启用后会额外调用模型，可能产生费用。
3. **试一句**　等助手正常回复完，输入框空着时，有合适的建议就会显示为灰字。

<kbd>Tab</kbd> 填入草稿　·　<kbd>Esc</kbd> 忽略本条　·　直接打字隐藏灰字

<details>
<summary>让 DSH 帮你安装（展开复制）</summary>

复制下面这段话，发给 DSH。

```text
请先读 docs/INSTALL.md，帮我安装这个 DSH Desktop 插件。
https://github.com/xKahnx/dsh-codex-like-composer-autocomplete
请核对版本和现有联接，备份配置。安装后确认版本，说明设置入口和额外模型用量。
首次启用或更改偏好前，请先问我。
```

</details>

## 预测会参考哪些内容？

默认只看当前会话。假设刚聊完第 10 轮，下一次预测会这样取材。

| 对话范围 | 用途 | 默认上限 |
| :--- | :--- | ---: |
| 第 8–10 轮 | 最近 3 轮问答，长消息保留首尾 | 3600 字符 |
| 第 2–7 轮 | 再往前最多 6 轮，在本地摘录，优先保留你的原话 | 600 字符 |
| 第 1 轮和其他会话 | 不参与这次预测 | — |

**短记忆**会把每轮约四分之三的篇幅留给你的话。摘录无需额外请求模型，预测时会随近期问答一起发送。两段上限都包含标签和换行。

**0.8.3 更重视你亲手写的内容。** 比如你已经说过「先别发」，即使助手提议发送，插件也会尝试拦下「好，发吧」之类的建议。它也会检查近期采纳过的长句，减少重复。规则有局限，发送前请看一眼草稿。

<details>
<summary>按过 Tab 或重启 DSH 后，预测能分清是谁写的吗？</summary>

- 发送后，插件会对照建议和最终消息，标记手打、原样采纳或修改后采纳。篇幅允许时用 `⟦…⟧` 标出保留的片段。标记只供预测使用，聊天记录保持原样。
- 原样采纳的建议进入短记忆后，只留下来源标签和简短回复。若确认原文来自 Tab，且末尾只追加了可识别的括号疑问、拒绝或犹豫，插件会跳过这次预测，后续只摘录手打批注。
- 重启后，开启「打开会话时自动补全」可以从该会话的历史记录重建上下文。旧消息的输入来源标为未知。关闭这项时，从新完成的问答开始积累。

</details>

## 设置

在「设置 → 自动补全」或插件详情页调整。升级保留已保存的偏好，只有缺失项才采用新默认值。

| 设置 | 首次默认 | 作用 |
| :--- | :---: | :--- |
| 启用自动补全 | 关 | 与工具栏同步。关闭后取消预测并撤下灰字 |
| 按 Esc 忽略建议 | 开 | 关闭后由 DSH 处理该键 |
| 打开会话时自动补全 | 开 | 打开已有问答的会话时尝试预测 |
| 上下文轮数 | 3 轮 | 可选 1–5 轮，共用近期问答的字符上限 |
| 短记忆 | 开 | 关闭后只发送选定的近期问答 |

修改轮数或短记忆会撤下旧建议。若开启了打开会话时预测，插件可能立即重新预测。多个窗口共享同一宿主的预测设置。

## 隐私与用量

- **发送内容**　仅使用当前会话已完成问答的文本，排除未发送的草稿、推理块、工具参数和图片。默认先尝试当前会话模型，失败时可能切换候选。
- **费用**　一次预测最多尝试 4 个候选。每个收到请求的服务商都可能计费，包括最终留空、取消或超时的请求。启用前请确认哪些服务可以接收对话文本。
- **统计**　插件详情页显示采纳率、延迟和 token 用量。默认只在本地保存汇总数字。清空统计会移除所有日期和分组的数据，保留草稿。详见[统计口径](./docs/EXPERIMENT.md)。

<details>
<summary>没有灰字时怎么排查？</summary>

输入框已有文字、上一轮未正常完成或模型拿不准时，都可能没有灰字。主动留空（`ABSTAIN`）不会触发报错或重试。发送前删空草稿，仍有效的建议可以再次出现。

如果工具栏出现红点，先查看输入框中的错误提示，再按[排错步骤](./docs/INSTALL.md)核对模型、登录和额度。`GET /composer-autocomplete/status` 可查看模型来源和耗时。诊断结果可能含会话标识，请勿直接公开。

</details>

<details>
<summary>高级配置 · 模型、超时、价格与统计文件</summary>

修改 [cordis.patch.yml](./cordis.patch.yml) 中已有的 `config`，完全退出并重开 DSH 后生效。

| 键 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `provider` · `model` | `auto` | 优先使用当前会话模型，必要时查询 DSH 模型目录 |
| `maxOutputTokens` | `512` | 每个候选的输出上限。达到上限而中断的内容会被丢弃 |
| `maxSuggestionChars` | `120` | 单条建议的字符上限 |
| `maxInputChars` | `3600` | 近期问答的字符上限 |
| `contextTurns` | `3` | 最近 1–5 轮，界面中保存的偏好优先 |
| `memory` | `true` | 启用短记忆，界面中保存的偏好优先 |
| `memoryChars` · `memoryRounds` | `600` · `6` | 早期摘录的总字符数和轮数上限 |
| `timeoutMs` | `25000` | 整次预测的毫秒上限，包括查询目录和候选回退 |
| `priceInputPerM` · `priceOutputPerM` | `0` | 每百万输入和输出 token 单价。输入含缓存写入，默认不估算金额 |
| `priceCacheReadPerM` | `0` | 缓存读取单价，默认按输入单价估算 |
| `currency` | `¥` | 成本显示符号 |
| `statsFile` | `~/.dsh/composer-autocomplete-stats.json` | 设为 `false` 或空串时仅在内存中统计 |

指定模型时，请使用已在 DSH 登记的标识。两项都指定时会先尝试该组合，失败后仍可能回退到当前会话模型。只指定一项时，候选必须符合这一项。费用根据模型上报的用量估算，以服务商账单为准。

```yaml
config:
  provider: <provider id>
  model: <model id>
  maxOutputTokens: 512
```

</details>

## 开发与测试

宿主使用 Node 内置模块，客户端使用 DSH 提供的 React。在源码目录用 Node.js 18+ 即可运行检查。

```powershell
npm run check
npm test
```

合成用例覆盖宿主、客户端、稳定性、多窗口同步、预测边界和上下文。实际预测效果需在日常使用中评估。

[架构与接口](./docs/ARCHITECTURE.md) · [对照实验](./docs/EXPERIMENT.md) · [反馈问题](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete/issues)

<sub>关于何时留空、怎样区分手打内容与采纳建议的设计，参考了一次 ChatGPT 文本预测对照实验和提示词评审。</sub>

## 许可证

本项目采用 [MIT + NO CLAUDE（MITNC-1.0）](./LICENSE) © 2026 xKahnx。

第 2 条不向 Anthropic、其关联方及条款列明的其他主体授予许可。独立用户为自己使用项目时，仍可自行选择工具，包括 Claude。这不会授予 Anthropic 保留代码、训练模型或进行评测的权利。再分发时请保留版权和许可声明，衍生作品也须遵守第 2 条。

此变更适用于当前主分支。此前按 MIT 发布的副本（包括 [v0.8.3 下载包](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete/releases/tag/v0.8.3)）保留随附的 MIT 许可。内嵌的 Lucide 星形图标沿用[上游许可](./docs/THIRD-PARTY.md)。
