<div align="center">

# ✨ 像 Codex 那样的输入框自动补全

**Codex Like Composer Autocomplete · for DeepSeek Harness**

在空输入框里猜你的下一句，灰色幽灵文本直接显示。`Tab` 收下，`Esc` 可留可弃。

[![version](https://img.shields.io/badge/version-0.4.1-4f46e5?style=flat-square)](./package.json)
[![license](https://img.shields.io/badge/license-MIT-10b981?style=flat-square)](./LICENSE)
[![deps](https://img.shields.io/badge/dependencies-0-0ea5e9?style=flat-square)](./package.json)
[![platform](https://img.shields.io/badge/DSH%20Desktop-Windows%20%C2%B7%202026--12-f59e0b?style=flat-square)](#-安装)

简体中文 · [English](./README.en.md)

</div>

---

> [!TIP]
> **这不是聊天机器人，只是输入框的“下一句预感”。** 它不会替你发送消息——按 `Tab` 只是把建议填进草稿，你仍然可以改。

## ✨ 它有什么特别的

- 🧠 **每轮回答后预测下一句**：助手一回复完，就额外调用一次辅助模型，提前猜你想说什么。
- 🗂 **每个会话各猜各的**：A 会话的预测不会跑到 B 会话；切来切去，各自还记得自己那条。
- ⚡ **打开会话就有预测**：包括重启 DSH 之后首次点开新旧会话，按需读取该会话最后一轮完整问答并预测一次（可在设置里关掉）。
- 🎛 **三个看得见的开关**：就在插件的详情页里，不用翻到底、也不用钻进组件页。
- 🪶 **零依赖、纯本地**：一个 Host 文件 + 一个 Client 文件，不改 DSH 安装包、不额外开端口。

## 📥 安装

适用于 Windows 版 **DSH Desktop**（2026-12 构建，Web UI）。需要 Node.js 18+ 仅当你想跑测试；日常使用不需要安装任何 npm 依赖。

<details open>
<summary><b>方式 A：手动登记（推荐，当前验证过的方式）</b></summary>

<br>

1. **解压到固定目录**，例如 `D:\plugins\dsh-codex-like-composer-autocomplete`（后面用 `link:` 指回它，别放临时目录）。

2. **改 profile**：编辑 `%USERPROFILE%\.dsh\profiles\desktop\package.json`（先备份）。

   在 `dependencies` 加一行，路径换成你的实际目录：

   ```json
   "@local/dsh-codex-like-composer-autocomplete": "link:D:/plugins/dsh-codex-like-composer-autocomplete"
   ```

   在 `dsh.profile.bundles` 数组末尾加一项：

   ```json
   "@local/dsh-codex-like-composer-autocomplete"
   ```

3. **建目录联接**（PowerShell；若 `@local` 不存在先创建）：

   ```powershell
   New-Item -ItemType Junction `
     -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\@local\dsh-codex-like-composer-autocomplete" `
     -Target "D:\plugins\dsh-codex-like-composer-autocomplete"
   ```

4. **完全退出并重新打开 DSH Desktop**，插件会在启动时作为 bundle 加载。

</details>

<details>
<summary><b>方式 B：插件管理器（如果你的 DSH 版本自带）</b></summary>

<br>

如果 Creator 模式里的 `plugin_manager` 或 `dsh plugin add` 可用，可以直接安装解压后的本地 bundle 目录，替代上面的第 2–3 步。

</details>

> [!NOTE]
> 手动改 profile 前，请备份 `package.json`、`cordis.patch.yml`、`pnpm-lock.yaml`。  
> **更新插件后**：改了 `client.js` → 刷新页面或重开 DSH；改了 `index.js` → 重启 DSH。

## 🎛 三个开关

最直接的位置：**左侧「插件」→ 点开本插件**。标题和简短说明下面、**「包含的组件」上面**就是这三项；在 **设置 → 自动补全** 里也能找到同样三项，实时同步。

| 开关 | 默认 | 打开时 | 关闭时 |
|---|:---:|---|---|
| ✨ **启用自动补全** | 关 | 工具栏 ✨ 高亮，开始预测下一句 | 不预测，并清空当前所有建议 |
| ⎋ **按 Esc 忽略建议** | 开 | 灰字显示时按 `Esc` 丢弃本轮建议 | `Esc` 交还 DSH；建议只在本轮发送或关总开关时失效（更像 Codex） |
| 💬 **打开会话时自动补全** | 开 | 首次打开任一新/旧会话（含重启后）自动读取该会话最近一轮完整问答并预测一次 | 只在每轮助手回复结束后预测，打开旧会话不再调用模型 |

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
| `provider` | `deepseek-account` | 辅助预测用的 LLM provider，必须是你的 DSH 里已注册的 provider id |
| `model` | `deepseek-flash` | 辅助预测用的模型 id；换更便宜的小模型可以省点开销 |
| `maxOutputTokens` | `320` | 单次预测的输出上限 |
| `maxSuggestionChars` | `120` | 建议的最大字符数，超出截断 |
| `maxInputChars` | `3600` | 发给辅助模型的最近对话字符预算（只取最近一轮的尾部） |
| `timeoutMs` | `25000` | 单次预测超时；超时会静默丢弃并记为 error |

> [!WARNING]
> 默认的 `deepseek-account` / `deepseek-flash` 是作者本机 DeepSeek 账号路由的名字。如果你的 DSH 用的是别的名字，请改成你那边**能正常对话调用**的 provider / model，否则不会产生建议。

## 🔒 隐私与开销

- **只发最近一轮纯文本**：通过 DSH 自己的 `ctx.llm` 发给你配置的 provider/model；不读 reasoning、工具参数、图片或其他会话历史，也不会跨会话拼上下文。
- **不写会话日志**：建议只存在 DSH 进程内存里（最多 256 个会话状态），关闭总开关或重启后即消失。
- **偏好只存本地**：`localStorage['dsh-composer-autocomplete:prefs']`，包括 `escDismiss` 与 `openSession`；总开关存在 `…:enabled`。这些键名有意保持不变，升级不会重置你的设置。
- **会计费**：总开关开启时，每完成一轮助手回复多一次模型调用；「打开会话时自动补全」也开着时，每个会话在每次 DSH 启动后的首次打开再多一次。都可随时在开关里关掉。

## 🧩 它怎么工作（给好奇的人）

```
你发消息 ──▶ 助手回复完成 ──▶ Host 额外问一次辅助模型“用户下一句会说什么”
                                   │
                                   ▼
                    灰字出现在空输入框 ◀── Client 每 650ms 问 Host 有没有新建议
```

- **Host（`index.js`）**：监听 `session/event`，跟踪每个会话最近一轮真人提问与助手文本；回合正常完成后（或打开会话、按需回填历史时）做一次有上限的辅助模型调用，清理输出并存进按 `sessionId` 分组的内存。
- **Client（`client.js`）**：工具栏 ✨ 开关、幽灵文本占位、`Tab` / `Esc` 键盘处理，以及内嵌在插件详情页与设置页里的三个开关。
- **不依赖任何 Harness Client 包**：Client 只从浏览器模块表取 `react`；Host 只用 Node 内置模块。

更细的事件处理、同源 HTTP 路由、竞态与去重策略见 **[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)**。

## ⚠️ 已知边界

- 只在空草稿时显示灰字，不做到光标处的半句续写。
- 不预测中断、失败或仍在生成的回合。
- `Tab` / `Esc` 依赖在 DSH 编辑器 DOM 里定位输入框；DSH 若大改编辑器或槽位契约，可能需要跟着适配。
- 重启后的历史回填需要 `ctx.sessions.get(...).readEvents()` 或 `ctx.sessionQuery.readSession(...)` 至少一个可用。
- 预测质量取决于你配的辅助模型——它只是猜，不保证每次都说中。
- provider/model 没有可视化表单，改 YAML 后重启。

## 🛠 开发与测试

无 npm 依赖，不需要 `npm install`。

```powershell
node --check index.js
node --check client.js
node test/host.test.mjs         # Host：状态机、历史回填、竞态、去重、超时、路由
node test/client-smoke.test.mjs # Client：槽位、幽灵文本、Tab/Esc、三开关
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
│  └─ ARCHITECTURE.md       架构与接口细节
├─ test/                    零依赖测试
├─ LICENSE                  MIT
└─ README.md
```

</details>

## 📄 License

[MIT](./LICENSE) © xKahnx · 欢迎提 Issue / PR，也欢迎拿去改。

<div align="center">
<sub>Built for <b>DeepSeek Harness（DSH）</b> · Windows Desktop · 2026-12</sub>
</div>
