# 安装说明（给 DSH / 其他 AI 宿主看的版本）

> 这份文档写给**被用户要求安装本插件的 DSH（或别的 AI 助手）**，也适合人类阅读。
> 如果你就是那位用户：把仓库地址或 Release 里的压缩包交给你的 DSH，让它先读完这份文档再动手。

## 给安装助手的任务清单

1. 确认环境并找到插件目录（解压 zip 或克隆仓库）。
2. 按下面的步骤安装到用户的 DSH Desktop。
3. 验证插件已加载。
4. **安装完成后，必须主动向用户交代默认值、费用与可选项**（见第 3 节），并询问是否现在调整。不要装完就沉默。

---

## 1. 前提与环境

- 目标：**Windows 版 DSH Desktop**（2026-12 构建，Web UI 上开发验证）。profile 目录通常是 `%USERPROFILE%\.dsh\profiles\desktop`。
- 插件包名：`@local/dsh-codex-like-composer-autocomplete`，版本 `0.8.3`。
- **零第三方依赖**：Host 只用 Node 内置模块，Client 只从浏览器模块表取 `react`。不需要 `npm install`，不需要构建步骤，不要修改 DSH 安装目录本身。
- 可从 [仓库](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete) 或离线包获取文件。请核对实际包版本，发布页和工作树版本可能不同。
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

4. **建立目录联接**（PowerShell；先确认已有联接的目标，已有同名目录时不要直接覆盖。缺少 `@local` 时先创建）：

   ```powershell
   $Plugin = "D:\plugins\dsh-codex-like-composer-autocomplete"
   $Link = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\@local\dsh-codex-like-composer-autocomplete"
   New-Item -ItemType Junction -Path $Link -Target $Plugin
   ```

5. **完全退出并重新打开 DSH Desktop**（不是只刷新页面）。插件作为 bundle 在启动时加载。

6. **如果用户以前装过旧名字**（`@local/dsh-composer-autocomplete`、`@local/codex-like-composer-autocomplete` 或旧目录联接），请先让用户确认，再把旧条目从 `dependencies`、`dsh.profile.bundles` 和 `node_modules\@local\` 中清理掉，避免重复或加载到旧代码。本地存储键没有改。

7. **验证**：
   - 左侧「插件」里出现 **像 Codex 那样的输入框自动补全**（English：Codex Like Composer Autocomplete），版本 `0.8.3`，状态运行中；
   - 插件详情页的简短说明下方、包含的组件上方，直接有 **启用自动补全 / 按 Esc 忽略建议 / 打开会话时自动补全 / 短记忆（本会话早期摘要）** 四个开关、`1–5 轮` 上下文选择器，以及下方「预测质量（今日）」统计面板；
   - 输入框左侧工具行有 ✨ 按钮。
   - 可选自检：有测试目录的源码包可运行 `npm run check` 和 `npm test`。

## 3. 装好后说明默认值和费用

初次使用总开关默认关闭。升级保留已保存的偏好，只有缺失项才采用新默认值。请说明实际版本和已验证的范围，再询问是否需要改变设置。可以参考下面这段话。

> 打开 ✨ 后，每轮正常回复结束时，插件会额外请求模型猜下一句。最多尝试 4 个候选，失败回退、超时和留空也可能计费。只在空输入框显示灰字。Tab 只填草稿，发送前可以改。Esc 默认忽略。
>
> 首次打开有已完成问答的会话也会尝试预测，这项默认开启。关掉后只等新回复。默认使用本会话最近 3 轮，可选 1–5 轮，合计最多 3600 个字符。短记忆默认开，再往前最多取 6 轮，共 600 个字符以内，可以单独关掉。摘要由插件在本地摘录，更多预测输入可能增加费用。
>
> 需要现在启用或调整吗？之后也可以在插件详情页或「设置 → 自动补全」里修改。

预测使用当前会话已完成问答的文本。只要调用了远程候选，内容就可能发给对应服务商。插件的汇总统计保存在本机。关于窗口同步、候选选择、留空和费用，见 [使用说明](../README.md)。

## 4. 非 deepseek-account 用户：怎么改 provider / model

插件**不要求**用户登录 DeepSeek 账号。但如果你想手动指定模型（例如想优先选一个更便宜的、或用的是第三方 / 中转 / 本地模型），按下面做：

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
           contextTurns: 3
           memory: true
           memoryRounds: 6
           memoryChars: 600
           timeoutMs: 25000
   ```

