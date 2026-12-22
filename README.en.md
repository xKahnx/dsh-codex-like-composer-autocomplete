<div align="center">

# ✨ Codex Like Composer Autocomplete

**Next-message ghost-text prediction for DeepSeek Harness (DSH)**

A helper model guesses what you're about to type. `Tab` accepts; `Esc` is yours to configure.

[![version](https://img.shields.io/badge/version-0.4.1-4f46e5?style=flat-square)](./package.json)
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

1. Extract the release ZIP to a permanent folder, e.g. `D:\plugins\dsh-codex-like-composer-autocomplete`.
2. Back up and edit `%USERPROFILE%\.dsh\profiles\desktop\package.json`:
   - add to `dependencies`:
     ```json
     "@local/dsh-codex-like-composer-autocomplete": "link:D:/plugins/dsh-codex-like-composer-autocomplete"
     ```
   - append to `dsh.profile.bundles`:
     ```json
     "@local/dsh-codex-like-composer-autocomplete"
     ```
3. Create a directory junction (PowerShell):
   ```powershell
   New-Item -ItemType Junction `
     -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\@local\dsh-codex-like-composer-autocomplete" `
     -Target "D:\plugins\dsh-codex-like-composer-autocomplete"
   ```
4. Fully quit and reopen DSH Desktop.

If your DSH build provides `plugin_manager` / `dsh plugin add`, installing the extracted bundle directory with it is equivalent to steps 2–3.

> [!NOTE]
> After updating the plugin: a `client.js` change needs a page refresh / DSH reopen; an `index.js` change needs a DSH restart.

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
