**Ghost text suggests one message in an empty composer.** Tab fills the draft for review and editing. Esc dismisses it. The model should follow your stated intent, avoid new tasks or approvals, and leave the draft blank when unsure.

- **Enable autocomplete** starts off and mirrors the toolbar’s ✨ button. A completed turn in a recently active composer can trigger an extra prediction. Up to four candidates may be tried, with possible charges.
- **Esc dismisses the suggestion** starts on. Turn it off to leave Esc to DSH. Clearing your draft can restore a valid suggestion.
- **Predict when opening a session** starts on. Opening a conversation with completed history after a restart can trigger a prediction. Turn this off to wait for new turns.
- **Context rounds** defaults to three. Choose 1–5 recent rounds within 3,600 characters. **Short-term memory (earlier rounds in this session)** starts on. It adds up to six earlier rounds within 600 characters total. You can turn it off. Local extraction needs no extra model call, but more input can cost more.
- **Prediction quality (today)** shows acceptance, edits, ignored suggestions, abstention, latency and usage. Configure prices to see estimates. Reset clears every day and group while keeping drafts.

Upgrades keep saved preferences and apply new defaults only to missing fields. Only sent messages join the conversation. V2.4 favors your own wording, discourages repetition and distinguishes proposals in replies from decisions you made. The current session model is tried first by default, with fallback to other candidates. Timeouts and failures show a warning and red dot. Statistics store aggregate data only. See `README.en.md` for details.

Some changes grew out of a ChatGPT text-prediction test and prompt review.
