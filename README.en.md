# <img src="./icon.svg" width="30" height="30" alt=""> Codex Like Composer Autocomplete

A Windows desktop plugin for DeepSeek Harness (DSH). After a reply, the empty composer can suggest your next message in gray. **<kbd>Tab</kbd> fills an editable draft. You decide when to send it.**

**[Download v0.8.3 ZIP](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete/releases/download/v0.8.3/dsh-codex-like-composer-autocomplete-0.8.3.zip)** · [Install](#getting-started) · [Release notes](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete/releases) · [简体中文](./README.md) · [MITNC-1.0](#license)

> The assistant lists three hiking routes. A suggestion appears in the composer.
>
> *Sort them by difficulty.*
>
> Press <kbd>Tab</kbd>, change “difficulty” to “driving time” and send. The next prediction sees your edited request.

## Getting started

1. **Install** the ZIP in a permanent folder, register the plugin and fully restart DSH Desktop. See the instructions below. No npm dependencies are required.
2. **Enable** predictions with ✨ in the composer or **Settings → Autocomplete**. The switch starts off. Predictions make additional model requests that may cost money.
3. **Try it** after a completed reply. Leave the composer empty to see a suggestion when one is available.

<kbd>Tab</kbd> Accept draft · <kbd>Esc</kbd> Dismiss · Type to hide the suggestion

<details>
<summary>Ask DSH to install the plugin</summary>

Paste this into DSH.

```text
Read docs/INSTALL.md first, then install this DSH Desktop plugin.
https://github.com/xKahnx/dsh-codex-like-composer-autocomplete
Check the version and existing links, then back up the profile. Verify the installed version and explain the settings and possible charges. Ask me before enabling predictions or changing preferences.
```

</details>

<details>
<summary>Install manually on Windows</summary>

1. Extract the release ZIP into a permanent folder. The plugin folder must contain `package.json`, `index.js`, `client.js` and `cordis.patch.yml`.
2. Back up `package.json`, `cordis.patch.yml` and `pnpm-lock.yaml` in `%USERPROFILE%\.dsh\profiles\desktop`. Inspect any existing link before making changes.
3. In the profile’s `package.json`, add the following entry to `dependencies`. Use your actual folder with forward slashes.

   ```text
   "@local/dsh-codex-like-composer-autocomplete": "link:D:/plugins/dsh-codex-like-composer-autocomplete"
   ```

4. Add `"@local/dsh-codex-like-composer-autocomplete"` once to the `dsh.profile.bundles` array.
5. For a new install, create the directory junction in PowerShell. Use the same plugin folder as above and keep any existing junction until you have verified its target.

   ```powershell
   $Plugin = "D:\plugins\dsh-codex-like-composer-autocomplete"
   $Local = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\@local"
   if (!(Test-Path -LiteralPath $Local)) { New-Item -ItemType Directory -Path $Local }
   $Link = Join-Path $Local "dsh-codex-like-composer-autocomplete"
   New-Item -ItemType Junction -Path $Link -Target $Plugin
   ```

6. Fully quit and reopen DSH Desktop. Check that version `0.8.3` is running under **Plugins**. Preserve any custom model and price settings when upgrading. See the [installation guide in Chinese](./docs/INSTALL.md) for troubleshooting.

</details>

## What does the model see?

The defaults use completed exchanges in the current session. Here is what goes into the next prediction after round 10.

| Rounds | What the plugin includes | Default limit |
| :--- | :--- | ---: |
| 8–10 | Three recent exchanges, keeping both ends of long messages | 3,600 characters |
| 2–7 | Local excerpts of up to six earlier exchanges, favoring your words | 600 characters |
| Round 1 and other sessions | Excluded from this prediction | — |

**Short-term memory** reserves about three quarters of each excerpt for your message. The plugin extracts the text locally without an extra model call and sends it with the recent exchanges. Both limits include labels and line breaks.

**Version 0.8.3 gives more weight to your own words.** If you ask to hold off on sending something, the plugin tries to filter out suggestions that imply approval. It also checks for repeats of long suggestions you recently accepted. These checks are imperfect, so review the draft before sending.

<details>
<summary>Can it tell what I typed after pressing Tab or restarting DSH?</summary>

- On send, the plugin compares the message with the accepted suggestion. It labels typed, accepted and edited text for prediction only. Where space permits, `⟦…⟧` marks retained spans. Your chat history stays intact.
- In earlier excerpts, an unchanged Tab completion leaves just an acceptance label and a short reply excerpt. With a verified Tab acceptance, adding only a recognized parenthesized question mark, refusal or expression of doubt can skip one prediction and keep just your note in later excerpts.
- After a restart, prediction on open can rebuild context from the session history. The origin of restored messages is unknown. With this setting off, the plugin builds context from newly completed exchanges.

</details>

## Settings

Use the plugin page or **Settings → Autocomplete**. Upgrades keep saved preferences and apply new defaults only to missing fields.

| Setting | First run | Effect |
| :--- | :---: | :--- |
| Enable autocomplete | Off | Shares the toolbar switch. Turning it off cancels predictions and clears suggestions |
| Esc dismisses suggestions | On | Turn off to leave Esc to DSH |
| Predict on open | On | Opening a session with completed exchanges can trigger a prediction |
| Context rounds | 3 | Choose 1–5 recent exchanges within a shared character limit |
| Short-term memory | On | Turn off to send only the selected recent exchanges |

Changing the context depth or short-term memory clears old suggestions. With prediction on open enabled, the plugin may predict again immediately. Windows connected to the same host share prediction settings.

## Privacy and usage

- **Input** includes text from completed exchanges in this session. It excludes unsent drafts, reasoning blocks, tool parameters and images. The current session model gets the first attempt by default.
- **Costs** depend on the services that receive the text. A prediction can try up to four candidates. Any request may incur charges, even if canceled, timed out or left blank. Review your providers before enabling predictions.
- **Statistics** include acceptance, latency and token use. The plugin stores only aggregate counts locally by default. A reset clears all days and groups and leaves your draft intact. See [metric definitions](./docs/EXPERIMENT.md) in Chinese.

<details>
<summary>Why is the composer blank?</summary>

Check for an existing draft or an interrupted reply. The model can also abstain when unsure. An abstention (`ABSTAIN`) triggers no error or retry. Clearing an unsent draft can reveal a still-valid suggestion.

A red dot signals an error or timeout. Check the warning in the composer, your chosen model, sign-in and quota. `GET /composer-autocomplete/status` reports model selection and timing. Diagnostics may include session IDs, so keep them private.

</details>

<details>
<summary>Advanced configuration · models, timeouts, prices and statistics</summary>

Edit the existing `config` block in [cordis.patch.yml](./cordis.patch.yml) and fully restart DSH.

| Key | Default | Meaning |
| :--- | :--- | :--- |
| `provider` · `model` | `auto` | Try the session model first and consult the DSH catalog if needed |
| `maxOutputTokens` | `512` | Output limit per candidate. Truncated responses stay hidden |
| `maxSuggestionChars` | `120` | Maximum length of a suggestion |
| `maxInputChars` | `3600` | Character budget for recent rounds |
| `contextTurns` | `3` | Last 1–5 rounds. Saved preferences take priority |
| `memory` | `true` | Include earlier excerpts. Saved preferences take priority |
| `memoryChars` · `memoryRounds` | `600` · `6` | Total character and round limits for older excerpts |
| `timeoutMs` | `25000` | Milliseconds shared by all attempts, including catalog lookup |
| `priceInputPerM` · `priceOutputPerM` | `0` | Prices per million input and output tokens. Input includes cache writes. Estimates start off |
| `priceCacheReadPerM` | `0` | Cache read price, defaults to the input rate |
| `currency` | `¥` | Display currency |
| `statsFile` | `~/.dsh/composer-autocomplete-stats.json` | Use `false` or an empty string for memory-only stats |

Use registered DSH IDs to prefer a specific model. With both IDs set, the plugin can still fall back to the session model. One ID restricts candidates to matches for that field. Estimates depend on reported usage and may differ from your bill.

```yaml
config:
  provider: <provider id>
  model: <model id>
  maxOutputTokens: 512
```

</details>

## Development

The host uses Node built-ins. The client uses React from DSH. Run these checks in the source directory with Node.js 18+.

```powershell
npm run check
npm test
```

Synthetic tests cover the host, client, stability, window synchronization, prediction boundaries and context. Prediction accuracy needs real-world evaluation.

[Architecture (中文)](./docs/ARCHITECTURE.md) · [Experiments (中文)](./docs/EXPERIMENT.md) · [Report an issue](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete/issues)

<sub>A ChatGPT text-prediction experiment and prompt review informed how this plugin handles uncertainty and distinguishes typed text from accepted suggestions.</sub>

## License

This project uses the [MIT + NO CLAUDE License (MITNC-1.0)](./LICENSE) © 2026 xKahnx.

Section 2 excludes Anthropic, its affiliates and the other parties it defines. Independent users may choose their own tools, including Claude, for their own non-Anthropic purposes. This grants Anthropic no rights to retain the work, train on it or use it for evaluation. Keep the copyright and permission notices when redistributing the work. Section 2 also applies to derivatives.

This change applies to the current main branch. Copies previously distributed under MIT, including the [v0.8.3 release ZIP](https://github.com/xKahnx/dsh-codex-like-composer-autocomplete/releases/tag/v0.8.3), retain their original MIT terms. The embedded Lucide Sparkles icon retains its [upstream license](./docs/THIRD-PARTY.md).
