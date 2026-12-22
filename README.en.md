<div align="center">

# ✨ Codex Like Composer Autocomplete

**Next-message ghost-text prediction for DeepSeek Harness (DSH)**

A helper model guesses what you're about to type. `Tab` accepts; `Esc` is yours to configure.

[![version](https://img.shields.io/badge/version-0.4.2-4f46e5?style=flat-square)](./package.json)
[![license](https://img.shields.io/badge/license-MIT-10b981?style=flat-square)](./LICENSE)
[![deps](https://img.shields.io/badge/dependencies-0-0ea5e9?style=flat-square)](./package.json)

[简体中文](./README.md) · English

</div>

---

> [!TIP]
> It's not a chatbot — just a hunch for your composer. It never sends anything for you: `Tab` only fills the draft, and you can keep editing.

## ✨ Highlights

- 🧠 **Predict after every reply** — each completed assistant reply triggers one small helper-model call for your likely next message.
- 🗂 **One suggestion per session** — conversations stay independent as you switch between them.
- ⚡ **Predict when opening a session** — optional, on by default: the first time a session is opened in a DSH run (including after a restart), its latest completed exchange is read and predicted once.
- 🎛 **Three visible pill switches** — right on the plugin's detail page (under **Plugins**), as well as in **Settings → Autocomplete**.
- 🪶 **Zero dependencies, purely local** — one Host file + one Client file; nothing inside the DSH installation is modified and no extra port is opened.

## 📥 Install (Windows · DSH Desktop)

> [!TIP]
> **Easiest path: hand the repository URL (or the Release ZIP) to your DSH and let it read [docs/INSTALL.md](./docs/INSTALL.md) (installation notes) before installing.**  
> After installing, it should first tell you that the plugin is **off by default**, that turning it on adds a small model cost, and ask whether to keep the two default-on preferences. Nothing has to be decided now — every option can be changed later in the plugin's settings UI.

### 🤖 Paste this to your DSH

```text
Please read docs/INSTALL.md first, then install this DSH plugin into my DSH Desktop.
Repo URL / extracted folder: <put the repo link or local path here>

After installing, please explain and ask me:
1. The plugin is OFF by default. Turn it on now? Each completed assistant reply then makes one extra helper-model call, which adds a small cost to my usage.
2. "Esc dismisses the suggestion" is ON by default: keep it (Esc discards this round's suggestion) or turn it off (Esc goes back to DSH, closer to Codex)?
3. "Predict when opening a session" is ON by default: keep it (after a DSH restart, the first open of any new or past session predicts once) or turn it off (predict only after completed replies)?
4. Nothing must change now — all three switches can be changed later on the plugin's detail page (Plugins) or in Settings → Autocomplete, effective immediately.
```

### 🧑‍💻 Manual install (or let your DSH follow along)

<details>
<summary><b>Expand manual steps (verified on Windows DSH Desktop, 2026-12 build)</b></summary>

<br>

1. **Get the plugin folder**: extract the Release ZIP (or clone the repo) to a permanent path, e.g. `D:\plugins\dsh-codex-like-composer-autocomplete`.
2. **Edit the profile** `%USERPROFILE%\.dsh\profiles\desktop\package.json` (back it up first):
   - add to `dependencies` (replace the placeholder with your real folder, using forward slashes):
     ```json
     "@local/dsh-codex-like-composer-autocomplete": "link:<your plugin folder>"
     ```
     e.g. `"link:D:/plugins/dsh-codex-like-composer-autocomplete"`
   - append to `dsh.profile.bundles`:
     ```json
     "@local/dsh-codex-like-composer-autocomplete"
     ```
3. **Create a directory junction** (PowerShell):
   ```powershell
   $Plugin = "D:\plugins\dsh-codex-like-composer-autocomplete"
   $Link = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\@local\dsh-codex-like-composer-autocomplete"
   New-Item -ItemType Junction -Path $Link -Target $Plugin
   ```
4. **Fully quit and reopen DSH Desktop.** Under **Plugins** you should see **Codex Like Composer Autocomplete**, version `0.4.2`, running.

</details>

<details>
<summary><b>Option B: DSH's own plugin manager (if available)</b></summary>

<br>

If `plugin_manager` (Creator mode) or `dsh plugin add` is available, installing the extracted local bundle directory with it is equivalent to the manual registration.

</details>

> [!NOTE]
> Back up `package.json`, `cordis.patch.yml` and `pnpm-lock.yaml` before editing the profile.  
> **After updating the plugin**: a `client.js` change needs a page refresh / DSH reopen; an `index.js` change needs a DSH restart.  
> **The repository is currently private**: to share, send the friend your Release ZIP, or add them as a collaborator / publish later.  
> Full agent-facing checklist: [docs/INSTALL.md](./docs/INSTALL.md) (Chinese).

## 🎛 The three switches

| Switch | Default | On | Off |
|---|:---:|---|---|
| ✨ **Enable autocomplete** | Off | ✨ lights up; prediction starts | Nothing is predicted; current suggestions are cleared |
| ⎋ **Esc dismisses the suggestion** | On | `Esc` discards this round's suggestion | `Esc` is left to DSH; the suggestion ends on send or when the master switch is turned off (closer to Codex) |
| 💬 **Predict when opening a session** | On | First open of any new or past session in a DSH run (including after restart) reads its latest completed exchange and predicts once | Only completed assistant replies trigger prediction; opening a past session makes no model call |

## ⌨️ Usage

- **When ghost text appears**: master switch on + empty composer + the assistant reply has completed (about 1–3 s), or the first open of a session with a completed exchange while the open-session switch is on.
- **`Tab`** fills the whole suggestion into the draft (editable, never sent). Accepting does not destroy it: clearing the draft brings the ghost back.
- **`Esc`** (while its switch is on) discards the suggestion for this round.
- **Typing** hides the ghost; the suggestion stays in memory and returns when the draft is cleared again.
- **Sessions** are keyed by `sessionId` on both Host and Client; switching reuses each session's own suggestion without another model call.

> [!IMPORTANT]
> Ghost text is shown only in an **empty draft** (`conversation.input.placeholder`). Mid-sentence or cursor-position continuation is not supported.

## ⚙️ Configuration

Edit `config` in [cordis.patch.yml](./cordis.patch.yml) and restart DSH.

| Key | Default | Meaning |
|---|---|---|
| `provider` | `deepseek-account` | LLM provider id registered in your DSH |
| `model` | `deepseek-flash` | Helper model id; a cheaper model lowers cost |
| `maxOutputTokens` | `320` | Output cap per prediction |
| `maxSuggestionChars` | `120` | Suggestion length cap (truncated) |
| `maxInputChars` | `3600` | Character budget for the latest exchange sent as input |
| `timeoutMs` | `25000` | Per-prediction timeout; failures are silent (status `error`) |

> [!WARNING]
> The defaults are the DeepSeek-account route available in the author's DSH. Set them to a provider/model **your own DSH can call normally**, otherwise no suggestion will appear.

## 🔒 Privacy & cost

- Only the **latest exchange's plain text** is sent through DSH's own `ctx.llm` to the configured provider/model. No reasoning, tool payloads, images or other sessions are sent, and contexts are never concatenated across sessions.
- **Suggestions are never written to session logs** — they live in Host memory (up to 256 session states) and vanish on restart or when the master switch is turned off.
- Preferences live in `localStorage['dsh-composer-autocomplete:prefs']` (`escDismiss`, `openSession`); the master switch uses `…:enabled`. Key names stayed stable across renames so upgrades keep your settings.
- **Usage counts**: with the master switch on, every completed reply costs one extra helper call; with the open-session switch on, each session's first open per DSH run costs one more.

## 🛠 Development

Node.js 18+, no `npm install` needed.

```powershell
node --check index.js
node --check client.js
node test/host.test.mjs
node test/client-smoke.test.mjs
npm test
```

Architecture, event rules and HTTP routes: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) (Chinese).

## 📄 License

[MIT](./LICENSE) © xKahnx