3. **这两个值怎么填**：
   - `provider` 是用户 DSH 里模型路由的 **provider id**（在你的 DSH 模型设置 / 模型选择器里显示的提供商标识），填它本身，**不是**官网域名、也不是 API 地址。
   - `model` 是那个 provider 下**真实可调用的 model id**（就是平时聊天选用模型时的标识）。不要凭猜测写名字；照 DSH 模型设置里的原样抄。
   - 如果不知道自己 DSH 的 id，先**什么都别改，保持 `auto`**：插件会自动用当前会话正在用的模型，通常无需任何配置。
   - API key / 登录凭证仍然填在用户 DSH 自己的模型或提供商设置里，插件不读取、不保存，也不要写进 `cordis.patch.yml`。
   - 同时指定两项时仍可能回退到当前会话模型。只指定一项时，候选必须满足这一项。请先确认可接收对话内容的服务范围。
4. **保存后完全重启 DSH Desktop**（改了 Host 配置只刷新页面不够）。
5. **验证**：打开「启用自动补全」，完成一轮对话看是否出现灰字。若仍不行：
   - 看空输入框的 `⚠` 提示（包含错误码与尝试过的模型；按 `Esc` 收起）；
   - 或打开 `GET /composer-autocomplete/status`：`sessions[].error` 是错误原因，`resolved` 是实际成功的模型及来源（`config` / `session` / `catalog`），`sessionModel` 是当前会话记录的模型；
   - 常见错误码：`NO_ADAPTER`（没有这个 provider 路由 / provider id 写错）、`MISSING_CREDENTIAL` / `AUTH`（没登录、key 无效或过期）、`ACCOUNT_QUOTA` / `RATE_LIMIT`（额度不足或限流）、`NO_MODEL`（没找到可用模型）。`ABSTAIN` 表示留空，可由空回复、拒绝标记或本地过滤触发。
   - 对于第三方/本地模型：确保用户 DSH 本身能正常对话调用它；有些推理模型会先消耗很多 token 思考，如果总是没有文字建议，把 `maxOutputTokens` 调到 `1024` 左右再重启。
   - 想看预测质量：打开设置页或插件详情页下方的「预测质量（今日）」；接口 `GET /composer-autocomplete/stats`。要显示每千次预测成本，在 `cordis.patch.yml` 填 `priceInputPerM` / `priceOutputPerM` / `priceCacheReadPerM`（每百万 token 单价）。短记忆对照测试方法见 [EXPERIMENT.md](./EXPERIMENT.md)。

## 5. 常见问题

| 现象 | 处理 |
|---|---|
| 插件列表里看不到 / 还在显示旧名字 | 确认 profile 的 `dependencies`、`dsh.profile.bundles` 与 Junction 都指向新包名和新目录，然后**完全退出并重开** DSH |
| 四个开关在设置里但没在插件详情页 | 旧版 Client bundle 或旧版 DSH：重启/刷新，确认运行的是 0.8.3；插件详情页应注册 `plugins.bundle.config` |
| 开关打开但一直不出灰字 | 输入框必须是空草稿；助手上一轮要正常完成；看输入框是否有 `⚠` 提示，或查 `/composer-autocomplete/status` 的 `error`。默认 `auto` 会用当前会话模型；若手动指定了 `provider` / `model`，按第 4 节核对 id 并重启 |
| 空输入框出现 `⚠ 自动补全暂不可用：…` / ✨ 有红点 | 可能是超时或候选模型调用失败。提示可能带有错误码和试过的模型；按 `Esc` 可收起。按第 4 节检查 provider/model、登录状态、额度；改完重启 DSH |
| 出现灰字但不是想要的风格 | 让用户到插件详情页或设置里调整开关即可，无需改代码 |
| 用户想彻底卸载 | 移除 profile `dependencies` 与 `dsh.profile.bundles` 里的 `@local/dsh-codex-like-composer-autocomplete`，删除 `node_modules\@local\` 下对应 Junction，重启；可选删除插件目录 |

## 6. 更新插件后

升级到 0.8.3 时请同时更新宿主、客户端、语言文件和配置，注意保留自己的模型与价格设置。按约定完全退出并重启 DSH，避免旧窗口继续使用旧脚本。新版本的初始值与当前保存的设置可能不同，请在插件页核对实际轮数和短记忆开关。

- 改了 `client.js` / 说明文档：刷新页面或重开 DSH Desktop；
- 改了 `index.js` / `cordis.patch.yml` / `locale`：重启 DSH Desktop。
- 偏好键 `dsh-composer-autocomplete:enabled` 和 `dsh-composer-autocomplete:prefs`、路由 `/composer-autocomplete/*` 保持稳定。
