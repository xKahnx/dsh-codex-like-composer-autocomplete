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
- 插件包名：`@local/dsh-codex-like-composer-autocomplete`，版本 `0.4.2`。
- **零第三方依赖**：Host 只用 Node 内置模块，Client 只从浏览器模块表取 `react`。不需要 `npm install`，不需要构建步骤，不要修改 DSH 安装目录本身。
- 仓库目前为**私人仓库**。如果用户拿到的是仓库链接但无法访问，请让用户提供 `Releases` 里的附件 `dsh-codex-like-composer-autocomplete-0.4.2.zip`，或让对方把自己的 GitHub 账号加为协作者。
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
   - 左侧「插件」里出现 **像 Codex 那样的输入框自动补全**（English：Codex Like Composer Autocomplete），版本 `0.4.2`，状态运行中；
   - 插件详情页的简短说明下方、包含的组件上方，直接有 **启用自动补全 / 按 Esc 忽略建议 / 打开会话时自动补全** 三个开关；
   - 输入框左侧工具行有 ✨ 按钮。
   - 可选自检：在插件目录运行 `node test/host.test.mjs` 与 `node test/client-smoke.test.mjs`。

## 3. 装好后必须告诉用户的事

安装完成后，请用简洁的中文向用户说明以下几点，并**询问是否现在调整**（不要擅自替用户打开或关闭，除非用户明确回答）：

> 插件装好了，目前**默认是关闭的**（「启用自动补全」默认关）。要不要现在打开？打开后，每完成一轮助手回复会额外调用一次辅助模型，会计入你的模型用量，**有一点额外费用，不过不多**（重启 DSH 后首次打开会话的预测也会各算一次）。
>
> 另外两项默认是开启的，要不要保留？
> 1. **按 Esc 忽略建议**：保留 = 灰字显示时按 `Esc` 忽略本轮建议；不保留（关掉）= `Esc` 交还 DSH，更像 Codex，建议只在本轮发送消息或关闭总开关时失效。
> 2. **打开会话时自动补全**：保留 = 重启 DSH 后首次点开任一新、旧会话，会自动读取该会话最后一轮完整问答并预测一次；不保留（关掉）= 只在每轮助手回复结束后预测，打开旧会话不会调用模型。
>
> 现在不改也没关系，之后随时可以在 **插件 → 本插件详情页** 或 **设置 → 自动补全** 里修改，即时生效；工具栏的 ✨ 按钮也是同一个总开关。另外，只有你把输入框草稿清空时才显示灰字，按 `Tab` 采纳（只填草稿、不会发送）。

说明时请同时提到：

- **开销**：总开关打开后，每完成一轮助手回复产生一次额外模型调用；「打开会话时自动补全」也开着时，每个会话在每次 DSH 启动后的首次打开再产生一次。金额取决于用户配置的模型，通常很少，但会累计。
- **默认模型路由**：`cordis.patch.yml` 里默认 `provider: deepseek-account`、`model: deepseek-flash` 是作者本机的 DeepSeek 账号路由。如果用户 DSH 的 provider / model 名称不同，需要改成用户能正常对话调用的模型，并重启 DSH，否则不会出现建议。
- **隐私**：只有最近一轮真人提问与助手回复的纯文本会发给配置的模型；不读取 reasoning、工具参数、图片或其他会话，也不会写入会话日志。

## 4. 常见问题

| 现象 | 处理 |
|---|---|
| 插件列表里看不到 / 还在显示旧名字 | 确认 profile 的 `dependencies`、`dsh.profile.bundles` 与 Junction 都指向新包名和新目录，然后**完全退出并重开** DSH |
| 三个开关在设置里但没在插件详情页 | 旧版 Client bundle 或旧版 DSH：重启/刷新，确认运行的是 0.4.2；插件详情页应注册 `plugins.bundle.config` |
| 开关打开但一直不出灰字 | 输入框必须是空草稿；助手上一轮要正常完成；检查 `cordis.patch.yml` 里的 `provider` / `model` 是否是你的 DSH 能调用的 |
| 出现灰字但不是想要的风格 | 让用户到插件详情页或设置里调整开关即可，无需改代码 |
| 用户想彻底卸载 | 移除 profile `dependencies` 与 `dsh.profile.bundles` 里的 `@local/dsh-codex-like-composer-autocomplete`，删除 `node_modules\@local\` 下对应 Junction，重启；可选删除插件目录 |

## 5. 更新插件后

- 改了 `client.js` / 说明文档：刷新页面或重开 DSH Desktop；
- 改了 `index.js` / `cordis.patch.yml` / `locale`：重启 DSH Desktop。
- 偏好键 `dsh-composer-autocomplete:enabled` 和 `dsh-composer-autocomplete:prefs`、路由 `/composer-autocomplete/*` 保持稳定，升级不会重置用户设置。
