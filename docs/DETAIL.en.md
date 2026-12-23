**Codex Like Composer Autocomplete**: when enabled, each completed assistant reply triggers one small helper-model call that predicts what you are likely to type next, shown as grey ghost text in the empty composer. `Tab` fills the draft without sending; `Esc` can optionally dismiss it.

- **Use the switches right below (Autocomplete → Personalization)** — no need to open the component page.
- **Enable autocomplete**: master switch, shared with the ✨ button in the composer toolbar.
- **Esc dismisses the suggestion**: turn it off to leave `Esc` to DSH; the suggestion then ends on send or when the master switch is turned off.
- **Predict when opening a session** (default on): the first time any new or past session is opened in a DSH run — including after a restart — its latest completed exchange is read and predicted once. Each session keeps its own suggestion. When off, prediction happens only after each completed assistant reply.
- **Context rounds**: pick `1 / 2 / 3 / 4 / 5` below (default 1). Each prediction includes that many recent completed "your prompt + assistant reply" rounds. More rounds give better context but send more input tokens and cost more; total text stays capped by `maxInputChars`. 2–3 rounds often help, 5 is plenty.
- **Long-term memory (compressed older rounds)**: off by default. When on, adds older rounds compressed as your own words plus short assistant gists — up to 30 earlier rounds, extra cap `memoryChars` (1600), at extra input cost.
- **Abstention**: the model first decides whether a suggestion is worthwhile; when unsure or the conversation is over it replies `NO_PREDICTION` and the plugin stays silent (no ghost text, no error, no model fallback).
- **Anti self-imitation**: after you accept with `Tab`, later user messages are labelled typed / accepted unchanged / accepted then edited / unknown. The prompt treats your typed words as the voice sample, not its own accepted predictions, and avoids continuing temporary formats such as parentheses or symbols.
- **Automatic model choice**: follows the model the current session is using (no DeepSeek account login required; other models work too), falls back to other candidates if that route fails, and can be pinned via `provider` / `model` in `cordis.patch.yml`.
- **Visible failures**: if every candidate fails, the empty composer shows `⚠ Autocomplete unavailable: <reason>` and ✨ gets a red dot; Esc dismisses the hint. Per-session state is available from `GET /composer-autocomplete/status`.

Only the latest N completed human/assistant rounds' plain text (N = your chosen context depth) is sent to the finally selected model; suggestions are never written to session logs. Each session's first open per DSH run makes one extra model call. Full install, configuration and privacy notes are in `README.md` in the project folder.

**First run:** the master switch is off by default; turning it on makes one extra helper-model call per completed reply, adding a small cost to your usage. Leave the switches as they are for now if you like — all three can be changed here or in Settings → Autocomplete at any time.

Some changes grew out of a ChatGPT text-prediction test experiment, from its comparisons and prompt reviews.
