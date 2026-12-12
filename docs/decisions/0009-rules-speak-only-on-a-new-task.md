# 0009: With rules only, speak about a fresh start only on a new task

**Status:** Accepted, 12 December 2026. Replaces the idle check described in decision 0007.

## Context

Without a key or a local model, twosystems runs on plain rules. Replaying saved sessions and judging the marked moments showed three problems:

- **New task.** Low word overlap alone also marks follow-ups in other words: "commit and push", "done, what next?", a pasted log. Part of the cause was our own: earlier prompts were compared after being cut to 400 characters.
- **Long break.** The break did not pick out useful moments. People mostly come back to the same task.
- **Large conversation.** The rules score it below their own threshold, so it never spoke. Speaking on size alone would mostly be wrong.

## Decision

- **A new signal, `follow_up`.** It joins `new_prompt_low_overlap` when the prompt opens as a reply, points back, names a routine step, is mostly pasted text, or reuses words from the whole earlier prompts, the agent's last answers, the commands or the files. English and Hindi in Latin script are covered. With it, the rules stay silent. A decision model is still asked and sees the signal.
- **No check on a break.** The idle timer is gone for every engine. After a break twosystems waits for the next prompt, and the rules speak only if it looks like a new task.
- **A large conversation stays silent with rules only.** We looked for an offline sign that the work is finished (a successful commit, push or test run after the last edit). It did not pick out the useful moments: it mostly marked sessions nobody came back to, and a test run piped into another command reports success even when it fails. We would rather say nothing than guess.
- **The stuck threshold for rules is 0.80, not 0.85.** The same error, or the same failing command, three times with no file changed scores 0.82 and now speaks. No other combination of signals crosses the line.
- **The 20,000-token start stays.** Raising it made no measurable difference in the replay. It counts the system prompt and tools, so it says little in a session that loads many of them. What a fresh start saves is what the conversation grew beyond its starting size; a limit on that growth is the better rule if one is needed.

## Consequences

- Fewer suggestions, and more of them right. Some real new tasks are missed on purpose.
- With rules only there is no fresh-start suggestion in the Desktop app or VS Code, because prompts are not held there.
- The task meter starts new tasks by the same stricter rule, so it splits work into fewer tasks.
- Moments with the `idle` trigger are no longer made. Files that hold them stay valid.
- The signs are hand-set, not fitted. They should be checked again on other people's sessions.
