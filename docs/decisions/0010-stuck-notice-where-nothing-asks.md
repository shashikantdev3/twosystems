# 0010: Where twosystems does not ask, show a stuck notice and touch nothing

**Status:** Accepted, 25 December 2026. Built from [the design note](../design/quiet-stuck-notice.md).

## Context

The stuck check speaks through an "ask" before the next step. That works only where the agent turns an "ask" into a question to the user, and it fits only where the user expects to be asked:

- **Claude Code** opens its dialog for an "ask" in the default, accept-edits and plan modes. In don't-ask mode it denies a call that would prompt, so an "ask" blocks the step. In auto mode its documentation says that a prompt forced by a hook is still shown, but people choose that mode to be interrupted less. People choose bypass mode for the same reason; what a hook's "ask" does there we did not find documented and have not tried. The plugin stayed silent in these three modes, the ones where an agent runs longest alone. The hook command did not look at the mode and sent "ask" in all of them, which could block a step.
- **Codex** does not support "ask" from a hook. It reports the hook as failed and carries on, so the shipped Codex stuck check never reached the user.
- **The Copilot CLI** denies an "ask" in autopilot, and the cloud agent does the same. The hook's input does not say which mode is on.

## Decision

- **A notice instead of a question** wherever an "ask" would not reach the user, or would interrupt someone who chose to be interrupted less: in Claude Code outside the three asking modes, or when the mode is not known, and always in Codex. The same signals and thresholds apply. twosystems never returns "ask" or "deny" there.
- **In the plugin** the notice is one toast and an entry on the status line. The check runs beside the step, so a slow decision model delays nothing. The status line entry goes when one of the failing calls works, a file changes, the turn ends or a new prompt comes. If that happens while the check still runs, no notice appears.
- **In the hook command** it is a `systemMessage`.
- **Once per loop.** A loop is the error that keeps coming back, else the command that keeps failing. The same loop is noticed again only after a file changed or a new prompt. A notice held back on purpose uses up its loop too, so each loop gets one draw.
- **Recorded as its own kind**, with the reason `notice`, `notice_holdout` or `notice_not_shown`. A notice is never counted as taken or declined. It takes part in the holdout comparison like any other suggestion. The file format does not change.
- **With no surface attached** (`claude -p`, the Agent SDK) no check runs. The design note wanted a record there. A moment nobody could see would only water down the comparison.
- A setting, `stuck_notice`, turns the notice off in the plugin.
- `twosystems moments` keeps stuck moments from every permission mode, so they can be labelled.

## Consequences

- **Corrected on 25 December 2026, before the release.** This record first gave another reason: that Claude Code shows no dialog in auto mode. A live test on 2.1.303 had shown that (decision 0006), but the documentation now says that auto mode still shows the prompt when a hook asks. The decision stays the same.
- The stuck check now covers long unattended-style runs in Claude Code, and can reach a Codex user for the first time. Neither has been tried in long real use, and Codex not at all.
- A plugin can tell that a surface is attached, not that someone is looking at it. A notice nobody saw is recorded as shown, which pulls the measured effect toward zero.
- The hook command does check in `claude -p` and the Agent SDK, because its input does not say that it runs there. Claude Code denies an "ask" there in every mode, so the hook command must not be used there. The package README says so.
- Copilot CLI autopilot and the cloud agent stay a known limit: an "ask" is denied there. The package README says so.
- Codex documents that its hook runs after a failed command, but not how the failure appears in the hook's input. Until that is tried, its stuck check may see fewer failures than there are.
