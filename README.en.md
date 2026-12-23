<div align="center">

# ✨ Codex Like Composer Autocomplete

**Next-message ghost-text prediction for DeepSeek Harness (DSH)**

A helper model guesses what you're about to type. `Tab` accepts; `Esc` is yours to configure.

[![version](https://img.shields.io/badge/version-0.6.0-4f46e5?style=flat-square)](./package.json)
[![license](https://img.shields.io/badge/license-MIT-10b981?style=flat-square)](./LICENSE)
[![deps](https://img.shields.io/badge/dependencies-0-0ea5e9?style=flat-square)](./package.json)

[简体中文](./README.md) · English

[📦 Download latest (Releases)](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete/releases) · [📥 Install notes](./docs/INSTALL.md)

</div>

---

> [!TIP]
> It's not a chatbot — just a hunch for your composer. It never sends anything for you: `Tab` only fills the draft, and you can keep editing.

## ✨ Highlights

- 🧠 **Predict after every reply** — each completed assistant reply triggers one small helper-model call for your likely next message.
- 🗂 **One suggestion per session** — conversations stay independent as you switch between them.
- ⚡ **Predict when opening a session** — optional, on by default: the first time a session is opened in a DSH run (including after a restart), its latest completed exchange is read and predicted once.
- 🤖 **Automatic model choice** — default `provider/model: auto` follows the model your current session is using, and falls back to other configured models if that route cannot be called. **No DeepSeek account login required: any model your DSH can chat with works.**
- 🩹 **Visible failures** — if every candidate fails, the empty composer shows a small error hint and the ✨ button gets a red dot (Esc dismisses the hint), instead of silently doing nothing.
- 🧵 **Context rounds: 1–5, your choice** — by default only the latest completed round is sent. Pick 2–5 to give the helper more of the conversation to work with; more rounds mean more input tokens and slightly higher cost, while total input stays capped by `maxInputChars`.
- 🎛 **Three visible pill switches + a round selector** — right on the plugin's detail page (under **Plugins**), as well as in **Settings → Autocomplete**.
- 🪶 **Zero dependencies, purely local** — one Host file + one Client file; nothing inside the DSH installation is modified and no extra port is opened.

## 📥 Install (Windows · DSH Desktop)

> [!TIP]
> **Easiest path: hand the repository URL (or the Release ZIP) to your DSH and let it read [docs/INSTALL.md](./docs/INSTALL.md) (installation notes) before installing.**  
> After installing, it should first tell you that the plugin is **off by default**, that turning it on adds a small model cost, ask whether to keep the two default-on preferences, and mention **Context rounds** (default 1, options 1–5; more rounds cost more). Nothing has to be decided now — everything can be changed later in the plugin's settings UI.

### 🤖 Paste this to your DSH

```text
Please read docs/INSTALL.md first, then install this DSH plugin into my DSH Desktop.
Repo: github.com/xKahnx/dsh-codex-like-composer-autocomplete

After installing, please explain and ask me:
1. The plugin is OFF by default. Turn it on now? Each completed assistant reply then makes one extra helper-model call, which adds a small cost to my usage.
2. "Esc dismisses the suggestion" is ON by default: keep it (Esc discards this round's suggestion) or turn it off (Esc goes back to DSH, closer to Codex)?
3. "Predict when opening a session" is ON by default: keep it (after a DSH restart, the first open of any new or past session predicts once) or turn it off (predict only after completed replies)?
4. "Context rounds" defaults to 1 round and can be 1/2/3/4/5: each prediction includes that many recent completed question+answer rounds. More rounds give better context but send more input tokens and cost more (5 is usually plenty). Keep it at 1 for now?
5. Nothing must change now — all of these can be changed later on the plugin's detail page (Plugins) or in Settings → Autocomplete, effective immediately.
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
4. **Fully quit and reopen DSH Desktop.** Under **Plugins** you should see **Codex Like Composer Autocomplete**, version `0.6.0`, running.

</details>

<details>
<summary><b>Option B: DSH's own plugin manager (if available)</b></summary>

<br>

If `plugin_manager` (Creator mode) or `dsh plugin add` is available, installing the extracted local bundle directory with it is equivalent to the manual registration.

</details>

> [!NOTE]
> Back up `package.json`, `cordis.patch.yml` and `pnpm-lock.yaml` before editing the profile.  
> **After updating the plugin**: a `client.js` change needs a page refresh / DSH reopen; an `index.js` change needs a DSH restart.  
> **The repository is public**: hand the repo URL to your DSH, or send a friend the Release ZIP directly.  
> Full agent-facing checklist: [docs/INSTALL.md](./docs/INSTALL.md) (Chinese).

## 🎛 Three switches + context rounds

| Switch | Default | On | Off |
|---|:---:|---|---|
| ✨ **Enable autocomplete** | Off | ✨ lights up; prediction starts | Nothing is predicted; current suggestions are cleared |
| ⎋ **Esc dismisses the suggestion** | On | `Esc` discards this round's suggestion | `Esc` is left to DSH; the suggestion ends on send or when the master switch is turned off (closer to Codex) |
| 💬 **Predict when opening a session** | On | First open of any new or past session in a DSH run (including after restart) reads its recent completed exchanges and predicts once | Only completed assistant replies trigger prediction; opening a past session makes no model call |

**🧵 Context rounds**: a five-segment selector `1 / 2 / 3 / 4 / 5` (default **1**).

- Each prediction includes at most the latest N completed "human prompt + final assistant reply" rounds as plain text, oldest → newest. The latest human prompt is always kept and cannot be crowded out by a huge assistant reply.
- More rounds help the helper understand the task, your phrasing and earlier requirements; but each prediction sends more input tokens, so **cost rises**. 2–3 rounds often help noticeably; 5 is plenty and returns diminish beyond that.
- Total text is still capped by `maxInputChars` (default 3600): short rounds let more history fit, while very long content truncates older rounds first.
- The choice takes effect immediately: old-round suggestions are cleared and the current session is re-predicted on the next poll (with the master switch on).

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
| `provider` | `auto` | LLM provider id. `auto` = the current session's provider first; or pin any provider registered in your DSH |
| `model` | `auto` | Helper model id. `auto` = the current session's model first, otherwise a light text model from the catalog; or pin a concrete id (e.g. a cheaper small model) |
| `maxOutputTokens` | `512` | Output cap per prediction; raise it for reasoning-heavy models |
| `maxSuggestionChars` | `120` | Suggestion length cap (truncated) |
| `maxInputChars` | `3600` | Total character budget for the recent rounds sent as input (labels included); more rounds never exceed this cap |
| `contextTurns` | `1` | Initial context depth (1–5). The in-plugin round selector overrides it live (stored in browser localStorage); this only sets the starting value |
| `timeoutMs` | `25000` | Per-prediction timeout across all candidate attempts |

**Auto (default):** with `provider: auto` / `model: auto`, each prediction resolves candidates in this order:

1. the model this session is actually using (from its `model/selection` / request headers, restored from the session log after a restart);
2. if none is recorded, a light text model from the DSH model catalog (flash / mini style preferred; embeddings, speech and image models skipped).

**Not a DeepSeek-account user, or want to pin a model?** As long as your DSH can chat, it has a usable model route. To pin one, set both keys in [cordis.patch.yml](./cordis.patch.yml) and restart DSH:

```yaml
config:
  provider: <your provider id>   # the id of the provider route in your DSH
  model: <your model id>         # a model that provider can actually call
  maxOutputTokens: 512
```

If a pinned model cannot be called (e.g. `deepseek-account` is not signed in on a friend's machine), the Host automatically tries the current session's model and other catalog candidates, up to 4 in total. An error is reported only when every candidate fails. API keys stay in your DSH provider settings; the plugin stores none. If you don't know your ids, check the model selector/settings in DSH — or simply leave `auto`.

## 🔒 Privacy & cost

- Only the **latest N rounds' plain text** (N = your chosen context depth, default 1, max 5) is sent through DSH's own `ctx.llm` to the selected model (the session's model, your pinned model, or an auto-picked candidate). No reasoning, tool payloads, images or other sessions are sent, and contexts are never concatenated across sessions.
- **Suggestions are never written to session logs** — they live in Host memory (up to 256 session states) and vanish on restart or when the master switch is turned off.
- Preferences live in `localStorage['dsh-composer-autocomplete:prefs']` (`escDismiss`, `openSession`, `contextTurns`); the master switch uses `…:enabled`. Key names stayed stable across renames so upgrades keep your settings.
- **Usage counts**: with the master switch on, every completed reply costs one extra helper call; with the open-session switch on, each session's first open per DSH run costs one more. Input tokens grow with the chosen context rounds; keep 1–2 rounds, pin a cheaper model or turn the master switch off to save.
- **Error surfacing**: if all candidates fail, the empty composer shows a short inline error (Esc dismisses it) and the ✨ button gets a red dot. Full state, resolved model + source and error details are exposed by `GET /composer-autocomplete/status` and written to the DSH log.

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
