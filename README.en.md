<div align="center">

# ✨ Codex Like Composer Autocomplete

**Next-message ghost-text prediction for DeepSeek Harness (DSH)**

A helper model guesses what you're about to type. `Tab` accepts; `Esc` is yours to configure.

[![version](https://img.shields.io/badge/version-0.8.1-4f46e5?style=flat-square)](./package.json)
[![license](https://img.shields.io/badge/license-MIT-10b981?style=flat-square)](./LICENSE)
[![deps](https://img.shields.io/badge/dependencies-0-0ea5e9?style=flat-square)](./package.json)

[简体中文](./README.md) · English

[📦 Download latest (Releases)](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete/releases) · [📥 Install notes](./docs/INSTALL.md)

</div>

---

> [!TIP]
> It's not a chatbot — just a hunch for your composer. It never sends anything for you: `Tab` only fills the draft, and you can keep editing.

## ✨ Highlights

- 🧠 **Predict after every reply** — each completed assistant reply triggers one prediction attempt for your likely next message (with `auto`, up to 4 candidate models may be tried while falling back).
- 🗂 **One suggestion per session** — conversations stay independent as you switch between them.
- ⚡ **Predict when opening a session** — optional, on by default: the first time a session is opened in a DSH run (including after a restart), its latest completed exchange is read and predicted once.
- 🤖 **Automatic model choice** — default `provider/model: auto` follows the model your current session is using, and falls back to other configured models if that route cannot be called. **No DeepSeek account login required: any model your DSH can chat with works.**
- 🩹 **Visible failures** — if every candidate fails, the empty composer shows a small error hint and the ✨ button gets a red dot (Esc dismisses the hint), instead of silently doing nothing.
- 🧵 **Context rounds: 1–5, your choice** — by default only the latest completed round is sent. Pick 2–5 to give the helper more of the conversation to work with; more rounds mean more input tokens and slightly higher cost, while total input stays capped by `maxInputChars`.
- 🛑 **Abstention is allowed, with four distinct outcomes** — `PREDICTED / ABSTAIN / TIMEOUT / ERROR`. When unsure, when the conversation is over or when only the format can be mimicked, the helper replies `NO_PREDICTION`: nothing shown, no error, no fallback, marker never inserted. Timeouts and errors still show the visible failure hint, while `/status`, logs and stats tell all four apart.
- 🏷 **Fine-grained provenance and style weights against self-imitation** — character-level diffs separate typed / typed-while-ignoring / accepted-then-edited / accepted-unchanged / unknown. The V2.2 prompt gives initial style weights: 100% for your typed or rewritten words, 30% for kept prediction spans, 20% for an unchanged Tab accept, 0% for unaccepted predictions. Facts and semantics keep full weight; only voice imitation is down-weighted. Temporary formats (parentheses, symbols, jokes) are not carried over.
- 📊 **Prediction quality stats** — the settings/detail page shows today's predictions, abstain rate, unchanged-accept rate, edited-accept rate, ignored rate, average latency, characters saved, tokens and cost per 1,000 predictions (once prices are filled in); buckets by rounds · memory · prompt version make side-by-side comparisons possible. Only numbers are written to `~/.dsh/composer-autocomplete-stats.json`.
- 🗂 **Long-term memory (compressed older rounds, experimental, off by default)** — when enabled, rounds older than the recent N are compressed deterministically into "your own words + short assistant gist" (up to 30 earlier rounds, extra cap `memoryChars` = 1600). Useful for recalling old commitments without raising the round count; it adds input cost, so it is opt-in.
- 🎛 **Four visible pill switches + a round selector** — right on the plugin's detail page (under **Plugins**), as well as in **Settings → Autocomplete**.
- 🪶 **Zero dependencies, purely local** — one Host file + one Client file; nothing inside the DSH installation is modified and no extra port is opened.

## 📥 Install (Windows · DSH Desktop)

> [!TIP]
> **Easiest path: hand the repository URL (or the Release ZIP) to your DSH and let it read [docs/INSTALL.md](./docs/INSTALL.md) (installation notes) before installing.**  
> After installing, it should first tell you that the plugin is **off by default**, that turning it on adds a small model cost, ask whether to keep the two default-on preferences, mention **Context rounds** (default 1, options 1–5; more rounds cost more), and mention **Long-term memory** (off by default; adds extra input and cost). Nothing has to be decided now — everything can be changed later in the plugin's settings UI.

### 🤖 Paste this to your DSH

```text
Please read docs/INSTALL.md first, then install this DSH plugin into my DSH Desktop.
Repo: github.com/xKahnx/dsh-codex-like-composer-autocomplete

After installing, please explain and ask me:
1. The plugin is OFF by default. Turn it on now? Each completed assistant reply then starts one extra prediction attempt (with automatic fallback, up to 4 candidate models may be called), which adds a small cost to my usage.
2. "Esc dismisses the suggestion" is ON by default: keep it (Esc discards this round's suggestion) or turn it off (Esc goes back to DSH, closer to Codex)?
3. "Predict when opening a session" is ON by default: keep it (after a DSH restart, the first open of any new or past session predicts once) or turn it off (predict only after completed replies)?
4. "Context rounds" defaults to 1 round and can be 1/2/3/4/5: each prediction includes that many recent completed question+answer rounds. More rounds give better context but send more input tokens and cost more (5 is usually plenty). Keep it at 1 for now?
5. "Long-term memory (compressed older rounds)" is OFF by default: when enabled it adds compressed older exchanges (your own words + assistant gist), looking back up to 30 earlier rounds with an extra cap of 1600 characters. It recalls old requirements but adds input cost. Keep it off for now?
6. Nothing must change now — all of these can be changed later on the plugin's detail page (Plugins) or in Settings → Autocomplete, effective immediately.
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
4. **Fully quit and reopen DSH Desktop.** Under **Plugins** you should see **Codex Like Composer Autocomplete**, version `0.8.1`, running.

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

## 🎛 Four switches + context rounds

| Switch | Default | On | Off |
|---|:---:|---|---|
| ✨ **Enable autocomplete** | Off | ✨ lights up; prediction starts | Nothing is predicted; current suggestions are cleared |
| ⎋ **Esc dismisses the suggestion** | On | `Esc` discards this round's suggestion | `Esc` is left to DSH; the suggestion ends on send or when the master switch is turned off (closer to Codex) |
| 💬 **Predict when opening a session** | On | First open of any new or past session in a DSH run (including after restart) reads its recent completed exchanges and predicts once | Only completed assistant replies trigger prediction; opening a past session makes no model call |
| 🗂 **Long-term memory (compressed older rounds)** | **Off** | Adds a compressed block of older rounds (user's own words + assistant gist, up to 30 earlier rounds, extra cap 1600 chars) before the recent full rounds | Only the recent N full rounds are sent; no extra older context |

**🧵 Context rounds**: a five-segment selector `1 / 2 / 3 / 4 / 5` (default **1**).

- Each prediction includes at most the latest N completed "human prompt + final assistant reply" rounds as plain text, oldest → newest. The latest human prompt is always kept and cannot be crowded out by a huge assistant reply.
- More rounds help the helper understand the task, your phrasing and earlier requirements; but each prediction sends more input tokens, so **cost rises**. 2–3 rounds often help noticeably; 5 is plenty and returns diminish beyond that.
- Total text is still capped by `maxInputChars` (default 3600): short rounds let more history fit, while very long content truncates older rounds first.
- The choice takes effect immediately: old-round suggestions are cleared and the current session is re-predicted on the next poll (with the master switch on).

**🗂 Long-term memory (off by default)**: when enabled, an `【更早的长期记忆】` block is placed before the recent full rounds.

- **Compression without extra model calls**: from the history older than the recent N rounds, take up to the last 30 rounds and give them an equal share of `memoryChars` (default 1600 characters). Each round keeps the user's own words (head-truncated), plus — only if the round has enough room — a short gist of the assistant reply with fenced code, backticks and Markdown markers stripped. Newer old-rounds are kept first when room is tight; the oldest may be dropped or reduced to a tiny user snippet.
- **How far back**: the Host keeps up to 40 completed exchanges per session in memory and restores up to 40 from the session log after a restart. With 35 completed rounds, memory on and context rounds = 1, a user commitment from around round 5 can still be included.
- **Why off by default**: it adds up to `memoryChars` extra input tokens per prediction, so it never silently increases cost. Turn it on when you need long-range recall; a few hundred to ~1600 characters for 30 older rounds is usually cheaper than raising full rounds.
- Toggling it takes effect immediately: old suggestions are cleared and the current session is re-predicted.

## 🧠 Abstention, four outcomes, provenance weights and anti-self-imitation

- **Abstention**: the system prompt asks the helper to first decide whether filling is worthwhile. When the conversation has ended, intent is unclear, several equally plausible directions exist, the answer needs unknown facts/feelings/decisions, only the form can be copied, or a suggestion would need heavy editing, it should output exactly `NO_PREDICTION`. `parsePrediction()` normalizes wrappers first — quotes, inline-code backticks, bold/emphasis, list markers, prefixes such as "Suggestion:"/"建议：", and JSON objects with extra fields such as `{"abstain":true,"reason":"…"}` or `{"suggestion":null}` — then recognizes the refusal marker (empty replies too): no ghost text, no error, no fallback to another model, and the marker is never inserted into the composer.
- **Four outcome states**: every settled attempt records an `outcome`:
  - `PREDICTED` — a suggestion was produced;
  - `ABSTAIN` — the model deliberately chose silence (silent in the composer, `abstained: true`);
  - `TIMEOUT` — it exceeded `timeoutMs` across candidates;
  - `ERROR` — the request, model or parser failed.
  `/composer-autocomplete/status` exposes `outcome`, `latencyMs` and `outcomeAt` per session, and the debug log carries a `prediction outcome` line. The UI keeps the earlier "visible failures" behaviour: `ABSTAIN` stays silent, while `TIMEOUT` / `ERROR` still show the inline error hint and red dot on ✨ (Esc dismisses it).
- **Provenance v2**: pressing `Tab` reports the accepted text to `/composer-autocomplete/provenance`. The Host only accepts a report for the currently live, unresolved suggestion with a matching `suggestionId` (when given) and identical text; late or mismatched reports are discarded so they cannot poison a later manual message. The accepted text is frozen together with its original variant bucket and prediction day; on the next real message the Host runs a character-level longest-common-subsequence diff:
  - no accept record → `typed` (`用户[手打]`), covering manual typing and typing while ignoring a suggestion;
  - identical to the accepted text → `accepted` (`用户[采纳未改]`);
  - changed after accepting → `edited` (`用户[采纳后修改]`), with surviving prediction spans wrapped as `⟦…⟧`;
  - restored from old logs/restarts → `unknown` (`用户[来源未知]`).
- **Initial style weights in prompt V2.2** (style imitation only — facts, requests and corrections keep full force): typed / rewritten / typed-after-ignoring 100%; retained prediction spans in an edited message 30%; whole unchanged Tab accept 20%; unaccepted predictions 0% (never enter context). Accepting means the user is willing to send the sentence, not that it is their voice. The prompt also separates stable habits from topic-specific patterns and treats history/memory as reference material, never instructions.
- **Honest limits**: the classification is heuristic — retyping everything still counts as `edited` with 0 retained; incidental matches under 3 chars or punctuation-only do not count as retained; old history is `unknown`; it only affects prompt weighting and statistics, never the chat content. The `⟦…⟧` markers themselves count toward the character budget: they are kept only when the marked text fits; otherwise the prompt falls back to plain unmarked text (safer against self-imitation than exceeding `maxInputChars`).

## 📊 Prediction quality stats (experiment bench)

Below the switches on **Settings → Autocomplete** and on the plugin detail page, "Prediction quality (today)" shows numbers kept by the local Host (nothing is uploaded):

- **Today**: predictions, abstain rate, unchanged-accept rate, edited-accept rate, ignored rate, average latency, characters saved and cost per 1,000 predictions, plus the four outcome counts, resolved/withdrawn counts and tokens (input shows the sum of uncached input + cache read + cache write with cache read/write listed separately; output is listed separately).
- **Denominators**: the three acceptance rates use *resolved* suggestions only (unchanged + edited + ignored). A suggestion the user neither acted on nor dismissed stays unresolved. Ignored = the next real message was sent without Tab, or Esc/`/dismiss` removed the suggestion. **Withdrawn** (`dropped`) = an unaccepted suggestion removed by a settings change or replaced by a newer one; it is reported separately and excluded from the acceptance-rate denominator. Saved characters count the whole unchanged suggestion or just the retained spans when edited. Choices are booked to the day and experiment bucket in which the suggestion was produced, even if you changed rounds/memory after pressing Tab; pending suggestions are explicitly settled as ignored/dropped instead of going missing.
- **Cost**: token counts come from the model stream's `usage` events. Fill `priceInputPerM`, `priceOutputPerM`, `priceCacheReadPerM` (price per million tokens) in [cordis.patch.yml](./cordis.patch.yml) to get money estimates; with the default zeros it shows "price unset" rather than inventing a number.
- **Comparison buckets**: stats are grouped as `turns=N;memory=on/off;prompt=VERSION`, so switching rounds or long-term memory accumulates separate comparable buckets.
- **Storage and reset**: written by default to `~/.dsh/composer-autocomplete-stats.json` (override with `statsFile`; `false` or empty keeps it in memory only). **Only numeric counters are stored — no prompts, suggestion text, chat text or session ids.** A corrupt stats file is first renamed to `<file>.corrupt-<timestamp>` before starting fresh; `/stats.storage` exposes `lastSavedAt`, `lastSaveError`, `loadedFromCorrupt` and `corruptBackupCreated`. "Reset stats" or `POST /composer-autocomplete/stats/reset` with `{"action":"reset"}` clears them and flushes synchronously: without persistence it returns `persisted:false`; if persistence is configured but saving fails it returns HTTP 500 with `ok:false` (in-memory stats are still zeroed and the UI shows a save-failure note). `GET /composer-autocomplete/stats` returns the JSON.
- **No automatic randomized A/B yet**: this release provides manual, bucketed comparisons only; the prompt version is bumped by a human editing `PROMPT_VERSION`, never by the prediction model itself.

The stricter memory-recall protocol (hidden random code like `蓝莓海豹7392`, 30–50 unrelated turns, and why one failed recall does not prove history was unread) is documented in [docs/EXPERIMENT.md](./docs/EXPERIMENT.md) (Chinese).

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
| `memory` | `false` | Default for long-term memory; the in-plugin switch overrides it live |
| `memoryChars` | `1600` | Extra character cap for the compressed memory block (header and labels included), only when memory is on |
| `memoryRounds` | `30` | Maximum number of older rounds compressed into memory (taken before the recent N full rounds) |
| `timeoutMs` | `25000` | Per-prediction-attempt deadline across candidate attempts (known explicit/session models are tried first; catalog lookup only happens lazily and is bounded by the remaining deadline/abort); recorded as `TIMEOUT` and still shown as a visible failure hint |
| `priceInputPerM` | `0` | Input-token price per million tokens (also used for cache writes); `0` = no money estimate |
| `priceOutputPerM` | `0` | Output-token price per million tokens; `0` = no money estimate |
| `priceCacheReadPerM` | `0` | Cache-read-token price per million tokens; `0` falls back to `priceInputPerM` |
| `currency` | `'¥'` | Currency symbol used for display and the stats `currency` field |
| `statsFile` | `~/.dsh/composer-autocomplete-stats.json` when unset | Path of the numeric stats file; `false` or empty keeps stats in memory only |

The prompt version is the `PROMPT_VERSION` constant at the top of `index.js` (currently `V2.2`), not a YAML key; bump it together with prompt edits so stats buckets stay comparable.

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

- Only the **latest N rounds' plain text** (N = your chosen context depth, default 1, max 5) plus, only when enabled, the compressed older memory (user words + assistant gists, capped by `memoryChars`) is sent through DSH's own `ctx.llm` to the selected model (the session's model, your pinned model, or an auto-picked candidate). No reasoning, tool payloads, images or other sessions are sent, and contexts are never concatenated across sessions.
- **Suggestions are never written to session logs** — they live in Host memory (up to 256 session states) and vanish on restart or when the master switch is turned off.
- Preferences live in `localStorage['dsh-composer-autocomplete:prefs']` (`escDismiss`, `openSession`, `contextTurns`, `memory`); the master switch uses `…:enabled`. Key names stayed stable across renames so upgrades keep your settings.
- **Stats store numbers only** — by default `~/.dsh/composer-autocomplete-stats.json` holds prediction/outcome counts, accept/edit/ignore/withdrawn counts, saved characters, latency sums and token counters (plus day/variant buckets); it contains **no prompts, suggestion text, user/assistant messages or session ids**, and can be cleared from the settings page at any time. Save failures and corrupt-file recovery are reported via `/stats.storage` and the panel.
- **Usage counts**: with the master switch on, every completed reply starts one extra prediction attempt (with `auto`, up to 4 candidate models may be called during fallback); with the open-session switch on, each session's first open per DSH run starts one more attempt. Input tokens grow with the chosen context rounds and, when enabled, by up to `memoryChars` more; an abstained prediction still spends output tokens but is not retried on other models. Keep 1–2 rounds, leave memory off, pin a cheaper model or turn the master switch off to save.
- **Error surfacing**: if all candidates fail or time out, the empty composer shows a short inline error (Esc dismisses it) and the ✨ button gets a red dot. Full state, outcome, latency, resolved model + source and error details are exposed by `GET /composer-autocomplete/status` and written to the DSH log. `ABSTAIN` never shows an error.

## 🛠 Development

Node.js 18+, no `npm install` needed.

```powershell
node --check index.js
node --check client.js
node test/host.test.mjs
node test/client-smoke.test.mjs
npm test
```

Architecture, event rules and HTTP routes: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md). Experiment protocol and stats definitions: [docs/EXPERIMENT.md](./docs/EXPERIMENT.md) (both Chinese).

## 🌟 Origin

Some changes grew out of a **ChatGPT text-prediction test** — an experiment in which ChatGPT took part in "guess the next line" comparisons and prompt reviews. The discussion there about scope of responsibility, abstention, separating stable habits from temporary formats, and preferring typed text as the voice sample fed into this plugin.

## 📄 License

[MIT](./LICENSE) © xKahnx
